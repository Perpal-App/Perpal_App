import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { GatewayError } from '@/integrations/api/gatewayClient';
import { approveMove, arenaIdentity } from '@/integrations/perps-arena/playKey';
import { approveStake } from '@/integrations/perps-arena/stake';
import type { TradingSession } from '@/wallet/trading/TradingSessionContext';
import { arenaMessage, arenaToast, requestArena } from '@/integrations/perps-arena/client';
import type { ArenaLobby, ArenaRequest } from '@/integrations/perps-arena/protocol';
import { useAppActive } from '@/navigation/useAppActive';
import { usePushLanded } from '@/navigation/usePushLanded';
import { captureInAppNotificationScope } from '@/storage/inAppNotifications';
import { notifyArena, notifyArenaEnded } from './arenaActivity';

export type ArenaAction = Exclude<ArenaRequest, { action: 'status' } | { action: 'renew' | 'leave' }>
  | { action: 'leave'; id: string };

type Flight = { controller: AbortController; userAction: boolean };
/**
 * `error` is the full reason, for the room card's inline line; `notice` the same reason as one toast line, which
 * the screen shows as a toast. Neither is drawn in the lobby, seat, or match views.
 */
type View = { lobby: ArenaLobby | null; error: string | null; notice: string | null; busy: boolean; offline: boolean };
const initial: View = { lobby: null, error: null, notice: null, busy: false, offline: false };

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
    if (userAction) setView((prev) => ({ ...prev, busy: true, error: null, notice: null }));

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
        return { lobby, busy: false, offline: false, error: keep ? prev.error : null, notice: keep ? prev.notice : null };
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
          setView({ lobby, error: arenaMessage(cause), notice: arenaToast(cause), busy: false, offline: false });
          delay = interval(lobby);
          return false;
        } catch {
          if (signal.aborted) return false;
        }
      }
      if (cause instanceof GatewayError && cause.status === 400 && latest.current) {
        setView({ lobby: latest.current, busy: false, offline: false, error: arenaMessage(cause), notice: arenaToast(cause) });
        delay = interval(latest.current);
        return false;
      }
      const recover = !!latest.current?.seat?.funding || latest.current?.seat?.phase === 'game';
      if (recover) {
        retries.current = Math.min(4, retries.current + 1);
        delay = Math.min(5_000, 350 * 2 ** retries.current) + Math.random() * 200;
      }
      setView({
        lobby: recover ? latest.current : null, busy: false, offline: true, error: arenaMessage(cause), notice: arenaToast(cause),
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
            void run(renew ? { action: 'renew', id: seat.id } : { action: 'status' });
          }, delay);
        }
      }
    }
  }, [clear, enabled, mainWalletAddress, signer]);

  useEffect(() => {
    latest.current = null;
    retries.current = 0;
    setView(initial);
    if (enabled) void run({ action: 'status' });
    return clear;
  }, [enabled, run, clear]);

  return {
    ...view,
    send: (action: ArenaAction) => run(action, true),
    refresh: () => run({ action: 'status' }, true),
  };
}
