import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { GatewayError } from '@/integrations/api/gatewayClient';
import { approveMove, arenaIdentity } from '@/integrations/perps-arena/playKey';
import { approveStake } from '@/integrations/perps-arena/stake';
import type { TradingSession } from '@/wallet/trading/TradingSessionContext';
import { arenaToast, requestArena } from '@/integrations/perps-arena/client';
import type { Funding } from '@/integrations/perps-arena/funds';
import type { ArenaLobby, ArenaRequest } from '@/integrations/perps-arena/protocol';
import { useAppActive } from '@/navigation/useAppActive';
import { usePushLanded } from '@/navigation/usePushLanded';
import { captureInAppNotificationScope } from '@/storage/inAppNotifications';
import { notifyArena, notifyArenaEnded } from './arenaActivity';

export type ArenaAction = Exclude<ArenaRequest, { action: 'status' } | { action: 'renew' | 'leave' }>
  | { action: 'leave'; id: string };

type Flight = { controller: AbortController; userAction: boolean };
/**
 * `notice` is the latest reason as one toast line; the screen shows it as a toast, never as a line on screen.
 */
type View = { lobby: ArenaLobby | null; notice: string | null; busy: boolean; offline: boolean };
const initial: View = { lobby: null, notice: null, busy: false, offline: false };

function interval(lobby: ArenaLobby) {
  const seat = lobby.seat;
  if (seat?.phase === 'game') {
    if (seat.funding) {
      if (seat.funding.phase === 'paid' && !seat.funding.reviewed) return 5_000;
      return seat.funding.phase === 'playing' ? 500 : 800;
    }
    return seat.game.result && seat.game.result.until <= lobby.now && seat.record !== 'pending' ? 10_000 : 600;
  }
  if (seat?.phase === 'paired') return 900;
  return seat ? 2_500 : 12_000;
}

/**
 * Funding phases the server drives by itself but can stall in (a confirmation, the round's opening, the payout,
 * a failed quote). The app nudges them with the server's `retry`, which only resets the server's own backoff
 * or, after a failure, prepares a fresh quote that both players must still approve and sign. Nothing is
 * signed or sent on the player's behalf. This replaces the old Check status and Request fresh quote buttons.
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
  if (nudge.current?.key !== key) nudge.current = { key, at: now + NUDGE_FIRST_MS, count: 0 };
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
  const flight = useRef<Flight | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef<ArenaLobby | null>(null);
  const retries = useRef(0);
  const nudge = useRef<Nudge | null>(null);

  const clear = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    flight.current?.controller.abort();
    flight.current = null;
  }, []);

  const run = useCallback(async function run(request: ArenaRequest, userAction = false): Promise<boolean> {
    if (!enabled || !signer || !mainWalletAddress || flight.current?.userAction) return false;
    clear();
    const controller = new AbortController();
    const { signal } = controller;
    const scope = captureInAppNotificationScope();
    flight.current = { controller, userAction };
    if (userAction) setView((prev) => ({ ...prev, busy: true, notice: null }));

    let delay = 0;
    try {
      const person = await arenaIdentity(mainWalletAddress);
      if (signal.aborted) return false;
      const seat = latest.current?.seat;
      if (request.action === 'ready' && seat?.funding) setApproving(true);
      const intent = request.action === 'ready' && seat?.funding
        ? await approveStake(currentSession.current, person, latest.current, request.id, request.revision, signal)
        : request;
      const proof = await approveMove(person, seat, intent, signal);
      if (signal.aborted) return false;
      const lobby = await requestArena(signer, intent, signal, latest.current?.network, person, proof);
      if (signal.aborted) return false;
      const previous = latest.current?.seat;
      const ended = previous && !lobby.seat && !['leave','finish','dismiss'].includes(request.action);
      retries.current = 0;
      latest.current = lobby;
      notifyArena(lobby, scope);
      // A seat that ends without this player leaving is an event, not a state: it goes to the bell and a toast.
      if (ended) notifyArenaEnded(scope);
      setView((prev) => {
        const keep = !ended && !userAction && !prev.offline && previous?.phase === lobby.seat?.phase &&
          previous?.id === lobby.seat?.id;
        return { lobby, busy: false, offline: false, notice: keep ? prev.notice : null };
      });
      delay = interval(lobby);
      return true;
    } catch (cause) {
      if (signal.aborted) return false;
      const conflict = cause instanceof GatewayError && cause.status === 409;
      // A changed offer or an expired seat must be reconciled before another action.
      if (conflict) {
        try {
          const lobby = await requestArena(signer, { action: 'status' }, signal, undefined,
            await arenaIdentity(mainWalletAddress));
          if (signal.aborted) return false;
          latest.current = lobby;
          notifyArena(lobby, scope);
          setView({ lobby, notice: arenaToast(cause), busy: false, offline: false });
          delay = interval(lobby);
          return false;
        } catch {
          if (signal.aborted) return false;
        }
      }
      if (cause instanceof GatewayError && cause.status === 400 && latest.current) {
        setView({ lobby: latest.current, busy: false, offline: false, notice: arenaToast(cause) });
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
      setView({
        lobby: latest.current, busy: false, offline: true,
        notice: userAction || retries.current >= 2 ? arenaToast(cause) : null,
      });
      return false;
    } finally {
      if (request.action === 'ready') setApproving(false);
      if (!signal.aborted) {
        flight.current = null;
        if (delay) {
          timer.current = setTimeout(() => {
            const snapshot = latest.current;
            const seat = snapshot?.seat;
            const renew = snapshot && seat?.phase === 'searching' && seat.expiresAt - snapshot.now < 13_000;
            const retry = seat && nudgeDue(nudge, seat);
            void run(renew ? { action: 'renew', id: seat.id } : retry ? { action: 'retry', id: seat.id } : { action: 'status' });
          }, delay);
        }
      }
    }
  }, [clear, enabled, mainWalletAddress, signer]);

  useEffect(() => {
    latest.current = null;
    retries.current = 0;
    nudge.current = null;
    setView(initial);
    if (enabled) void run({ action: 'status' });
    return clear;
  }, [enabled, run, clear]);

  return {
    ...view,
    send: (action: ArenaAction) => run(action, true),
  };
}
