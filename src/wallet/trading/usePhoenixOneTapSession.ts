import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DISCRIMINANTS } from '@ellipsis-labs/rise';
import { Buffer } from 'buffer';
import { ComputeBudgetProgram, PublicKey } from '@solana/web3.js';
import { randomUUID } from 'expo-crypto';
import { AppState } from 'react-native';

import { readAppConfig } from '@/config/appConfig';
import type { MobileWalletSession } from '@/integrations/mwa/MobileWalletSessionProvider';
import {
  applyPhoenixDelegation, reviewPhoenixDelegation, type PhoenixDelegationReview,
} from '@/integrations/perps/phoenix/phoenixDelegation';
import { readPhoenixCrossTrader } from '@/integrations/perps/phoenix/phoenixPositionAuthority';
import { readPendingTradeAction } from '@/integrations/perps/tradeActionStorage';
import type { LegacyTransactionAuthority } from '@/integrations/solana/signedLegacyTransaction';
import { readPhoenixPositionKey, signWithPhoenixPositionKey } from '@/storage/phoenix-position-key';
import type { TradingSession } from './TradingSessionContext';

export type PhoenixOneTapSession = {
  readonly delegate: string | null;
  readonly canRevoke: boolean;
  readonly managing: boolean;
  readonly manage: (
    enable: boolean, approve: (review: PhoenixDelegationReview) => Promise<boolean>, signal: AbortSignal,
  ) => Promise<boolean>;
  readonly orderSigner: (delegate: string) => Promise<LegacyTransactionAuthority>;
};

type Access = {
  readonly wallet: MobileWalletSession;
  readonly localKey: string | null;
  readonly active: boolean;
  readonly granted: boolean;
};

const AUTHORITY_READ_RETRY_MS = [1_000, 2_500] as const;

export function usePhoenixOneTapSession(wallet: MobileWalletSession | null, trading: TradingSession | null) {
  const config = readAppConfig();
  const apiOrigin = config.ok ? config.value.perps.phoenixApiOrigin : null;
  const rpcUrl = config.ok ? config.value.api.rpcUrl : null;
  const program = config.ok ? config.value.perps.phoenixProgramId : null;
  const currentWallet = useRef(wallet);
  const inFlight = useRef<MobileWalletSession | null>(null);
  const [access, setAccess] = useState<Access | null>(null);
  const [managingWallet, setManagingWallet] = useState<MobileWalletSession | null>(null);

  useLayoutEffect(() => {
    currentWallet.current = wallet;
    return () => { currentWallet.current = null; };
  }, [wallet]);

  const refresh = useCallback(async (signal: AbortSignal) => {
    if (wallet === null || apiOrigin === null || rpcUrl === null || program === null) return 'done';
    let localKey: string | null = null;
    let changing = false;
    try {
      localKey = await readPhoenixPositionKey(wallet.address, program);
      const pending = localKey === null || signal.aborted ? null : await readPendingTradeAction(wallet.address, 'phoenix');
      changing = pending?.phoenixDelegation !== undefined;
      const trader = localKey === null || signal.aborted ? null :
        await readPhoenixCrossTrader({ account: wallet.address, apiOrigin, rpcUrl, signer: wallet.signer, signal });
      if (!signal.aborted && currentWallet.current === wallet) {
        const granted = trader !== null && trader.positionAuthority === localKey;
        setAccess({ wallet, localKey, granted, active: !changing && granted && trader.disablePositionAuthoritySwap });
      }
      return changing ? 'pending' : 'done';
    } catch {
      if (!signal.aborted && currentWallet.current === wallet) {
        setAccess((previous) => ({
          wallet, localKey, active: false,
          granted: localKey !== null && previous?.wallet === wallet && previous.localKey === localKey && previous.granted,
        }));
      }
      return changing ? 'pending' : 'retry';
    }
  }, [apiOrigin, program, rpcUrl, wallet]);

  useEffect(() => {
    if (wallet === null || managingWallet === wallet) return;
    let abort: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      abort?.abort();
      abort = undefined;
      clearTimeout(timer);
    };
    const start = () => {
      stop();
      const signal = (abort = new AbortController()).signal;
      let retries = 0;
      const check = async () => {
        if (signal.aborted) return;
        const outcome = await refresh(signal);
        if (signal.aborted) return;
        const delay = outcome === 'pending' ? 2_000 : outcome === 'retry' ? AUTHORITY_READ_RETRY_MS[retries++] : undefined;
        if (delay !== undefined) timer = setTimeout(() => void check(), delay);
      };
      void check();
    };
    if (AppState.currentState === null || AppState.currentState === 'active') start();
    const listener = AppState.addEventListener('change', (state) => { if (state === 'active') start(); else stop(); });
    return () => { stop(); listener.remove(); };
  }, [managingWallet, refresh, wallet]);

  const manage = useCallback<PhoenixOneTapSession['manage']>(async (enable, approve, signal) => {
    if (wallet === null || trading === null || apiOrigin === null || rpcUrl === null || program === null ||
        currentWallet.current !== wallet || inFlight.current !== null || signal.aborted) return false;
    inFlight.current = wallet;
    setManagingWallet(wallet);
    try {
      const account = wallet.address;
      const delegate = await readPhoenixPositionKey(account, program, enable);
      if (delegate === null || signal.aborted || currentWallet.current !== wallet) return false;
      const input = { account, apiOrigin, delegate, rpcUrl, signal, signer: wallet.signer, traceId: randomUUID() };
      const review = await reviewPhoenixDelegation({ ...input, enable });
      if (!await approve(review) || signal.aborted || currentWallet.current !== wallet) return false;
      await applyPhoenixDelegation({
        ...input, review, walletSigner: trading.phoenixSigner,
        localSigner: {
          publicKey: new PublicKey(delegate).toBytes(),
          sign: async (message) => {
            if (signal.aborted || currentWallet.current !== wallet) throw new Error('Active wallet changed.');
            return signWithPhoenixPositionKey(account, program, delegate, message);
          },
        },
      });
      if (currentWallet.current === wallet) setAccess({ wallet, localKey: delegate, active: enable, granted: enable });
      return true;
    } finally {
      if (inFlight.current === wallet) {
        inFlight.current = null;
        if (currentWallet.current === wallet) setManagingWallet(null);
      }
    }
  }, [apiOrigin, program, rpcUrl, trading, wallet]);

  const orderSigner = useCallback<PhoenixOneTapSession['orderSigner']>(async (delegate) => {
    if (wallet === null || program === null) throw new Error('Trading key unavailable.');
    const payer = new PublicKey(delegate);
    return {
      publicKey: payer.toBytes(),
      signTransaction: async (transaction) => {
        const orders = transaction.instructions.filter((ix) => !ix.programId.equals(ComputeBudgetProgram.programId));
        if (currentWallet.current !== wallet || inFlight.current !== null || !transaction.feePayer?.equals(payer) ||
            transaction.signatures.length !== 1 || !transaction.signatures[0]?.publicKey.equals(payer) ||
            orders.length !== 1 || orders[0]?.programId.toBase58() !== program ||
            ![DISCRIMINANTS.PLACE_MARKET_ORDER, DISCRIMINANTS.PLACE_LIMIT_ORDER].some(
              (id) => id !== undefined && orders[0]?.data.subarray(0, id.length).equals(Buffer.from(id)),
            )) {
          throw new Error('One-tap access changed.');
        }
        const signature = await signWithPhoenixPositionKey(wallet.address, program, delegate, transaction.serializeMessage());
        if (currentWallet.current !== wallet || inFlight.current !== null) throw new Error('One-tap access changed.');
        transaction.addSignature(payer, Buffer.from(signature));
        return transaction;
      },
    };
  }, [program, wallet]);

  const current = access?.wallet === wallet ? access : null;
  const delegate = current?.active && managingWallet !== wallet ? current.localKey : null;
  const canRevoke = current?.granted === true;
  const managing = wallet !== null && managingWallet === wallet;
  return useMemo<PhoenixOneTapSession | null>(() => wallet === null || program === null
    ? null : { delegate, canRevoke, manage, managing, orderSigner },
  [canRevoke, delegate, manage, managing, orderSigner, program, wallet]);
}
