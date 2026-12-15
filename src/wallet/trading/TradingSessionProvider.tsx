import { ed25519 } from '@noble/curves/ed25519.js';
import { base58 } from '@scure/base';
import { isConnected, useEmbeddedSolanaWallet } from '@privy-io/expo';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { useMobileWalletSession } from '@/integrations/mwa/MobileWalletSessionProvider';
import {
  createWalletLegacyTransactionAuthority,
  createWalletMultiAuthorityLegacySigner,
  createWalletVersionedTransactionAuthority,
} from '@/integrations/solana/walletTransactionAuthority';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { restrictToGatewayMessages } from '@/storage/gateway-device-session';
import {
  readActivatedTradingWallet,
  readTradingWalletIdentity,
  writeTradingWalletIdentity,
} from '@/storage/trading-wallet-identity';
import {
  captureInAppNotificationScope,
  publishInAppNotification,
} from '@/storage/inAppNotifications';
import {
  checkTradingWalletIdentity,
  zeroize,
} from '@/wallet/trading/derivation';
import type { RecoveryCandidate } from '@/wallet/trading/recordedTradingIdentity';
import {
  TradingSessionContext,
  type PreviousWalletStatus,
  type TradingSessionRecovery,
  type TradingSessionStatus,
} from '@/wallet/trading/TradingSessionContext';
import { useTradingWalletRecovery } from '@/wallet/trading/useTradingWalletRecovery';
import { logTradingWalletError } from '@/wallet/trading/tradingWalletLog';
import { createMobileTradingSession } from '@/wallet/trading/mobileTradingSession';
import { usePrivyGatewaySession } from '@/wallet/trading/usePrivyGatewaySession';
import { usePhoenixOneTapSession } from '@/wallet/trading/usePhoenixOneTapSession';

export { useTradingSession } from '@/wallet/trading/TradingSessionContext';
export type { TradingSessionRecovery, TradingSessionStatus } from '@/wallet/trading/TradingSessionContext';

export function TradingSessionProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const mobile = useMobileWalletSession();
  const embedded = useEmbeddedTradingSession(mobile.ready && mobile.session === null);
  const external = useMemo(
    () => mobile.session === null ? null : createMobileTradingSession(mobile.session),
    [mobile.session],
  );
  const phoenixOneTap = usePhoenixOneTapSession(mobile.session, external);
  const session = useMemo(() => external === null ? null : { ...external, phoenixOneTap },
    [external, phoenixOneTap]);
  return (
    <TradingSessionContext.Provider value={session ?? embedded}>
      {children}
    </TradingSessionContext.Provider>
  );
}

function useEmbeddedTradingSession(enabled: boolean) {
  const wallet = useEmbeddedSolanaWallet();
  const primaryWallet = enabled && isConnected(wallet)
    ? wallet.wallets.find((candidate) => candidate.walletIndex === 0)
    : undefined;
  const mainWalletAddress = isConnected(wallet)
    ? (primaryWallet?.address ?? null)
    : null;
  const [status, setStatus] = useState<PreviousWalletStatus>('restoring');
  const [previousOwner, setPreviousOwner] = useState<string | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<TradingSessionRecovery | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [previousRestoreAttempt, setPreviousRestoreAttempt] = useState(0);
  const gateway = usePrivyGatewaySession(mainWalletAddress, restoreAttempt);
  const seedRef = useRef<Uint8Array | null>(null);
  const recoveryCandidateRef = useRef<RecoveryCandidate | null>(null);
  const walletAddressRef = useRef(mainWalletAddress);
  const activatingRef = useRef(false);

  const clearSecret = useCallback(() => {
    if (seedRef.current !== null) {
      zeroize(seedRef.current);
      seedRef.current = null;
    }
    const candidate = recoveryCandidateRef.current;
    if (candidate !== null) {
      zeroize(candidate.wallet.secretKey);
      zeroize(candidate.rootSecretKey);
      recoveryCandidateRef.current = null;
    }
  }, []);

  useLayoutEffect(() => {
    walletAddressRef.current = mainWalletAddress;
    return () => { walletAddressRef.current = null; };
  }, [mainWalletAddress]);

  useEffect(() => {
    activatingRef.current = false;
    clearSecret();
    setAddress(null);
    setRecovery(null);
    setError(null);
    setGeneration(0);
    setPreviousOwner(mainWalletAddress);

    if (mainWalletAddress === null) return;

    let cancelled = false;
    const scopeToken = captureInAppNotificationScope();
    setStatus('restoring');

    void readActivatedTradingWallet(mainWalletAddress)
      .then(async (activated) => {
        if (cancelled) {
          activated?.secretKey.fill(0);
          activated?.rootSecretKey.fill(0);
          return;
        }

        if (activated === null) {
          setStatus('ready');
          return;
        }

        let retained = false;

        try {
          const recorded = await readTradingWalletIdentity(mainWalletAddress);

          if (cancelled) {
            return;
          }

          const identity = checkTradingWalletIdentity(recorded, activated);

          if (
            identity.status === 'mismatch' ||
            identity.status === 'version-upgrade'
          ) {
            recoveryCandidateRef.current = {
              rootSecretKey: activated.rootSecretKey,
              wallet: activated,
            };
            retained = true;
            setRecovery({
              reason: identity.status,
              recorded: identity.recorded,
              derived: identity.derived,
            });
            setStatus('recovery-required');
            return;
          }

          if (identity.status === 'first-derivation') {
            await writeTradingWalletIdentity(mainWalletAddress, activated);
          }

          if (cancelled) {
            return;
          }

          seedRef.current = activated.secretKey;
          activated.rootSecretKey.fill(0);
          retained = true;
          setAddress(activated.address);
          setGeneration(activated.generation);
          setStatus('ready');
        } finally {
          if (!retained) {
            activated.secretKey.fill(0);
            activated.rootSecretKey.fill(0);
          }
        }
      })
      .catch((cause) => {
        if (!cancelled) {
          setError('Trading access could not be verified.');
          setStatus('error');
          logTradingWalletError('restore', cause);
          publishInAppNotification({
            kind: 'wallet',
            outcome: 'error',
            scopeToken,
            title: 'Account recovery needed',
            message: 'Retry from your profile.',
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [clearSecret, mainWalletAddress, previousRestoreAttempt]);

  useEffect(() => clearSecret, [clearSecret]);
  const retryRestore = useCallback(() => {
    if (gateway === null || gateway.signer === null) setRestoreAttempt((attempt) => attempt + 1);
    if (previousOwner === mainWalletAddress && status === 'error') {
      setPreviousRestoreAttempt((attempt) => attempt + 1);
    }
  }, [gateway, mainWalletAddress, previousOwner, status]);

  const recover = useTradingWalletRecovery({
    activatingRef,
    clearSecret,
    mainWalletAddress,
    recovery,
    recoveryCandidateRef,
    seedRef,
    setAddress,
    setError,
    setGeneration,
    setRecovery,
    setStatus,
    status,
    wallet,
    walletAddressRef,
  });

  const previousWalletSigner = useMemo<GatewayRequestSigner | null>(() => {
    const seed = seedRef.current;
    if (previousOwner !== mainWalletAddress || status !== 'ready' || address === null || seed === null) {
      return null;
    }

    return {
      publicKey: base58.decode(address),
      sign: async (message) => {
        if (walletAddressRef.current !== mainWalletAddress || seedRef.current !== seed) {
          throw new Error('Trading wallet is unavailable.');
        }

        return ed25519.sign(message, seed);
      },
    };
  }, [address, mainWalletAddress, previousOwner, status]);

  const signer = useMemo(() => {
    const deviceSigner = gateway?.signer;
    if (deviceSigner == null) return null;
    return {
      publicKey: deviceSigner.publicKey,
      sign: async (message: Uint8Array) => {
        if (walletAddressRef.current !== mainWalletAddress) throw new Error('Wallet access unavailable.');
        return deviceSigner.sign(message);
      },
    };
  }, [gateway, mainWalletAddress]);
  const previousWallet = previousWalletSigner === null ? null : address;
  const priceAlertSigner = useMemo(() => {
    if (previousWalletSigner !== null) return restrictToGatewayMessages(previousWalletSigner);
    // Wait for the previous identity before opening a different alert namespace.
    return previousOwner === mainWalletAddress && status === 'ready' ? signer : null;
  }, [mainWalletAddress, previousOwner, previousWalletSigner, signer, status]);
  const sessionStatus: TradingSessionStatus = mainWalletAddress === null ? 'waiting-for-wallet'
    : gateway === null ? 'restoring' : signer === null ? 'error' : 'ready';

  const phoenixSigner = useCallback(async (coSignerAddress?: string, signingSlot: 0 | 1 = 0) => {
    if (primaryWallet === undefined || signer === null) {
      throw new Error('Your fee-paying wallet is unavailable.');
    }
    const provider = await primaryWallet.getProvider();
    if (walletAddressRef.current !== primaryWallet.address) {
      throw new Error('The active fee-paying wallet changed.');
    }
    const authority = coSignerAddress === undefined
      ? createWalletLegacyTransactionAuthority({ address: primaryWallet.address, provider })
      : createWalletMultiAuthorityLegacySigner({ address: primaryWallet.address, coSignerAddress, provider, signingSlot });
    return {
      ...authority,
      signTransaction: (...args: Parameters<typeof authority.signTransaction>) => {
        if (walletAddressRef.current !== primaryWallet.address) {
          throw new Error('The active fee-paying wallet changed.');
        }
        return authority.signTransaction(...args);
      },
    };
  }, [primaryWallet, signer]);

  const versionedSigner = useCallback(async (owner: string) => {
    if (primaryWallet?.address !== owner) throw new Error('The active wallet changed.');
    const provider = await primaryWallet.getProvider();
    const authority = createWalletVersionedTransactionAuthority({ address: owner, provider });
    return {
      ...authority,
      signTransaction: (transaction: Parameters<typeof authority.signTransaction>[0]) => {
        if (walletAddressRef.current !== owner) throw new Error('The active wallet changed.');
        return authority.signTransaction(transaction);
      },
    };
  }, [primaryWallet]);

  const feePayerSigner = useCallback(() => {
    if (previousWallet === null) throw new Error('Previous wallet unavailable.');
    return phoenixSigner(previousWallet);
  }, [previousWallet, phoenixSigner]);

  const previousIdentityRecovery = previousOwner === mainWalletAddress ? recovery : null;
  const previousIdentityError = previousOwner === mainWalletAddress && (recovery !== null || status === 'error')
    ? error
    : null;

  return useMemo(
    () => ({
      address: previousWallet,
      error: previousIdentityError,
      generation,
      feePayerSigner,
      mainWalletAddress,
      phoenixSigner,
      previousWalletSigner,
      priceAlertSigner,
      recovery: previousIdentityRecovery,
      recover,
      retryRestore,
      signer,
      status: sessionStatus,
      versionedSigner,
    }),
    [
      feePayerSigner, generation, mainWalletAddress, phoenixSigner, previousIdentityError,
      previousIdentityRecovery, previousWallet, previousWalletSigner, priceAlertSigner, recover,
      retryRestore, sessionStatus, signer, versionedSigner,
    ],
  );
}
