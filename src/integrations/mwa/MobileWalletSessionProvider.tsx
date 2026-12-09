import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import {
  clearMobileWalletGrant,
  readMobileWalletGrant,
  saveMobileWalletGrant,
} from '@/storage/mobile-wallet-session';
import { createDeviceGatewaySession } from '@/storage/gateway-device-session';

import { connectMobileWallet, mobileWalletSupported, signMobileWalletTransaction } from './mobileWallet';
import { MobileWalletReconnectError, type MobileWalletGrant } from './mobileWalletGrant';

export type MobileWalletSession = {
  readonly address: string;
  readonly signer: GatewayRequestSigner;
  signTransaction(transaction: Uint8Array): Promise<Uint8Array>;
};

type WalletConnection = {
  readonly ready: boolean;
  readonly session: MobileWalletSession | null;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
};

const MobileWalletContext = createContext<WalletConnection | null>(null);

type ActiveWallet = {
  grant: MobileWalletGrant;
  readonly gateway: Awaited<ReturnType<typeof createDeviceGatewaySession>>;
};

export function MobileWalletSessionProvider({ children }: { readonly children: ReactNode }) {
  const active = useRef<ActiveWallet | null>(null);
  const busy = useRef(false);
  const [ready, setReady] = useState(!mobileWalletSupported);
  const [session, setSession] = useState<MobileWalletSession | null>(null);

  const close = useCallback(async () => {
    await clearMobileWalletGrant();
    active.current?.gateway.dispose();
    active.current = null;
    setSession(null);
  }, []);

  const open = useCallback((wallet: ActiveWallet) => {
    active.current = wallet;
    setSession({
      address: wallet.grant.address,
      signer: wallet.gateway.signer,
      signTransaction: async (transaction) => {
        if (active.current !== wallet) throw new MobileWalletReconnectError();
        if (busy.current) throw new Error('Wallet approval in progress.');
        busy.current = true;
        try {
          const signed = await signMobileWalletTransaction(wallet.grant, transaction, async (grant) => {
            if (active.current !== wallet) throw new MobileWalletReconnectError();
            if (grant.token !== wallet.grant.token || grant.walletUri !== wallet.grant.walletUri) {
              await saveMobileWalletGrant(grant);
              wallet.grant = grant;
            }
          });
          if (active.current !== wallet) throw new MobileWalletReconnectError();
          return signed;
        } catch (cause) {
          if (cause instanceof MobileWalletReconnectError && active.current === wallet) await close();
          throw cause;
        } finally {
          busy.current = false;
        }
      },
    });
  }, [close]);

  useEffect(() => {
    if (!mobileWalletSupported) return;
    let stale = false;
    void readMobileWalletGrant().then(async (grant) => {
      if (stale || grant === null) return;
      const gateway = await createDeviceGatewaySession(grant.address, 'mwa');
      if (stale) gateway.dispose();
      else open({ grant, gateway });
    }).catch(() => {
      if (!stale) setSession(null);
    }).finally(() => {
      if (!stale) setReady(true);
    });
    return () => {
      stale = true;
      active.current?.gateway.dispose();
      active.current = null;
    };
  }, [open]);

  const connect = useCallback(async () => {
    if (!ready || busy.current || active.current !== null) return;
    busy.current = true;
    try {
      const grant = await connectMobileWallet();
      const gateway = await createDeviceGatewaySession(grant.address, 'mwa');
      try {
        await saveMobileWalletGrant(grant);
      } catch (cause) {
        gateway.dispose();
        throw cause;
      }
      open({ grant, gateway });
    } finally {
      busy.current = false;
    }
  }, [open, ready]);

  const disconnect = useCallback(async () => {
    if (busy.current) throw new Error('Wallet approval in progress.');
    busy.current = true;
    try {
      await close();
    } finally {
      busy.current = false;
    }
  }, [close]);

  const value = useMemo(() => ({ ready, session, connect, disconnect }), [ready, session, connect, disconnect]);
  return <MobileWalletContext.Provider value={value}>{children}</MobileWalletContext.Provider>;
}

export function useMobileWalletSession(): WalletConnection {
  const value = useContext(MobileWalletContext);
  if (value === null) throw new Error('Mobile wallet session is unavailable.');
  return value;
}
