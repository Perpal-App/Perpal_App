import { base64 } from '@scure/base';
import { PublicKey } from '@solana/web3.js';
import { Buffer } from 'buffer';

import { accounts, actionTx, commitPayoutIx, controlIx, expireRoundIx, profile, tickIx } from '../../../src/integrations/perps-arena/instructions';
import { OPENING_EQUITY, RESULT_WINDOW_MS, openingPhase } from '../../../src/integrations/perps-arena/game';
import { ArenaChain, ChainDelay, readBoard, type Score } from './arenaChain';
import { ArenaDeals, type Deal } from './arenaDeals';
import { ArenaPayout } from './arenaPayout';

const callbackGrace = 10_000;
const safetyWindow = 180_000;
const unscored = () => ({
  equity: OPENING_EQUITY, entry: null, side: null, sequence: 0, entries: 0, pending: null,
});

export class ArenaDriver {
  private readonly payouts: ArenaPayout;
  private recent: { at: number; hash: string } | null = null;
  private gettingHash: Promise<string> | null = null;

  constructor(private readonly deals: ArenaDeals, private readonly chain: ArenaChain) {
    this.payouts = new ArenaPayout(deals, chain);
  }

  private async hash() {
    if (this.recent && Date.now() - this.recent.at < 4_000) return this.recent.hash;
    this.gettingHash ??= this.chain.latest(true).then(b => {
      this.recent = { at: Date.now(), hash: b.blockhash };
      return b.blockhash;
    }).finally(() => { this.gettingHash = null; });
    return this.gettingHash;
  }

  async run(d: Deal) {
    const change = (fn: (state: Deal) => void) => this.deals.update(d.id, d.revision, fn);
    const now = Date.now();
    change(live => { live.retry = now + (d.phase === 'preparing' ? 8_000 : d.phase === 'playing' ? 260 : 900); });
    try {
      switch (d.phase) {
        case 'preparing': await this.payouts.quote(d); break;
        case 'review': await this.payouts.review(d); break;
        case 'broadcast': await this.payouts.broadcast(d); break;
        case 'playing':
        case 'delegating':
        case 'result': await this.progress(d, now); break;
        case 'settling': await this.payouts.settle(d); break;
        case 'refresh': await this.payouts.refresh(d); break;
      }
      change(live => {
        live.failures = 0;
        if (live.issue?.startsWith('Connection')) live.issue = null;
      });
    } catch (error) {
      change(live => {
        if (live.phase !== d.phase) return;
        live.failures = Math.min(6, live.failures + 1);
        const quick = live.phase === 'playing' || live.phase === 'delegating';
        live.retry = Date.now() + Math.min(quick ? 850 : 12_000, 160 * 2 ** live.failures) + Math.random() * 100;
        if (live.phase === 'review' && live.quote) {
          live.retry = Math.min(live.retry, live.quote.expires * 1_000);
        }
        if (live.failures > 1) {
          const step = error instanceof ChainDelay ? error.stage : live.phase;
          live.issue = 'Connection delayed (' + step + '). Retrying from the last confirmed state.';
        }
      });
    }
  }

  private setScore(d: Deal, score: Score, returned: boolean, hash: string | null) {
    this.deals.update(d.id, d.revision, live => {
      if (live.score && !returned && (live.score.prices.length > score.prices.length ||
          live.score.players.some((p, i) => p.sequence > score.players[i]!.sequence))) return;
      live.score = score;
      live.returned = returned;
      live.blockhash = hash;
      live.issue = null;
      if (score.outcome) {
        if (!live.until) live.until = score.ended + RESULT_WINDOW_MS;
        live.phase = returned && Date.now() >= live.until ? 'settling' : 'result';
        live.inputs = [null,null];
        live.retry = Math.max(live.until, Date.now() + (returned ? 0 : 750));
      } else {
        live.phase = 'playing';
        if (!live.inputs.some(Boolean) && live.marks.length <= score.prices.length && live.retry > 0) {
          // New picks and marks wake us directly. Keep a watchdog for socket
          // recovery, a fresh signing hash in setup, and missing-price expiry.
          const now = Date.now();
          live.retry = score.start > now + 1_200
            ? Math.min(score.start - 600, now + 3_000) : now + 1_500;
        }
        for (const i of [0,1]) {
          const action = live.inputs[i];
          if (live.missedStart && score.players[i]!.sequence) live.missedStart[i] = false;
          if (!action || action.move === 'forfeit') continue;
          if (score.players[i]!.sequence > action.sequence) live.inputs[i] = null;
          else if (action.timing !== 'start' || Date.now() >= score.start) {
            live.inputs[i] = null;
            live.missedStart ??= [false, false];
            live.missedStart[i] = true;
          }
        }
      }
    });
  }

  // These packets were verified and persisted at admission. Relay against the last
  // confirmed board immediately. PER enforces the sequence and signed deadline.
  private async relayInputs(d: Deal, score: Score, now: number) {
    const forfeit = d.inputs.findIndex(input => input?.move === 'forfeit');
    await Promise.all(d.inputs.map(async (action, i) => {
      if (!action || (forfeit >= 0 && i !== forfeit)) return;
      if (action.move !== 'forfeit') {
        // Ignore any legacy live packet left in storage across a Worker upgrade.
        const player = score.players[i]!;
        if (action.timing !== 'start' || openingPhase(score.start, now) !== 'side' ||
            action.sequence || action.tick || player.sequence || player.entries || player.pending ||
            player.side || score.prices.length || d.marks.length) return;
      }
      const key = d.pair[i]!.key;
      const tx = actionTx(d.id, key, action.blockhash, action.tick, action.sequence,
        action.move, action.order, action.timing);
      tx.addSignature(new PublicKey(key), Buffer.from(base64.decode(action.signature)));
      try {
        await this.chain.send(true, this.chain.sign(tx));
      } catch {
        // Reconcile the identical signed packet against the board below.
        this.recent = null;
      }
    }));
  }

  private async progress(d: Deal, now: number) {
    const board = accounts(d.id).board;
    if (d.returned) {
      this.deals.update(d.id, d.revision, live => {
        if (now >= live.until) live.phase = 'settling';
        live.retry = live.until;
      });
      return;
    }
    // Check base ownership even when the PER is unavailable or its access token expired.
    const recovery = Math.min(d.funded + safetyWindow, Math.max(d.funded + 65_000, (d.score?.start ?? 0) + 40_000));
    if (d.phase === 'result' || now > recovery) {
      const { value: [base] } = await this.chain.read(false, [board]);
      if (!base) return this.payouts.recover(d);
      if (d.actionAt && now < d.actionAt + callbackGrace) return;
      if (base?.owner === profile.program) {
        const score = readBoard(d.id, base, d.quote!, d.funded);
        if (score.outcome) {
          this.setScore(d, score, true, null);
          return;
        }
      }
      if (now >= d.funded + safetyWindow && base?.owner === profile.protocol.delegation) {
        const returned: Score = {
          start: 0, ended: now - RESULT_WINDOW_MS, outcome: 4, reason: 3,
          prices: [], slot: 0, players: [unscored(),unscored()],
        };
        this.setScore(d, returned, true, null);
        return;
      }
    }
    if (d.phase === 'playing' && d.score?.start && !d.score.outcome && d.inputs.some(Boolean)) {
      await this.relayInputs(d, d.score, now);
    }
    // A confirmed opening order is already on PER. Send the first live mark
    // before the next read, then use that read to confirm both fills together.
    let firstSent = -1;
    if (d.phase === 'playing' && d.score && !d.score.prices.length && !d.score.outcome &&
        d.score.players.some(p => p.atStart) && !d.inputs.some(Boolean) && d.blockhash &&
        now >= d.score.start && now <= d.score.start + 9_000) {
      const first = d.marks.findIndex(mark => !!mark && mark.slot > d.score!.slot);
      const opening = d.marks[first];
      if (opening && now >= d.score.start + first * 1_000) {
        try {
          await this.chain.send(true, this.chain.tx(tickIx(d.id, first, opening), d.blockhash));
          firstSent = first;
        } catch {
          // A stale hash or an ambiguous send must be reconciled from the board.
          this.recent = null;
        }
      }
    }
    const [snapshot, hash] = await Promise.all([this.chain.read(true, [board]), this.hash()]);
    const er = snapshot.value[0];
    if (!er || er.owner !== profile.program) return;
    const score = readBoard(d.id, er, d.quote!, d.funded);
    if (!score.start && !score.outcome) {
      await this.chain.send(true, this.chain.tx(controlIx(d.id,'open_round'), hash));
      return;
    }
    this.setScore(d, score, false, hash);
    const state = this.deals.read(d.id);
    if (!state) return;
    const next = score.prices.length;
    const due = score.start + next * 1_000;
    if (score.outcome) {
      if (Date.now() < state.until) return;
      // Persist intent first. If delivery was ambiguous, check base ownership on
      // subsequent wakes before trying the no-action recovery instruction.
      const ix = state.actionAt ? controlIx(d.id, 'commit_round') : commitPayoutIx(d.id, state.quote!);
      if (!state.actionAt) this.deals.update(d.id, d.revision, live => { live.actionAt = Date.now(); });
      await this.chain.send(true, this.chain.tx(ix, hash));
      return;
    }
    if (now > due + 10_000) {
      await this.chain.send(true, this.chain.tx(expireRoundIx(d.id), hash));
      return;
    }
    if (state.inputs.some(input => input?.move === 'forfeit')) return;
    const tick = state.marks.findIndex((mark, i) => i >= next && !!mark && mark.slot > score.slot);
    const mark = state.marks[tick];
    if (tick >= 0 && tick === firstSent) {
      this.deals.update(d.id, d.revision, live => { live.retry = Math.min(live.retry, Date.now() + 45); });
      return;
    }
    if (mark && Date.now() >= score.start + tick * 1_000) {
      await this.chain.send(true, this.chain.tx(tickIx(d.id, tick, mark), hash));
      this.deals.update(d.id, d.revision, live => {
        if (live.phase === 'playing') live.retry = Math.min(live.retry, Date.now() + 45);
      });
    }
  }
}
