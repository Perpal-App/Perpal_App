import { ARENA_TIERS, type ArenaRequest } from '../../../src/integrations/perps-arena/protocol';
import { type ArenaBook, type ArenaCall, type Rejection, type Room } from './arenaBook';
import { type ArenaDeals, type Deal } from './arenaDeals';
import { matches, type Ledger, type Pending, type Reservation } from './arenaLobbyPda';

export const beforeFunding = (d: Deal) => ['preparing', 'review', 'failed'].includes(d.phase);

export function isPair(r: Reservation, room: Room, d: Deal, amount: string) {
  return !!room.guest && !!r.guest && room.code === r.code && amount === r.stake &&
    matches(r.host, room.host, d.pair[0]) && matches(r.guest, room.guest, d.pair[1]);
}

// SQL is a read model for status, signatures and alarm scheduling. Never choose
// a counterparty or stake here. Only copy the selected reservation after PER ACK.
export class ArenaReservations {
  constructor(private readonly book: ArenaBook, private readonly deals: ArenaDeals) {}

  private byId(id: string) {
    return this.deals.sql.exec<Room>('SELECT * FROM rooms WHERE id = ?', id).toArray()[0];
  }

  align(r: Reservation) {
    this.deals.sql.exec('UPDATE rooms SET expires = ? WHERE id = ?', r.expires, r.id);
    const d = this.deals.read(r.id);
    if (d && beforeFunding(d)) {
      d.presence = [r.until[0]! - 120_000, r.until[1]! - 120_000];
      this.deals.save(d);
    }
  }

  private admit(c: Pending, r: Reservation, now: number): Rejection | null {
    const { owner, request: req, person } = c.call;
    const sql = this.deals.sql;
    if (r.code !== (c.code || null)) return 'arena_changed';
    if (!r.guest) {
      if (r.id !== c.id || !matches(r.host, owner, person)) return 'arena_changed';
      const tiers = ARENA_TIERS.filter((_, i) => r.mask & (1 << i));
      if (req.action === 'queue' ? req.stakes.join() !== tiers.join()
        : req.action !== 'create' || req.stake !== r.stake) return 'arena_changed';
      sql.exec('INSERT INTO rooms(id,host,code,stake,created,expires) VALUES(?,?,?,?,?,?)',
        r.id, owner, r.code, r.stake, now, r.expires);
      for (const tier of tiers) sql.exec('INSERT INTO queue VALUES (?,?)', r.id, tier);
    } else {
      const current = this.byId(r.id);
      if (!current || current.guest || !r.stake || current.code !== r.code ||
          !matches(r.host, current.host, this.deals.identity(current.host)) ||
          !matches(r.guest, owner, person) || !this.deals.canPair(current.host, owner)) {
        return 'arena_room_unavailable';
      }
      if (req.action === 'queue') {
        if (!req.stakes.some(t => t === r.stake) ||
            !sql.exec('SELECT 1 FROM queue WHERE room = ? AND tier = ?', r.id, r.stake).toArray().length) {
          return 'arena_changed';
        }
      } else if (req.action !== 'join' || current.stake !== r.stake) return 'arena_changed';
      this.book.pair(r.id, owner, r.stake, now, true);
      this.align(r);
    }
    return null;
  }

  private sync(c: Pending, ledger: Ledger, now: number): Rejection | null {
    const { request: req, owner, person } = c.call;
    const r = ledger.rooms.find(entry => entry.id === ledger.selected);
    if (ledger.error) {
      if (ledger.error === 'arena_expired' && 'id' in req) {
        const old = this.byId(c.id);
        const d = this.deals.read(c.id);
        if (old && (!d || beforeFunding(d)) && !ledger.rooms.some(entry => entry.id === c.id)) {
          this.deals.sql.exec('DELETE FROM rooms WHERE id = ?', c.id);
        }
      }
      return ledger.error;
    }
    if (!('id' in req)) return r && r.expires > now ? this.admit(c, r, now) : 'arena_expired';
    const current = this.byId(c.id);
    if (!current || (current.host !== owner && current.guest !== owner)) return 'arena_expired';
    const d = this.deals.read(c.id);
    if (req.action === 'leave') {
      if (ledger.selected !== c.id || r || (d && !beforeFunding(d))) return 'arena_changed';
      this.deals.sql.exec('DELETE FROM rooms WHERE id = ?', c.id);
      return null;
    }
    if (!r || r.expires <= now || (req.action !== 'rematch' && r.id !== c.id)) return 'arena_expired';
    if (!d) {
      if (req.action !== 'renew' || r.guest || !matches(r.host, owner, person)) return 'arena_changed';
    } else {
      const expected = req.action === 'counter' ? req.stake : d.amount;
      if (!isPair(r, current, d, expected) || d.amount !== c.previous) return 'arena_changed';
      const index = current.host === owner ? 0 : 1;
      // A blockhash may have rotated while the same stake revision was in flight.
      const update: ArenaRequest = req.action === 'counter' ? { ...req, revision: d.revision } : req;
      const error = this.deals.change(current, d, index, update, now, undefined, r.id);
      if (error) return error;
    }
    this.align(r);
    return null;
  }

  confirm(c: Pending, ledger: Ledger, now: number) {
    return this.book.record(c.call, now, this.sync(c, ledger, now));
  }

  approve(call: ArenaCall, current: Room, ledger: Ledger) {
    const now = Date.now();
    const d = this.deals.read(current.id);
    const r = ledger.rooms.find(entry => entry.id === current.id);
    if (!d || !beforeFunding(d) || !r || r.expires <= now || !isPair(r, current, d, d.amount)) {
      return this.book.record(call, now, 'arena_expired');
    }
    return this.book.execute(call, now);
  }
}
