import {
  ARENA_CODE_ALPHABET, ARENA_CODE_LENGTH, ARENA_TIERS,
  type ArenaLobby, type ArenaNetwork, type ArenaRequest, type ArenaSeat, type Tier,
} from '../../../src/integrations/perps-arena/protocol';
import { advance, newRound, play, viewRound, type Mark, type Round } from './arenaRound';
import type { ArenaJournal } from './arenaPer';
import type { ArenaDeals } from './arenaDeals';
import type { Approval, Participant } from '../../../src/integrations/perps-arena/funds';

const QUEUE_LEASE = 20_000;
const INVITE_LIFETIME = 5 * 60_000;
const REVIEW_LIFETIME = 2 * 60_000;
const REPLAY_LIFETIME = 10 * 60_000;

export type Room = {
  id: string; host: string; guest: string | null; code: string | null; stake: string | null;
  expires: number; revision: number; host_ok: number; guest_ok: number;
};
export type Rejection = 'arena_busy' | 'arena_expired' | 'arena_room_unavailable' | 'arena_changed'
  | 'arena_setup_locked' | 'arena_side_missed'
  | 'arena_move_rejected' | 'arena_round_changed' | 'arena_recording_busy'
  | 'idempotency_conflict' | 'arena_balances';
type Result = ArenaLobby | { error: Rejection };
export type ArenaCall = {
  owner: string; request: ArenaRequest; key: string; bodyHash: string;
  person?: Participant; proof?: Approval;
};

export function inviteCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(ARENA_CODE_LENGTH));
  return Array.from(bytes, (byte) => ARENA_CODE_ALPHABET[byte % ARENA_CODE_ALPHABET.length]).join('');
}

/** One transaction per command. All tiers share one book so a multi-tier search can win only one seat. */
export class ArenaBook {
  constructor(
    private readonly sql: SqlStorage, private readonly network: ArenaNetwork,
    private readonly journal?: ArenaJournal,
    private readonly deals?: ArenaDeals,
    private readonly requireLobby = false,
  ) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY, host TEXT UNIQUE NOT NULL, guest TEXT UNIQUE, code TEXT UNIQUE,
        stake TEXT, created INTEGER NOT NULL, expires INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
        host_ok INTEGER NOT NULL DEFAULT 0, guest_ok INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS room_expiry ON rooms(expires);
      CREATE TABLE IF NOT EXISTS rounds (
        room TEXT PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
        body TEXT NOT NULL, deadline INTEGER
      );
      CREATE INDEX IF NOT EXISTS active_deadline ON rounds(deadline);
      CREATE TABLE IF NOT EXISTS queue (
        room TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE, tier TEXT NOT NULL,
        PRIMARY KEY(room, tier)
      );
      CREATE INDEX IF NOT EXISTS queue_tier ON queue(tier,room);
      CREATE TABLE IF NOT EXISTS receipts (
        owner TEXT NOT NULL, request_id TEXT NOT NULL, hash TEXT NOT NULL, result TEXT NOT NULL,
        expires INTEGER NOT NULL, PRIMARY KEY(owner,request_id)
      );
      CREATE INDEX IF NOT EXISTS receipt_expiry ON receipts(expires);
    `);
  }

  private save(id: string, round: Round, record = true) {
    const body = JSON.stringify(round);
    this.sql.exec('INSERT OR REPLACE INTO rounds(room, body, deadline) VALUES (?,?,?)',
      id, body, round.result ? null : round.deadline);
    if (record && round.recording) this.journal?.append(id, body);
  }

  private round(id: string): Round | null {
    const row = this.sql.exec<{ body: string }>('SELECT body FROM rounds WHERE room = ?', id).toArray()[0];
    return row ? JSON.parse(row.body) as Round : null;
  }

  nextDeadline() {
    return this.sql.exec<{ next: number | null }>('SELECT min(deadline) AS next FROM rounds').one().next;
  }

  tick(now: number, mark?: Mark) {
    const rows = this.sql.exec<{ room: string; body: string }>(
      'SELECT room, body FROM rounds WHERE deadline <= ?', mark ? Number.MAX_SAFE_INTEGER : now,
    ).toArray();
    for (const row of rows) {
      const round = JSON.parse(row.body) as Round;
      if (advance(round, now, mark)) this.save(row.room, round);
    }
  }

  prune(now: number): number | null {
    if (this.deals) this.sql.exec(`
      DELETE FROM identities WHERE seen < ? AND NOT EXISTS (
        SELECT 1 FROM rooms WHERE host = identities.actor OR guest = identities.actor
      )`, now - REPLAY_LIFETIME);
    this.sql.exec('DELETE FROM rooms WHERE expires <= ?', now);
    this.sql.exec('DELETE FROM receipts WHERE expires <= ?', now);
    return this.sql.exec<{ next: number | null }>(`
      SELECT min(expiry) AS next FROM (
        SELECT min(expires) AS expiry FROM rooms UNION ALL SELECT min(expires) FROM receipts
      )
    `).one().next;
  }

  execute(call: ArenaCall, now: number): Result {
    const { owner, request } = call;
    if (this.deals && !this.deals.register(call, now)) return { error: 'arena_changed' };
    this.tick(now);
    if (request.action === 'status') return this.snapshot(owner, now);
    this.prune(now);
    const replay = this.replay(call);
    if (replay) return replay;
    if (this.requireLobby && !('id' in request)) return { error: 'arena_recording_busy' };
    return this.record(call, now, this.change(owner, request, now, call.proof));
  }

  replay({ owner, key, bodyHash }: ArenaCall): Result | undefined {
    const replay = this.sql.exec<{ hash: string; result: string }>(
      'SELECT hash, result FROM receipts WHERE owner = ? AND request_id = ?', owner, key,
    ).toArray()[0];
    if (replay) return replay.hash === bodyHash ? JSON.parse(replay.result) as Result : { error: 'idempotency_conflict' };
    return undefined;
  }

  record({ owner, key, bodyHash }: ArenaCall, now: number, error: Rejection | null): Result {
    const result = error ? { error } : this.snapshot(owner, now);
    this.sql.exec('INSERT INTO receipts VALUES (?,?,?,?,?)',
      owner, key, bodyHash, JSON.stringify(result), now + REPLAY_LIFETIME);
    return result;
  }

  room(owner: string, now: number) {
    return this.sql.exec<Room>(
      'SELECT * FROM rooms WHERE (host = ? OR guest = ?) AND expires > ?', owner, owner, now,
    ).toArray()[0];
  }

  private change(owner: string, req: Exclude<ArenaRequest, { action: 'status' }>, now: number, proof?: Approval): Rejection | null {
    const current = this.room(owner, now);
    if ('id' in req) {
      if (!current || current.id !== req.id) return 'arena_expired';
      if (this.deals && current.guest) {
        const deal = this.deals.read(current.id);
        if (!deal) return 'arena_expired';
        return this.deals.change(current, deal, current.host === owner ? 0 : 1, req, now, proof);
      }
      if (req.action === 'fund' || req.action === 'dismiss' || req.action === 'retry') return 'arena_changed';
      const round = this.round(current.id);
      const host = current.host === owner;
      if ((req.action === 'ready' || req.action === 'rematch') && this.journal && !this.journal.canStart()) {
        return 'arena_recording_busy';
      }
      if (req.action === 'setup' || req.action === 'move' || req.action === 'forfeit' ||
          req.action === 'rematch' || req.action === 'finish') {
        if (!round) return 'arena_round_changed';
        const change = play(round, host ? 'host' : 'guest', req, now);
        if (change === 'arena_round_changed' ||
            change === 'arena_setup_locked' || change === 'arena_side_missed') return change;
        if (change === 'restart') {
          // Only the same two players and terms may rematch. Rotate the ID to fence delayed inputs.
          const id = crypto.randomUUID();
          this.sql.exec('DELETE FROM rounds WHERE room = ?', current.id);
          this.sql.exec('UPDATE rooms SET id = ?, expires = ? WHERE id = ?', id, now + REPLAY_LIFETIME, current.id);
          this.save(id, newRound(now, !!this.journal));
        } else {
          this.save(current.id, round, req.action === 'move' || req.action === 'forfeit');
          if (change === 'dismiss') {
            // Preserve the other player's result even if this player immediately joins a new game.
            const other = host ? current.guest : current.host;
            if (other?.startsWith('left:')) this.sql.exec('DELETE FROM rooms WHERE id = ?', current.id);
            else this.sql.exec(host ? 'UPDATE rooms SET host = ? WHERE id = ?'
              : 'UPDATE rooms SET guest = ? WHERE id = ?', 'left:' + current.id, current.id);
          }
        }
        return null;
      }
      if (round) return 'arena_round_changed';
      if (req.action === 'leave') {
        this.sql.exec('DELETE FROM rooms WHERE id = ?', current.id);
      } else if (req.action === 'renew') {
        // A heartbeat arriving after pairing must never turn the match back into a search.
        if (!current.guest && !current.code) {
          this.sql.exec('UPDATE rooms SET expires = ? WHERE id = ?', now + QUEUE_LEASE, current.id);
        }
      } else if ('revision' in req) {
        if (!current.guest || current.revision !== req.revision) return 'arena_changed';
        if (req.action === 'counter') {
          if (!current.code || req.stake === current.stake) return 'arena_changed';
          this.sql.exec(`
            UPDATE rooms SET stake = ?, revision = revision + 1, host_ok = 0, guest_ok = 0 WHERE id = ?
          `, req.stake, current.id);
        } else {
          this.sql.exec(host
            ? 'UPDATE rooms SET host_ok = 1 WHERE id = ?'
            : 'UPDATE rooms SET guest_ok = 1 WHERE id = ?', current.id);
          if (host ? current.guest_ok : current.host_ok) {
            this.sql.exec('UPDATE rooms SET expires = ? WHERE id = ?', now + REPLAY_LIFETIME, current.id);
            this.save(current.id, newRound(now, !!this.journal));
          }
        }
      }
      return null;
    }

    if (current) return 'arena_busy';
    if (req.action === 'join') {
      const invite = this.sql.exec<Room>(
        'SELECT * FROM rooms WHERE code = ? AND guest IS NULL', req.code,
      ).toArray()[0];
      if (!invite || !invite.stake || (this.deals && !this.deals.canPair(invite.host, owner))) {
        return 'arena_room_unavailable';
      }
      this.pair(invite.id, owner, invite.stake, now);
      return null;
    }
    if (req.action === 'create') {
      this.sql.exec('INSERT INTO rooms(id,host,code,stake,created,expires) VALUES (?,?,?,?,?,?)',
        crypto.randomUUID(), owner, inviteCode(), req.stake, now, now + INVITE_LIFETIME);
      return null;
    }

    const placeholders = req.stakes.map(() => '?').join(',');
    const other = this.sql.exec<{ id: string; tier: Tier; host: string }>(`
      SELECT r.id, q.tier, r.host FROM rooms r JOIN queue q ON q.room = r.id
      WHERE q.tier IN (${placeholders}) AND r.host != ? AND r.guest IS NULL AND r.code IS NULL
      ORDER BY r.created, r.rowid, length(q.tier), q.tier LIMIT 12
    `, ...req.stakes, owner).toArray().find(r => !this.deals || this.deals.canPair(r.host, owner));
    if (other) {
      this.pair(other.id, owner, other.tier, now);
    } else {
      const id = crypto.randomUUID();
      this.sql.exec('INSERT INTO rooms(id,host,created,expires) VALUES (?,?,?,?)', id, owner, now, now + QUEUE_LEASE);
      for (const tier of req.stakes) this.sql.exec('INSERT INTO queue VALUES (?,?)', id, tier);
    }
    return null;
  }

  pair(id: string, guest: string, stake: string, now: number, privateRoom = false) {
    if (this.deals) {
      const { host } = this.sql.exec<{ host: string }>('SELECT host FROM rooms WHERE id = ?', id).one();
      this.deals.create(id, stake, 0, host, guest, privateRoom);
    }
    this.sql.exec('DELETE FROM queue WHERE room = ?', id);
    this.sql.exec('UPDATE rooms SET guest = ?, stake = ?, expires = ? WHERE id = ?',
      guest, stake, now + REVIEW_LIFETIME, id);
  }

  private snapshot(owner: string, now: number): ArenaLobby {
    const counts = this.sql.exec<{ tier: Tier; total: number }>(`
      SELECT q.tier, count(*) AS total FROM queue q JOIN rooms r ON r.id = q.room
      WHERE r.expires > ? AND r.host != ? AND r.guest IS NULL GROUP BY q.tier
    `, now, owner).toArray();
    const waiting = {} as Record<Tier, number>;
    for (const tier of ARENA_TIERS) waiting[tier] = counts.find((row) => row.tier === tier)?.total ?? 0;
    const room = this.room(owner, now);
    return { now, network: this.network, waiting, seat: room ? this.view(room, owner) : null };
  }

  private view(room: Room, owner: string): ArenaSeat {
    const { id, code, stake, expires: expiresAt, revision } = room;
    if (room.guest && stake) {
      const host = room.host === owner;
      const deal = this.deals?.read(id);
      if (deal && this.deals) return this.deals.view(deal, room, host ? 0 : 1);
      const round = this.round(id);
      if (round) return {
        phase: 'game', id, stake, expiresAt, game: viewRound(round, host ? 'host' : 'guest'),
        record: !round.recording ? 'paper' : !this.journal || this.journal.pending(id) ? 'pending' : 'confirmed',
      };
      return {
        phase: 'paired', id, expiresAt, stake, revision, mode: code ? 'private' : 'quick',
        agreed: Boolean(host ? room.host_ok : room.guest_ok),
        opponentAgreed: Boolean(host ? room.guest_ok : room.host_ok),
      };
    }
    if (code && stake) return { phase: 'inviting', id, expiresAt, code, stake };
    const choices = this.sql.exec<{ tier: Tier }>('SELECT tier FROM queue WHERE room = ?', id).toArray();
    return { phase: 'searching', id, expiresAt, stakes: ARENA_TIERS.filter((t) => choices.some((q) => q.tier === t)) };
  }
}
