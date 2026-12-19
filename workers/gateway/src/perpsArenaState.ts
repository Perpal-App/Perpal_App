import { DurableObject } from 'cloudflare:workers';

import { isArenaNetwork } from '../../../src/integrations/perps-arena/protocol';
import { ArenaBook, type ArenaCall } from './arenaBook';
import { ArenaOpening, openingWait } from './arenaOpening';
import { ArenaPhoenix } from './arenaPhoenix';
import { ArenaJournal } from './arenaPer';
import type { ArenaDeals } from './arenaDeals';
import type { ArenaMatchRelay } from './arenaMatchRelay';
import type { ArenaDriver } from './arenaDriver';
import type { WorkerEnv } from './env';

export class PerpsArenaState extends DurableObject<WorkerEnv> {
  private book!: ArenaBook;
  private readonly opening = new ArenaOpening();
  private readonly feed: ArenaPhoenix;
  private readonly previousFeed: ArenaPhoenix;
  private readonly journal: ArenaJournal | undefined;
  private deals?: ArenaDeals;
  private driver?: ArenaDriver;
  private relay?: ArenaMatchRelay;

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    super(ctx, env);
    if (!isArenaNetwork(env.PERPS_ARENA_NETWORK)) throw new Error('Arena network unavailable');
    // Old alarms may still run after a profile change. An object never changes networks.
    const { sql } = ctx.storage;
    sql.exec('CREATE TABLE IF NOT EXISTS arena_profile(id INTEGER PRIMARY KEY, network TEXT NOT NULL)');
    sql.exec('INSERT OR IGNORE INTO arena_profile VALUES (1, ?)', env.PERPS_ARENA_NETWORK);
    const { network } = sql.exec<{ network: string }>('SELECT network FROM arena_profile WHERE id = 1').one();
    if (!isArenaNetwork(network)) throw new Error('Invalid Arena profile');
    const secret = network === 'devnet' ? env.PERPS_ARENA_DEVNET_SESSION : env.PERPS_ARENA_MAINNET_SESSION;
    const funded = network === 'devnet' && ctx.id.equals(env.PERPS_ARENA!.idFromName('arena:v2:devnet'));
    if (funded) {
      if (!secret) throw Error('Missing devnet deployment.');
      void ctx.blockConcurrencyWhile(async () => {
        const [{ ArenaDeals }, { ArenaDriver }, { ArenaChain, verifyDeployment }, { ArenaMatchRelay }] = await Promise.all([
          import('./arenaDeals'), import('./arenaDriver'), import('./arenaChain'), import('./arenaMatchRelay'),
        ]);
        this.deals = new ArenaDeals(sql);
        const helius = env.HELIUS_API_KEY?.trim();
        const alchemy = env.ALCHEMY_API_KEY?.trim();
        if (!helius && !alchemy) throw Error('Missing Arena devnet RPC.');
        const chain = new ArenaChain(verifyDeployment(secret), helius, alchemy);
        this.driver = new ArenaDriver(this.deals, chain);
        this.book = new ArenaBook(sql, network, undefined, this.deals, true);
        this.relay = new ArenaMatchRelay(ctx.storage, this.book, this.deals, chain);
      });
    } else {
      if (secret) this.journal = new ArenaJournal(ctx.storage, network, secret);
      else if (network === 'mainnet') throw new Error('Mainnet session unavailable');
      this.book = new ArenaBook(sql, network, this.journal);
    }
    // Already funded rounds must finish on their original market during a rollout.
    this.previousFeed = new ArenaPhoenix(env.PHOENIX_API_ORIGIN, (mark, now) => {
      ctx.storage.transactionSync(() => this.deals?.observe(mark, now, 'SOL'));
    }, 'SOL');
    this.feed = new ArenaPhoenix(env.PHOENIX_API_ORIGIN, (mark, now) => {
      if (this.deals) {
        const first: string[] = [];
        const accepted = ctx.storage.transactionSync(() => this.deals!.observe(mark, now, undefined, first));
        for (const id of first) this.opening.publish(id);
        // Only new price boundaries wake the driver. PER checks its clock during
        // the price update, so starting a round requires no scheduled instruction.
        if (accepted) void ctx.storage.setAlarm(now).catch(() => undefined);
      } else {
        ctx.storage.transactionSync(() => this.book.tick(now, mark));
        if (this.book.nextDeadline() === null) this.feed.stop();
      }
    });
  }

  async lobby(call: ArenaCall) {
    const now = Date.now();
    const result = this.relay ? await this.relay.execute(call)
      : this.ctx.storage.transactionSync(() => this.book.execute(call, now));
    if (this.deals) {
      if (call.request.action === 'status' && 'seat' in result) {
        const wait = openingWait(result);
        if (wait && !this.deals.read(wait.id)?.marks.length) {
          // Wake on this match's first persisted Phoenix mark, independently
          // of the PER receipt. Both phones read the same immutable boundary.
          await this.opening.wait(wait.id, wait.ms);
          const sampledAt = Date.now();
          const fresh = this.ctx.storage.transactionSync(() => this.book.execute(call, sampledAt));
          return { ...fresh, openingWaitMs: Math.min(700, Math.max(0, sampledAt - now)),
            engine: 'per-rooms-v8' as const };
        }
      }
      // A cold or interrupted object can have overdue work but no usable alarm.
      // An ordinary setup poll can wake the existing job, never run a second quote.
      const preparing = 'seat' in result && result.seat?.funding?.phase === 'preparing';
      if (call.request.action !== 'status' || (preparing && (this.deals.next() ?? Infinity) <= now)) {
        const current = await this.ctx.storage.getAlarm();
        const wake = preparing || call.request.action === 'move' ? now : now + 25;
        if (current === null || current > wake || (preparing && current < now - 2_000)) {
          await this.ctx.storage.setAlarm(wake);
        }
      }
      return { ...result, engine: 'per-rooms-v8' as const };
    }
    const active = this.book.nextDeadline() !== null;
    if (active || call.request.action !== 'status') {
      const alarm = await this.ctx.storage.getAlarm();
      const wake = active ? now + (alarm === null || alarm > now + 1_000 ? 50 : 1_000) : now + 30_000;
      if (alarm === null || alarm > wake) await this.ctx.storage.setAlarm(wake);
    }
    return result;
  }

  override async alarm() {
    const now = Date.now();
    const expiry = this.ctx.storage.transactionSync(() => {
      this.book.tick(now);
      return this.book.prune(now);
    });
    const deadline = this.book.nextDeadline();
    if (this.deals && this.driver) {
      const tasks = this.deals.due(now);
      const feed = this.deals.needsFeed() ? this.feed.connect() : this.feed.stop();
      const legacy = this.deals.needsFeed('SOL') ? this.previousFeed.connect() : this.previousFeed.stop();
      await Promise.all([feed, legacy, ...tasks.map(d => this.driver!.run(d))]);
      // A failed lobby RPC must never delay a live mark or a player's opening pick.
      if (this.relay?.pending() && !this.deals.needsFeed() && !this.deals.needsFeed('SOL')) {
        await this.relay.recover().catch(() => undefined);
      }
      const next = this.deals.next();
      const wake = Math.min(next ?? Infinity, expiry ?? Infinity,
        this.relay?.pending() ? Date.now() + 1_500 : Infinity);
      const scheduled = await this.ctx.storage.getAlarm();
      if (Number.isFinite(wake) && (scheduled === null || scheduled > wake)) {
        await this.ctx.storage.setAlarm(Math.max(Date.now() + 30, wake));
      }
      return;
    }
    if (deadline === null) this.feed.stop();
    const pending = this.journal?.pending();
    // An alarm owns recovery even when both clients have gone offline.
    const wake = deadline !== null ? Math.min(deadline, now + 1_000)
      : pending && this.journal ? this.journal.nextWake(now) : expiry;
    if (wake !== null) await this.ctx.storage.setAlarm(wake);
    await Promise.all([
      deadline !== null ? this.feed.connect() : undefined,
      pending ? this.journal?.flush() : undefined,
    ]);
  }
}
