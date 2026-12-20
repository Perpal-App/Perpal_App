import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { GatewayError } from '@/integrations/api/gatewayClient';
import { approveMove, arenaIdentity, prepareRound } from '@/integrations/perps-arena/playKey';
import type { Move } from '@/integrations/perps-arena/game';
import { approveStake } from '@/integrations/perps-arena/stake';
import type { TradingSession } from '@/wallet/trading/TradingSessionContext';
import { arenaToast, requestArena } from '@/integrations/perps-arena/client';
import type { Funding } from '@/integrations/perps-arena/funds';
import type { ArenaLobby, ArenaRequest } from '@/integrations/perps-arena/protocol';
import { useAppActive } from '@/navigation/useAppActive';
import { usePushLanded } from '@/navigation/usePushLanded';
import { captureInAppNotificationScope } from '@/storage/inAppNotifications';
import { notifyArena, notifyArenaEnded } from './arenaActivity';
import { MoveTiming } from './moveTiming';
import { roundPollDelay, sampleClock, type ClockSample } from '../roundClock';
import { settlementReturn } from '../settlementReturn';

export type ArenaAction = Exclude<ArenaRequest, { action: 'status' } | { action: 'renew' | 'leave' }>
  | { action: 'leave'; id: string };

type Flight = { controller: AbortController; userAction: boolean };
/**
 * `notice` is the latest reason as one toast line; the screen shows it as a toast, never as a line on screen.
 */
type View = {
  lobby: ArenaLobby | null; notice: string | null; busy: boolean; offline: boolean;
  sample?: ClockSample; submitting?: Move | undefined;
};
const initial: View = { lobby: null, notice: null, busy: false, offline: false };

function interval(lobby: ArenaLobby) {
  const seat = lobby.seat;
  if (seat?.phase === 'game') {
    if (seat.funding) {
      if (seat.funding.phase === 'paid' && !seat.funding.reviewed) return 5_000;
      return seat.funding.phase === 'playing'
        ? roundPollDelay(seat.game.startsAt, lobby.now, 0, !seat.game.prices.length) : 800;
    }
    return seat.game.result && seat.game.result.until <= lobby.now && seat.record !== 'pending' ? 10_000 : 600;
  }
  if (seat?.phase === 'paired') return seat.funding?.phase === 'failed' ? 250 : 900;
  return seat ? 2_500 : 12_000;
}

/**
 * A legacy expired quote needs an immediate retry. Other stalled phases use
 * backoff. A retry can never authorize the wallet or substitute for a stake tap.
 */
const STALLED: ReadonlySet<Funding['phase']> = new Set(['broadcast', 'delegating', 'result', 'settling', 'refresh', 'failed']);
const NUDGE_FIRST_MS = 15_000;
const NUDGE_MAX_MS = 120_000;
type Nudge = { readonly key: string; at: number; count: number };

/** Whether to nudge this seat now: once it has sat in one stalled phase for a while, then backing off. */
function nudgeDue(nudge: { current: Nudge | null }, seat: NonNullable<ArenaLobby['seat']>): boolean {
  const phase = seat.funding?.phase;
  if (phase === undefined || !STALLED.has(phase)) {
    nudge.current = null;
    return false;
  }
  const key = `${seat.id}:${phase}`;
  const now = Date.now();
  if (nudge.current?.key !== key) {
    nudge.current = { key, at: phase === 'failed' ? now : now + NUDGE_FIRST_MS, count: 0 };
  }
  if (now < nudge.current.at) return false;
  nudge.current.count += 1;
  nudge.current.at = now + Math.min(NUDGE_MAX_MS, NUDGE_FIRST_MS * 2 ** nudge.current.count);
  return true;
}

export function useArenaLobby(session: TradingSession) {
  const { signer, mainWalletAddress } = session;
  const currentSession = useRef(session);
  useEffect(() => { currentSession.current = session; }, [session]);
  const focused = useIsFocused();
  const active = useAppActive();
  const landed = usePushLanded();
  const [approving, setApproving] = useState(false);
  const enabled = focused && (active || approving) && landed && signer !== null && !!mainWalletAddress;
  const [view, setView] = useState<View>(initial);
  const [exitId, setExitId] = useState<string | null>(null);
  const lastDismiss = useRef<{ id: string; at: number } | null>(null);
  const flight = useRef<Flight | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef<ArenaLobby | null>(null);
  const identity = useRef<Awaited<ReturnType<typeof arenaIdentity>> | null>(null);
  const [timing] = useState(() => new MoveTiming());
  const seat = view.lobby?.seat;
  const round = seat?.funding && (seat.phase === 'paired' || seat.phase === 'game') ? seat.id : null;
  useEffect(() => {
    if (enabled && round) prepareRound(round);
  }, [enabled, round]);
  const retries = useRef(0);
  const nudge = useRef<Nudge | null>(null);
  const presence = useRef<{ id: string; next: number } | null>(null);

  const clear = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    flight.current?.controller.abort();
    flight.current = null;
  }, []);

  const run = useCallback(async function run(request: ArenaRequest, userAction = false): Promise<boolean> {
    if (!enabled || !signer || !mainWalletAddress || flight.current?.userAction) return false;
    if (request.action === 'move' && latest.current?.network === 'devnet') timing.begin(request);
    clear();
    const controller = new AbortController();
    const { signal } = controller;
    const scope = captureInAppNotificationScope();
    flight.current = { controller, userAction };
    if (userAction) setView(prev => ({
      ...prev, busy: true, notice: null, submitting: request.action === 'move' ? request.move : undefined,
    }));

    let delay = 0;
    try {
      const person = identity.current?.wallet === mainWalletAddress
        ? identity.current : await arenaIdentity(mainWalletAddress);
      if (signal.aborted) return false;
      identity.current = person;
      const seat = latest.current?.seat;
      if (request.action === 'ready' && seat?.funding) setApproving(true);
      const intent = request.action === 'ready' && seat?.funding
        ? await approveStake(currentSession.current, person, latest.current, request.id, request.revision, signal)
        : request;
      const proof = seat?.phase === 'game' && !seat.funding && latest.current?.network === 'mainnet'
        ? undefined : await approveMove(person, seat, intent, signal);
      if (signal.aborted) return false;
      const sent = performance.now();
      if (request.action === 'move') timing.dispatch(sent);
      const lobby = await requestArena(signer, intent, signal, latest.current?.network, person, proof);
      const sample = sampleClock(lobby.now, sent, performance.now(), lobby.openingWaitMs);
      if (signal.aborted) return false;
      timing.observe(lobby, sample.received);
      const previous = latest.current?.seat;
      const ended = previous && !lobby.seat && !['leave','finish','dismiss'].includes(request.action);
      retries.current = 0;
      latest.current = lobby;
      notifyArena(lobby, scope, previous);
      // A seat that ends without this player leaving is an event, not a state: it goes to the bell and a toast.
      if (ended && !(previous.phase === 'game' && previous.game.result)) notifyArenaEnded(scope);
      setView((prev) => {
        const keep = !ended && !userAction && !prev.offline && previous?.phase === lobby.seat?.phase &&
          previous?.id === lobby.seat?.id;
        return { lobby, sample, busy: false, offline: false, notice: keep ? prev.notice : null };
      });
      const next = lobby.seat;
      delay = next?.phase === 'game' && next.funding?.phase === 'playing'
        ? roundPollDelay(next.game.startsAt, sample.now, sample.received - sent, !next.game.prices.length)
        : interval(lobby);
      return true;
    } catch (cause) {
      if (signal.aborted) return false;
      if (request.action === 'move') timing.finish('error');
      const conflict = cause instanceof GatewayError &&
        (cause.status === 409 || cause.code === 'arena_quote_expired' || cause.code === 'arena_balances');
      // A changed offer or an expired seat must be reconciled before another action.
      if (conflict) {
        try {
          const sent = performance.now();
          const lobby = await requestArena(signer, { action: 'status' }, signal, undefined,
            identity.current ?? await arenaIdentity(mainWalletAddress));
          if (signal.aborted) return false;
          const previous = latest.current?.seat;
          const next = lobby.seat;
          const refreshed = request.action === 'ready' && previous?.phase === 'paired' &&
            next?.phase === 'paired' && next.id === request.id && next.stake === previous.stake &&
            next.funding?.renewed && next.revision !== request.revision;
          latest.current = lobby;
          notifyArena(lobby, scope, previous);
          // An old signature can never move to the replacement quote. Its button is the next action.
          const released = request.action === 'dismiss' && next?.id !== request.id;
          setView({ lobby, sample: sampleClock(lobby.now, sent, performance.now(), lobby.openingWaitMs),
            notice: refreshed || released ? null : arenaToast(cause), busy: false, offline: false });
          delay = interval(lobby);
          return false;
        } catch {
          if (signal.aborted) return false;
        }
      }
      if (cause instanceof GatewayError && cause.status === 400 && latest.current) {
        setView(prev => ({ ...prev, submitting: undefined, busy: false, offline: false, notice: arenaToast(cause) }));
        delay = interval(latest.current);
        return false;
      }
      // Unreachable: keep the last snapshot on screen and try again by itself, with bounded exponential backoff and
      // jitter. A seat with money or a live round in it retries fast; the lobby backs off to half a minute. A
      // background poll toasts only once it has failed twice, so one dropped request never flashes a message;
      // something the player pressed says so at once.
      const live = !!latest.current?.seat?.funding || latest.current?.seat?.phase === 'game';
      retries.current = Math.min(6, retries.current + 1);
      delay = Math.min(live ? 5_000 : 30_000, (live ? 350 : 1_000) * 2 ** retries.current) + Math.random() * 250;
      if (cause instanceof GatewayError && cause.status === 429) {
        delay = Math.max(delay, cause.retryAfterMs ?? 2_000);
      }
      setView(prev => ({
        ...prev, submitting: undefined, busy: false, offline: true,
        notice: userAction || retries.current >= 2 ? arenaToast(cause) : null,
      }));
      return false;
    } finally {
      if (request.action === 'ready') setApproving(false);
      if (!signal.aborted) {
        flight.current = null;
        if (delay) {
          timer.current = setTimeout(() => {
            const snapshot = latest.current;
            const seat = snapshot?.seat;
            const retry = seat && nudgeDue(nudge, seat);
            if (retry) return void run({ action: 'retry', id: seat.id });
            if (snapshot && seat?.phase === 'searching' && seat.expiresAt - snapshot.now < 13_000) {
              return void run({ action: 'renew', id: seat.id });
            }
            // Keep the two-minute reservation alive independently of the 55-second quote.
            // Use the next scheduled lobby poll, never a parallel timer or wallet prompt.
            if (snapshot && seat?.phase === 'paired' && seat.funding &&
                (presence.current?.id !== seat.id || snapshot.now >= presence.current.next)) {
              presence.current = { id: seat.id, next: snapshot.now + 15_000 };
              return void run({ action: 'renew', id: seat.id });
            }
            void run({ action: 'status' });
          }, delay);
        }
      }
    }
  }, [clear, enabled, mainWalletAddress, signer, timing]);

  useEffect(() => {
    // Re-enter the same game after a phone interruption. Hold its last snapshot
    // read-only until the first fresh response, including during settlement.
    // The screen is keyed by wallet so an identity change always starts clean.
    const held = latest.current;
    if (held?.seat?.phase === 'game' && mainWalletAddress) {
      // Preserve the result deadline while reconnecting. Losing the clock here
      // would freeze an offline player in the rematch vote after its window ends.
      setView(prev => ({
        lobby: held, notice: null, busy: false, offline: true,
        ...(prev.lobby === held && prev.sample ? { sample: prev.sample } : {}),
      }));
    } else {
      latest.current = null;
      setView(initial);
    }
    retries.current = 0;
    nudge.current = null;
    presence.current = null;
    if (enabled) void run({ action: 'status' });
    return () => {
      clear();
      identity.current = null;
      timing.finish('cancelled');
    };
  }, [enabled, run, clear, mainWalletAddress, timing]);

  // Keep the real seat in the polling loop for recovery and the final notification.
  // If a dismiss response is lost, reconcile with a fresh snapshot before retrying.
  const returning = settlementReturn(seat, exitId);
  useEffect(() => {
    if (!view.lobby || !exitId) return;
    if (!returning) {
      setExitId(null);
      return;
    }
    if (returning !== 'dismiss' || !enabled || view.offline || view.busy || latest.current !== view.lobby) return;
    // A conflict also gives us a new snapshot. Wait for a regular poll instead of
    // repeatedly dismissing an unchanged result inside a conflict/reconcile loop.
    const last = lastDismiss.current;
    if (last?.id === exitId && view.lobby.now < last.at + 2_000) return;
    lastDismiss.current = { id: exitId, at: view.lobby.now };
    void run({ action: 'dismiss', id: exitId }, true);
  }, [enabled, exitId, returning, run, view.busy, view.lobby, view.offline]);

  return {
    ...view,
    returning,
    viewResult: () => setExitId(null),
    send: (action: ArenaAction) => {
      if (action.action === 'dismiss') {
        if (!settlementReturn(latest.current?.seat, action.id)) return Promise.resolve(false);
        setExitId(action.id);
        return Promise.resolve(true);
      }
      if (returning) return Promise.resolve(false);
      return run(action, true);
    },
  };
}
