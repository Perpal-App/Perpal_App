import type { ArenaBook, ArenaCall } from './arenaBook';
import type { ArenaChain } from './arenaChain';
import type { ArenaDeals } from './arenaDeals';
import { command, commandDigest, decodeLobby, lobbyIx, lobbyPda, matches, type Ledger, type Pending } from './arenaLobbyPda';
import { ArenaReservations, beforeFunding } from './arenaReservations';

const roomWrites = new Set(['queue','create','join','leave','renew','counter','fund','rematch','dismiss']);
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Only this network's funded object is allowed to submit room changes. One
// write-ahead entry fences the next mutation until an ambiguous send is resolved.
export class ArenaMatchRelay {
  private readonly view: ArenaReservations;
  private tail = Promise.resolve();
  private queued = 0;

  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly book: ArenaBook,
    private readonly deals: ArenaDeals,
    private readonly chain: ArenaChain,
  ) {
    this.view = new ArenaReservations(book, deals);
    storage.sql.exec(`CREATE TABLE IF NOT EXISTS pending_lobby (
      id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL
    )`);
  }

  private serialize<T>(fn: () => Promise<T>) {
    if (this.queued >= 32) throw Error('Lobby capacity reached.');
    this.queued++;
    const result = this.tail.then(fn);
    this.tail = result.then(() => { this.queued--; }, () => { this.queued--; });
    return result;
  }

  pending(): Pending | null {
    const row = this.storage.sql.exec<{ body: string }>('SELECT body FROM pending_lobby WHERE id=1').toArray()[0];
    return row ? JSON.parse(row.body) as Pending : null;
  }

  private async read() {
    return decodeLobby((await this.chain.read(true, [lobbyPda])).value[0]);
  }

  private async apply(c: Pending, current: Ledger) {
    const revision = BigInt(c.revision);
    const accepted = (s: Ledger) => s.revision === revision + 1n && s.digest === c.digest;
    if (accepted(current)) return current;
    if (current.revision !== revision) throw Error('Unexpected lobby revision.');
    if (Date.now() > (c.deadline + 3) * 1000) return null;
    const block = await this.chain.latest(true);
    const tx = this.chain.tx(lobbyIx(c), block.blockhash);
    try { await this.chain.send(true, tx); } catch { /* Read before retrying even if the reply was lost. */ }
    for (const wait of [0, 50, 120, 250]) {
      if (wait) await sleep(wait);
      const next = await this.read();
      if (accepted(next)) return next;
      if (next.revision !== revision) break;
    }
    throw Error('Lobby confirmation pending.');
  }

  private async finish(c: Pending, ledger: Ledger) {
    const ack = await this.apply(c, ledger);
    return this.storage.transactionSync(() => {
      const now = Date.now();
      const result = ack ? this.view.confirm(c, ack, now) : this.book.record(c.call, now, 'arena_expired');
      this.storage.sql.exec('DELETE FROM pending_lobby WHERE id=1');
      return result;
    });
  }

  private async drain() {
    const pending = this.pending();
    if (pending) await this.finish(pending, await this.read());
  }

  recover() {
    return this.serialize(() => this.drain());
  }

  execute(call: ArenaCall) {
    const req = call.request;
    // Never queue live play, time-sensitive rematch votes or status behind a lobby RPC.
    if (!roomWrites.has(req.action) || (req.action === 'rematch' && this.deals.read(req.id)?.phase === 'result')) {
      return this.storage.transactionSync(() => this.book.execute(call, Date.now()));
    }
    return this.serialize(async () => {
      await this.drain();
      const now = Date.now();
      this.book.prune(now);
      const cached = this.book.replay(call);
      if (cached) return cached;
      if (!this.deals.register(call, now)) return { error: 'arena_changed' as const };
      const current = this.book.room(call.owner, now);
      if ('id' in req) {
        if (!current || current.id !== req.id) return this.book.record(call, now, 'arena_expired');
        const d = this.deals.read(current.id);
        // Drain legacy reservations on their original version. Never migrate
        // existing signatures or an active stake into a new room.
        if (req.action === 'dismiss' || (d && !d.privateRoom)) {
          return this.storage.transactionSync(() => this.book.execute(call, now));
        }
        if (req.action === 'rematch') {
          if (!d || d.phase !== 'paid' || !d.replay.every(Boolean) || !current.guest ||
              current.host.startsWith('left:') || current.guest.startsWith('left:')) {
            return this.book.record(call, now, 'arena_round_changed');
          }
          if (!(current.host === call.owner ? current.guest_ok : current.host_ok)) {
            return this.storage.transactionSync(() => this.book.execute(call, now));
          }
        } else if (d && !beforeFunding(d)) {
          return this.storage.transactionSync(() => this.book.execute(call, now));
        }
        if (req.action === 'counter' && (!d || !current.code || d.revision !== req.revision ||
            req.stake === d.amount)) return this.book.record(call, now, 'arena_changed');
        if (req.action === 'fund') {
          const ledger = await this.read();
          return this.storage.transactionSync(() => this.view.approve(call, current, ledger));
        }
      } else if (current) return this.book.record(call, now, 'arena_busy');

      let ledger = await this.read();
      if (!current) {
        // A paid match can still have an unexpired PER lease. Only the former
        // participant may release it, and only after leaving the local result.
        const old = ledger.rooms.find(r => r.expires > Date.now() && r.guest &&
          (matches(r.host, call.owner, call.person) || matches(r.guest, call.owner, call.person)));
        if (old) {
          const release = command({ ...call, request: { action: 'leave', id: old.id },
            key: 'release:' + old.id + ':' + call.key }, ledger.revision, null, Date.now());
          const cleared = await this.apply(release, ledger);
          if (!cleared || cleared.error) throw Error('Reservation still active.');
          ledger = cleared;
        }
      }
      if (ledger.digest === commandDigest(call)) {
        // A receipt can expire before the next transaction updates an idle
        // lobby. Never replay an already accepted on-chain mutation.
        return this.book.record(call, Date.now(), 'arena_expired');
      }
      const c = command(call, ledger.revision, current?.stake ?? null, Date.now());
      // Never persist a funding approval, a signed move or a transaction in this table.
      this.storage.sql.exec('INSERT INTO pending_lobby VALUES(1,?)', JSON.stringify(c));
      const wake = Date.now() + 1_500;
      if ((await this.storage.getAlarm() ?? Infinity) > wake) await this.storage.setAlarm(wake);
      return this.finish(c, ledger);
    });
  }
}
