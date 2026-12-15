import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, base64 } from '@scure/base';
import { PublicKey } from '@solana/web3.js';

import type { Approval, Funding, Pair, Participant, Quote } from '../../../src/integrations/perps-arena/funds';
import type { ArenaSeat, ArenaRequest } from '../../../src/integrations/perps-arena/protocol';
import { actionTx, fundingTx, profile } from '../../../src/integrations/perps-arena/instructions';
import { OPENING_EQUITY, type GameView, type Move } from '../../../src/integrations/perps-arena/game';
import type { Score } from './arenaChain';
import type { ArenaCall, Room, Rejection } from './arenaBook';
import type { Mark } from './arenaRound';

export type SignedInput = Approval & { tick: number; sequence: number; move: Move | 'forfeit' };
export type Payment = {
  slot: number; amounts: string[]; costs: string[];
  balances: ({ usdc: string; lamports: string } | null)[];
};
export type Deal = {
  id: string; revision: number; amount: string; pair: Pair; phase: Funding['phase'];
  quote: Quote | null; signatures: (string | null)[]; funded: number; score: Score | null;
  inputs: (SignedInput | null)[]; marks: Mark[]; blockhash: string | null; issue: string | null;
  until: number; replay: boolean[]; returned: boolean; payment: Payment | null;
  attempt: { signature: string; hash: string; height: number } | null;
  retry: number; failures: number;
};
const idle = { side: null, equity: OPENING_EQUITY, entry: null, entries: 0, sequence: 0, pending: null };
const BEFORE = new Set<Funding['phase']>(['preparing','review','failed']);
const ACTIVE = "phase NOT IN ('failed','paid')";

export function game(deal: Deal, index: number): GameView {
  const { score } = deal;
  const other = 1 - index;
  const p = score?.players[index] ?? idle;
  const move = deal.inputs[index]?.move;
  return {
    ...p, startsAt: score?.start || null, prices: score?.prices ?? [],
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
      id, revision, amount, pair: [a,b], phase: 'preparing', quote: null, signatures: [null,null],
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

  next() {
    return this.sql.exec<{ at: number | null }>(`SELECT min(retry) AS at FROM deals WHERE ${ACTIVE}`).one().at;
  }

  due(now: number) {
    return this.sql.exec<{ body: string }>(
      `SELECT body FROM deals WHERE ${ACTIVE} AND retry <= ? ORDER BY retry LIMIT 6`, now,
    ).toArray().map(r => JSON.parse(r.body) as Deal);
  }

  needsFeed() {
    return this.sql.exec("SELECT 1 FROM deals WHERE phase IN ('delegating','playing') LIMIT 1").toArray().length > 0;
  }

  observe(mark: Mark, now: number) {
    const rows = this.sql.exec<{ body: string }>("SELECT body FROM deals WHERE phase = 'playing'").toArray();
    for (const row of rows) {
      const d: Deal = JSON.parse(row.body);
      if (!d.score?.start || d.score.outcome || d.marks.length >= 31) continue;
      const due = d.score.start + d.marks.length * 1_000;
      if (now < due || now > due + 3_000 || mark.at < due - 3_000 || mark.at >= due + 2_000 ||
          (d.marks.at(-1)?.slot ?? 0) >= mark.slot) continue;
      d.marks.push(mark);
      d.retry = 0;
      this.save(d);
    }
  }

  view(d: Deal, room: Room, index: 0 | 1): ArenaSeat {
    const payment = d.payment;
    const balance = payment?.balances[index];
    const funding: Funding = {
      reviewed: !!(index === 0 ? room.host_ok : room.guest_ok),
      phase: d.phase, quote: d.quote && { ...d.quote, index }, moveHash: d.blockhash,
      slot: payment?.slot ?? null, payout: payment?.amounts[index] ?? null,
      usdc: balance?.usdc ?? null, lamports: balance?.lamports ?? null,
      cost: payment?.costs[index] ?? null, issue: d.issue,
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
    if (req.action === 'retry') {
      d.retry = 0;
      if (d.phase === 'failed') {
        this.create(d.id, d.amount, d.revision + 1, room.host, room.guest!);
        this.sql.exec('UPDATE rooms SET revision = revision + 1, expires = ? WHERE id = ?', now + 120_000, d.id);
        return null;
      }
    } else if (req.action === 'fund') {
      if (d.phase !== 'review' || !q || req.revision !== d.revision || d.signatures[index] ||
          req.approval.blockhash !== q.blockhash || now >= q.expires * 1_000 - 2_000) return 'arena_changed';
      const tx = fundingTx(d.id, d.amount, q);
      if (!ed25519.verify(base64.decode(req.approval.signature), tx.serializeMessage(),
        base58.decode(d.pair[index].wallet))) return 'arena_changed';
      d.signatures[index] = req.approval.signature;
      if (d.signatures.every(Boolean)) {
        d.phase = 'broadcast';
        d.retry = 0;
        // A signed submission is durably recoverable even after the reservation would have expired.
        this.sql.exec('UPDATE rooms SET expires = ? WHERE id = ?', Number.MAX_SAFE_INTEGER, d.id);
      }
    } else if (req.action === 'move' || req.action === 'forfeit') {
      const s = d.score;
      if (!proof || d.phase !== 'playing' || !s?.start || s.outcome || now >= s.start + 30_000 ||
          (d.inputs[index] && req.action !== 'forfeit')) return 'arena_move_rejected';
      const input: SignedInput = req.action === 'move' ? {
        ...proof, move: req.move, sequence: req.sequence, tick: req.tick,
      } : { ...proof, tick: 0, sequence: 0, move: 'forfeit' };
      if (req.action === 'move') {
        const p = s.players[index]!;
        if (!s.prices.length || req.tick < s.prices.length - 1 || req.tick > s.prices.length + 2 ||
            req.sequence !== p.sequence || p.pending || p.equity === '0' || d.marks[req.tick + 1] ||
            now >= s.start + (req.tick + 1) * 1_000 || (req.move !== 'close' && p.entries >= 3) ||
            Boolean(p.side) !== (req.move === 'close' || req.move === 'reverse')) return 'arena_move_rejected';
      }
      const key = d.pair[index].key;
      const tx = actionTx(d.id, key, input.blockhash, input.tick, input.sequence, input.move);
      if (!ed25519.verify(base64.decode(proof.signature), tx.serializeMessage(), base58.decode(key))) {
        return 'arena_move_rejected';
      }
      d.inputs[index] = input;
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
      this.create(d.id, req.stake, d.revision + 1, room.host, room.guest!);
      return null;
    } else if (req.action === 'leave' && BEFORE.has(d.phase)) {
      this.sql.exec('DELETE FROM rooms WHERE id = ?', d.id);
      return null;
    } else if (req.action !== 'renew') return 'arena_round_changed';
    this.save(d);
    return null;
  }
}
