import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, base64 } from '@scure/base';
import { PublicKey } from '@solana/web3.js';

import {
  hasShortfall, type Approval, type Funding, type Pair, type Participant, type Quote, type StakeGap,
} from '../../../src/integrations/perps-arena/funds';
import type { ArenaSeat, ArenaRequest } from '../../../src/integrations/perps-arena/protocol';
import { actionTx, fundingTx, profile } from '../../../src/integrations/perps-arena/instructions';
import {
  ARENA_MARKET, INITIAL_SETUP, OPENING_EQUITY, paperPnl,
  type ArenaMarket, type GameView, type MarkRange, type Move, type PaperOrder, type Setup,
} from '../../../src/integrations/perps-arena/game';
import { recordCandle, type CandleTape } from './arenaCandles';
import { canLockSide, saveSetup } from './arenaSetup';
import type { Score } from './arenaChain';
import type { ArenaCall, Room, Rejection } from './arenaBook';
import type { Mark } from './arenaRound';

export type SignedInput = Approval & {
  tick: number; sequence: number; move: Move | 'forfeit'; order?: PaperOrder; timing?: 'next' | 'start';
};
export type Payment = {
  slot: number; amounts: string[]; costs: string[];
  balances: ({ usdc: string; lamports: string } | null)[];
};
export type Deal = CandleTape & {
  market?: ArenaMarket;
  id: string; revision: number; amount: string; pair: Pair; phase: Funding['phase'];
  presence?: [number, number];
  setups?: [Setup, Setup];
  missedStart?: [boolean, boolean];
  renewed?: boolean;
  balances?: { slot: number; gaps: [StakeGap, StakeGap] };
  quote: Quote | null; signatures: (string | null)[]; funded: number; score: Score | null;
  inputs: (SignedInput | null)[]; marks: ((Mark & { range?: MarkRange }) | null)[];
  blockhash: string | null; issue: string | null;
  until: number; replay: boolean[]; returned: boolean; payment: Payment | null;
  attempt: { signature: string; hash: string; height: number } | null;
  retry: number; failures: number;
};
const idle = { side: null, equity: OPENING_EQUITY, entry: null, entries: 0, sequence: 0, pending: null };
const BEFORE = new Set<Funding['phase']>(['preparing','review','failed']);
const PAIR_LEASE_MS = 120_000;
const ACTIVE = "phase NOT IN ('failed','paid')";

function includePrice(range: MarkRange | undefined, price: string): MarkRange {
  if (!range) return { low: price, high: price };
  return {
    low: BigInt(price) < BigInt(range.low) ? price : range.low,
    high: BigInt(price) > BigInt(range.high) ? price : range.high,
  };
}

export function game(deal: Deal, index: number): GameView {
  const { score } = deal;
  const other = 1 - index;
  const p = score?.players[index] ?? idle;
  const move = deal.inputs[index]?.move;
  const samples = score?.prices ?? [];
  const setup = deal.setups?.[index] ?? INITIAL_SETUP;
  const ticks = samples.flatMap((price, i) => price === '0' ? [] : [i]);
  const ranges = ticks.map((tick, i) => {
    const previous = deal.marks[tick - 1];
    const open = i > 0 && ticks[i - 1] === tick - 1 && previous && previous.price === samples[tick - 1]
      ? includePrice(previous.range, previous.price) : undefined;
    return includePrice(open, samples[tick]!);
  });
  return {
    ...p, startsAt: score?.start || null, ticks, ranges, prices: ticks.map(i => samples[i]!),
    ...(!score?.outcome && (!samples.length || setup.revision > 0) ? { setup } : {}),
    ...(deal.inputs[index]?.timing === 'start' ? { atStart: true } : {}),
    market: deal.market ?? 'SOL',
    opponentPnl: paperPnl(score?.players[other]?.equity ?? OPENING_EQUITY),
    ...(!score?.outcome && deal.candles ? { candles: deal.candles } : {}),
    pending: !score?.outcome && move && move !== 'forfeit' ? move : p.pending,
    result: score?.outcome ? {
      outcome: score.outcome === 4 ? 'void' : score.outcome === 3 ? 'tie'
        : score.outcome === index + 1 ? 'win' : 'loss',
      reason: score.reason === 2 ? 'forfeit' : score.reason === 3 ? 'feed' : score.reason === 4 ? 'receipt' : 'time',
      opponentEquity: score.players[other]!.equity, until: deal.until,
      requested: !!deal.replay[index], invited: !!deal.replay[other],
    } : null,
  };
}

export class ArenaDeals {
  constructor(readonly sql: SqlStorage) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS identities (
        actor TEXT PRIMARY KEY, person TEXT NOT NULL, seen INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS deals (
        id TEXT PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE, body TEXT NOT NULL,
        phase TEXT NOT NULL, retry INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS due_games ON deals(retry);
    `);
  }

  register(call: ArenaCall, now: number) {
    if (!call.person) return false;
    const old = this.identity(call.owner);
    if (old?.wallet === call.person.wallet && old.key === call.person.key && call.request.action === 'status') return true;
    try {
      const { wallet, key } = call.person;
      if (wallet === key || [wallet, key].some(k => k === profile.recorder ||
          base58.decode(k).length !== 32 || !PublicKey.isOnCurve(k))) return false;
    } catch { return false; }
    if (old && (old.wallet !== call.person.wallet || old.key !== call.person.key)) {
      if (this.sql.exec('SELECT 1 FROM rooms WHERE host = ? OR guest = ?', call.owner, call.owner).toArray().length) {
        return false;
      }
    }
    if (call.request.action !== 'status') {
      this.sql.exec('INSERT OR REPLACE INTO identities VALUES (?,?,?)', call.owner, JSON.stringify(call.person), now);
    }
    return true;
  }

  canPair(host: string, guest: string) {
    const a = this.identity(host);
    const b = this.identity(guest);
    return !!a && !!b && new Set([a.key, a.wallet, b.key, b.wallet]).size === 4;
  }

  identity(actor: string): Participant | null {
    const row = this.sql.exec<{ person: string }>('SELECT person FROM identities WHERE actor = ?', actor).toArray()[0];
    return row ? JSON.parse(row.person) : null;
  }

  create(id: string, amount: string, revision: number, host: string, guest: string) {
    const a = this.identity(host);
    const b = this.identity(guest);
    if (!a || !b || a.wallet === b.wallet || a.key === b.key) throw Error('Distinct players required.');
    this.save({
      id, revision, amount, market: ARENA_MARKET, pair: [a,b], phase: 'preparing', quote: null, signatures: [null,null],
      funded: 0, score: null, inputs: [null,null], marks: [], blockhash: null, issue: null,
      until: 0, replay: [false,false], returned: false, payment: null, attempt: null, retry: 0, failures: 0,
    });
  }

  read(id: string): Deal | null {
    const row = this.sql.exec<{ body: string }>('SELECT body FROM deals WHERE id = ?', id).toArray()[0];
    return row ? JSON.parse(row.body) : null;
  }

  save(d: Deal) {
    this.sql.exec('INSERT OR REPLACE INTO deals VALUES (?,?,?,?)', d.id, JSON.stringify(d), d.phase, d.retry);
  }

  update(id: string, revision: number, change: (deal: Deal) => void) {
    const deal = this.read(id);
    if (!deal || deal.revision !== revision) return;
    change(deal);
    this.save(deal);
  }

  /** Only an active player can extend their side of an unfunded pairing. */
  private present(room: Room, d: Deal, index: 0 | 1, now: number) {
    const initial = room.expires - PAIR_LEASE_MS;
    d.presence ??= [initial, initial];
    d.presence[index] = now;
    const expires = Math.min(...d.presence) + PAIR_LEASE_MS;
    if (expires > room.expires) this.sql.exec('UPDATE rooms SET expires = ? WHERE id = ?', expires, d.id);
  }

  /** Replace only the transaction. The room ID, stake, opponents and play keys stay fixed. */
  refreshQuote(d: Deal, now: number) {
    this.update(d.id, d.revision, live => {
      if (live.phase !== d.phase || live.quote?.blockhash !== d.quote?.blockhash || live.funded) return;
      if (live.phase === 'broadcast') {
        // The caller has ruled out a landed or still valid joint submission.
        live.presence = [now, now];
        this.sql.exec('UPDATE rooms SET expires = ? WHERE id = ?', now + PAIR_LEASE_MS, d.id);
      } else if (live.phase !== 'failed' && (live.phase !== 'review' || live.signatures.every(Boolean))) {
        return;
      }
      live.revision += 1;
      live.renewed = true;
      live.phase = 'preparing';
      delete live.balances;
      live.quote = null;
      live.signatures = [null, null];
      live.issue = null;
      live.failures = 0;
      live.retry = 0;
      this.sql.exec('UPDATE rooms SET revision = ? WHERE id = ?', live.revision, live.id);
    });
  }

  next() {
    return this.sql.exec<{ at: number | null }>(`SELECT min(retry) AS at FROM deals WHERE ${ACTIVE}`).one().at;
  }

  due(now: number) {
    return this.sql.exec<{ body: string }>(
      `SELECT body FROM deals WHERE ${ACTIVE} AND retry <= ? ORDER BY retry LIMIT 6`, now,
    ).toArray().map(r => JSON.parse(r.body) as Deal);
  }

  needsFeed(market: ArenaMarket = ARENA_MARKET) {
    return this.sql.exec(`SELECT 1 FROM deals WHERE phase IN ('delegating','playing')
      AND COALESCE(json_extract(body,'$.market'), 'SOL') = ? LIMIT 1`, market).toArray().length > 0;
  }

  observe(mark: Mark, now: number, market: ArenaMarket = ARENA_MARKET) {
    let opening = false;
    const rows = this.sql.exec<{ body: string }>("SELECT body FROM deals WHERE phase = 'playing'").toArray();
    for (const row of rows) {
      const d: Deal = JSON.parse(row.body);
      if ((d.market ?? 'SOL') !== market || !d.score?.start || d.score.outcome || d.marks.length >= 31) continue;
      // Index by source time, not the number of frames received. A missed second
      // stays empty and cannot permanently block the next valid observation.
      const tick = Math.min(30, Math.floor((mark.at - d.score.start) / 1_000));
      if (tick >= 0 && now < d.score.start) continue;
      if (mark.at < now - 3_000 || mark.at > now + 1_000 || now > d.score.start + 39_000 ||
          (d.marks.at(-1)?.slot ?? d.score.slot) >= mark.slot) continue;
      if (!recordCandle(d, mark)) continue;
      if (tick < 0) {
        this.save(d);
        continue;
      }
      // A later observation inside the same second can add a candle wick. It must
      // never overwrite the immutable boundary price or be submitted for scoring.
      const last = d.marks[tick];
      if (last && tick === d.marks.length - 1 && mark.at >= last.at) {
        const range = includePrice(last.range ?? includePrice(undefined, last.price), mark.price);
        if (range.low !== (last.range?.low ?? last.price) || range.high !== (last.range?.high ?? last.price)) {
          last.range = range;
        }
        this.save(d);
        continue;
      }
      if (tick < d.marks.length || tick < d.score.prices.length || tick > d.marks.length + 6) continue;
      while (d.marks.length < tick) d.marks.push(null);
      d.marks.push(mark);
      if (!d.score.prices.length && tick <= 6 && d.marks.slice(0, tick).every(m => !m)) opening = true;
      d.retry = 0;
      this.save(d);
    }
    return opening;
  }

  view(d: Deal, room: Room, index: 0 | 1): ArenaSeat {
    const payment = d.payment;
    const balance = payment?.balances[index];
    const gaps = d.balances?.gaps;
    const funding: Funding = {
      reviewed: !!(index === 0 ? room.host_ok : room.guest_ok),
      ...(d.renewed && BEFORE.has(d.phase) ? { renewed: true } : {}),
      ...(d.phase === 'review' ? {
        readiness: gaps && !d.failures
          ? { ...gaps[index], opponentReady: !hasShortfall(gaps[index === 0 ? 1 : 0]) } : null,
      } : {}),
      phase: d.phase, quote: d.quote && { ...d.quote, index }, moveHash: d.blockhash,
      slot: payment?.slot ?? null, payout: payment?.amounts[index] ?? null,
      usdc: balance?.usdc ?? null, lamports: balance?.lamports ?? null,
      cost: payment?.costs[index] ?? null,
      issue: d.issue ?? (d.phase === 'playing' && d.missedStart?.[index] ? 'The side missed the start.' : null),
    };
    const common = { id: d.id, expiresAt: room.expires, stake: d.amount, funding };
    if (BEFORE.has(d.phase)) return {
      ...common, phase: 'paired', mode: room.code ? 'private' : 'quick', revision: d.revision,
      agreed: !!d.signatures[index], opponentAgreed: !!d.signatures[1 - index],
    };
    return { ...common, phase: 'game', game: game(d,index), record: d.returned ? 'confirmed' : 'pending' };
  }

  change(room: Room, d: Deal, index: 0 | 1, req: ArenaRequest, now: number, proof?: Approval): Rejection | null {
    const q = d.quote;
    if (req.action === 'renew') {
      if (!BEFORE.has(d.phase)) return null;
      this.present(room, d, index, now);
      if (d.phase === 'review' && !d.balances) d.retry = 0;
    } else if (req.action === 'retry') {
      if (d.phase === 'failed') {
        this.refreshQuote(d, now);
        return null;
      }
      // A second client can still be retrying the previous revision.
      if (BEFORE.has(d.phase) && !(d.phase === 'review' && d.balances?.gaps.some(hasShortfall))) return null;
      d.retry = 0;
    } else if (req.action === 'fund') {
      if (d.phase !== 'review' || !q || req.revision !== d.revision || d.signatures[index] ||
          req.approval.blockhash !== q.blockhash || now >= q.expires * 1_000 - 2_000) return 'arena_changed';
      if (d.failures || !d.balances || d.balances.gaps.some(hasShortfall)) return 'arena_balances';
      const tx = fundingTx(d.id, d.amount, q);
      if (!ed25519.verify(base64.decode(req.approval.signature), tx.serializeMessage(),
        base58.decode(d.pair[index].wallet))) return 'arena_changed';
      d.signatures[index] = req.approval.signature;
      this.present(room, d, index, now);
      if (d.signatures.every(Boolean)) {
        delete d.balances;
        d.market = ARENA_MARKET;
        d.phase = 'broadcast';
        d.retry = 0;
        // A signed submission is durably recoverable even after the reservation would have expired.
        this.sql.exec('UPDATE rooms SET expires = ? WHERE id = ?', Number.MAX_SAFE_INTEGER, d.id);
      }
    } else if (req.action === 'setup') {
      if (d.phase !== 'playing' || !d.score?.start || d.score.outcome || d.inputs[index] ||
          d.score.players[index]!.sequence !== 0) return 'arena_setup_locked';
      const next = saveSetup(d.setups?.[index], req, d.score.start, now);
      if (!next) return 'arena_setup_locked';
      d.setups ??= [INITIAL_SETUP, INITIAL_SETUP];
      d.setups[index] = next;
    } else if (req.action === 'move' || req.action === 'forfeit') {
      const s = d.score;
      if (!proof || d.phase !== 'playing' || !s?.start || s.outcome || now >= s.start + 30_000 ||
          (d.inputs[index] && req.action !== 'forfeit')) return 'arena_move_rejected';
      const input: SignedInput = req.action === 'move' ? {
        ...proof, move: req.move, sequence: req.sequence, tick: req.tick,
        ...(req.order ? { order: req.order } : {}),
        ...(req.timing ? { timing: req.timing } : {}),
      } : { ...proof, tick: 0, sequence: 0, move: 'forfeit' };
      if (req.action === 'move' && req.timing === 'start') {
        const p = s.players[index]!;
        if (p.sequence || p.side || p.pending || s.prices.length || d.marks.length ||
            !canLockSide(d.setups?.[index], req, s.start, now, d.chartAt)) return 'arena_side_missed';
      } else if (req.action === 'move') {
        const p = s.players[index]!;
        const elapsed = Math.floor((now - s.start) / 1_000);
        const fast = req.timing === 'next';
        const fresh = d.chartAt !== undefined && d.chartAt >= now - 3_000 && d.chartAt <= now + 1_000;
        if (elapsed < 0 || (!s.prices.length && !(fast && fresh)) ||
            (fast && elapsed - (s.prices.length - 1) > 3) ||
            req.tick < s.prices.length - 1 || req.tick > s.prices.length + 6 ||
            req.tick > elapsed + (fast ? 1 : 2) ||
            (req.order && BigInt(req.order.margin) > BigInt(p.equity)) ||
            req.sequence !== p.sequence || p.pending || p.equity === '0' || d.marks.length > req.tick + 1 ||
            now >= s.start + (req.tick + 1) * 1_000 || (req.move !== 'close' && p.entries >= 3) ||
            Boolean(p.side) !== (req.move === 'close' || req.move === 'reverse')) return 'arena_move_rejected';
      }
      const key = d.pair[index].key;
      const tx = actionTx(d.id, key, input.blockhash, input.tick, input.sequence, input.move, input.order, input.timing);
      if (!ed25519.verify(base64.decode(proof.signature), tx.serializeMessage(), base58.decode(key))) {
        return 'arena_move_rejected';
      }
      d.inputs[index] = input;
      if (d.missedStart) d.missedStart[index] = false;
      d.issue = null;
      d.retry = 0;
    } else if (d.phase === 'paid' && req.action === 'rematch') {
      if (!d.replay.every(Boolean) || !room.guest || room.host.startsWith('left:') ||
          room.guest.startsWith('left:')) return 'arena_round_changed';
      if (index === 0 ? room.guest_ok : room.host_ok) {
        const id = crypto.randomUUID();
        this.sql.exec('DELETE FROM deals WHERE id = ?', d.id);
        this.sql.exec(`
          UPDATE rooms SET id = ?, revision = 0, expires = ?, host_ok = 0, guest_ok = 0 WHERE id = ?
        `, id, now + 120_000, d.id);
        this.create(id, d.amount, 0, room.host, room.guest);
      } else {
        this.sql.exec(index === 0 ? 'UPDATE rooms SET host_ok = 1, expires = ? WHERE id = ?'
          : 'UPDATE rooms SET guest_ok = 1, expires = ? WHERE id = ?', now + 120_000, d.id);
      }
      return null;
    } else if (req.action === 'finish' || req.action === 'rematch') {
      if (d.phase !== 'result' || now >= d.until) return 'arena_round_changed';
      if (req.action === 'rematch') {
        if (d.score?.outcome === 4) return 'arena_round_changed';
        d.replay[index] = true;
      }
      if (req.action === 'finish' || d.replay.every(Boolean)) d.until = now;
      d.retry = 0;
    } else if (req.action === 'dismiss' && d.phase === 'paid') {
      d.replay = [false, false];
      this.save(d);
      const other = index === 0 ? room.guest : room.host;
      if (other?.startsWith('left:')) this.sql.exec('DELETE FROM rooms WHERE id = ?', d.id);
      else this.sql.exec(index === 0 ? 'UPDATE rooms SET host = ? WHERE id = ?'
        : 'UPDATE rooms SET guest = ? WHERE id = ?', 'left:' + d.id, d.id);
      return null;
    } else if (req.action === 'counter' && BEFORE.has(d.phase)) {
      if (!room.code || d.revision !== req.revision || req.stake === d.amount) return 'arena_changed';
      this.sql.exec('UPDATE rooms SET revision = revision + 1, stake = ? WHERE id = ?', req.stake, d.id);
      this.present(room, d, index, now);
      d.amount = req.stake;
      d.revision += 1;
      d.phase = 'preparing';
      d.renewed = false;
      delete d.balances;
      d.signatures = [null, null];
      d.quote = null;
      d.retry = 0;
      d.failures = 0;
      d.issue = null;
      this.save(d);
      return null;
    } else if (req.action === 'leave' && BEFORE.has(d.phase)) {
      this.sql.exec('DELETE FROM rooms WHERE id = ?', d.id);
      return null;
    } else return 'arena_round_changed';
    this.save(d);
    return null;
  }
}
