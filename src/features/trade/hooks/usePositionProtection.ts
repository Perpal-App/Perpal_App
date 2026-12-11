import { useEffect, useRef, useSyncExternalStore } from 'react';

import { readAppConfig } from '@/config/appConfig';
import { readPhoenixPositionProtection } from '@/integrations/perps/phoenix/phoenixPositionProtection';
import type { PhoenixPosition } from '@/integrations/perps/phoenix/phoenixPortfolio';
import type { PhoenixProtectionPrices } from '@/integrations/perps/phoenix/phoenixProtectionInstructions';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

/**
 * Each open position's take profit and stop loss as last read or saved, shared by every card that shows
 * the position, so a save shows at once everywhere and a card does not read the venue again on every
 * mount. Memory only; keyed to the account and the position's exact sequence, so a changed position is
 * read afresh.
 */
const known = new Map<string, PhoenixProtectionPrices | null>();
const reading = new Set<string>();
const listeners = new Set<() => void>();
/** A read that has not answered by then counts as unreadable, so the row never waits forever. */
const READ_TIMEOUT_MS = 15_000;

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function protectionKey(account: string, position: PhoenixPosition): string {
  return `${account}:${position.symbol}:${position.subaccountIndex}:${position.positionSequenceNumber}`;
}

/** Records what a save just set, so every card shows it before the venue is read again. */
export function rememberPositionProtection(account: string, position: PhoenixPosition, prices: PhoenixProtectionPrices): void {
  known.set(protectionKey(account, position), prices);
  emit();
}

/**
 * The position's take profit and stop loss: `undefined` while they are first read, `null` when they could
 * not be read, otherwise the prices (each empty when that trigger is off). Read once per position.
 */
export function usePositionProtection(position: PhoenixPosition, enabled = true): PhoenixProtectionPrices | null | undefined {
  const config = readAppConfig();
  const { mainWalletAddress: account, signer } = useTradingSession();
  const key = account === null ? null : protectionKey(account, position);
  const value = useSyncExternalStore(subscribe, () => (key === null ? undefined : known.get(key)), () => undefined);
  const apiOrigin = config.ok ? config.value.perps.phoenixApiOrigin : '';
  const rpcUrl = config.ok ? config.value.api.rpcUrl : '';
  // The latest position, read when the read starts. Not a dependency: the portfolio hands every card a new
  // position object on each refresh, and keying the effect to it restarted (and aborted) the read before it
  // could answer, so the row stayed loading.
  const latest = useRef(position);
  latest.current = position;
  useEffect(() => {
    if (!enabled || key === null || account === null || signer === null || !apiOrigin || !rpcUrl) return;
    if (known.has(key) || reading.has(key)) return;
    reading.add(key);
    // The read belongs to the shared store, not to this card: it is not cancelled when the card re-renders
    // or unmounts, only when it runs past the timeout, and whatever it answers is kept for every card.
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { abort.abort(); reject(new Error('TP/SL read timed out.')); }, READ_TIMEOUT_MS);
    });
    void Promise.race([
      readPhoenixPositionProtection({ account, apiOrigin, rpcUrl, signer, position: latest.current, signal: abort.signal }),
      timeout,
    ])
      .then(({ state }) => {
        if (!known.has(key)) known.set(key, state.prices);
      }, () => {
        if (!known.has(key)) known.set(key, null);
      })
      .finally(() => {
        clearTimeout(timer);
        reading.delete(key);
        emit();
      });
  }, [account, apiOrigin, enabled, key, rpcUrl, signer]);
  return value;
}
