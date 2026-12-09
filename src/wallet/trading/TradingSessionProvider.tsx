import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, base64 } from '@scure/base';
import { isConnected, useEmbeddedSolanaWallet } from '@privy-io/expo';
import {
  useCallback,
  useEffect,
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
import {
  readActivatedTradingWallet,
  readTradingWalletIdentity,
  writeActivatedTradingWallet,
  writeTradingWalletIdentity,
} from '@/storage/trading-wallet-identity';
import {
  captureInAppNotificationScope,
  publishInAppNotification,
} from '@/storage/inAppNotifications';
import {
  DERIVATION_MESSAGE,
  checkTradingWalletIdentity,
  deriveTradingWallet,
  verifyDerivationSignature,
  zeroize,
  type DerivedTradingWallet,
} from '@/wallet/trading/derivation';
import type { RecoveryCandidate } from '@/wallet/trading/recordedTradingIdentity';
import {
  TradingSessionContext,
  type TradingSessionRecovery,
  type TradingSessionStatus,
} from '@/wallet/trading/TradingSessionContext';
import { useTradingWalletRecovery } from '@/wallet/trading/useTradingWalletRecovery';
import { logTradingWalletError } from '@/wallet/trading/tradingWalletLog';
import { createMobileTradingSession } from '@/wallet/trading/mobileTradingSession';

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
  return (
    <TradingSessionContext.Provider value={external ?? embedded}>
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
  const [status, setStatus] = useState<TradingSessionStatus>(
    mainWalletAddress === null ? 'waiting-for-wallet' : 'restoring',
  );
  const [address, setAddress] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<TradingSessionRecovery | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const seedRef = useRef<Uint8Array | null>(null);
  const recoveryCandidateRef = useRef<RecoveryCandidate | null>(null);
  const walletAddressRef = useRef(mainWalletAddress);
  const activatingRef = useRef(false);
  const automaticActivationRef = useRef<string | null>(null);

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

  useEffect(() => {
    walletAddressRef.current = mainWalletAddress;
    activatingRef.current = false;
    automaticActivationRef.current = null;
    clearSecret();
    setAddress(null);
    setRecovery(null);
    setError(null);
    setGeneration(0);

    if (mainWalletAddress === null) {
      setStatus('waiting-for-wallet');
      return;
    }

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
          setStatus('inactive');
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
  }, [clearSecret, mainWalletAddress, restoreAttempt]);

  useEffect(() => clearSecret, [clearSecret]);
  const activate = useCallback(async () => {
    if (
      activatingRef.current ||
      status !== 'inactive' ||
      !isConnected(wallet) ||
      mainWalletAddress === null
    ) {
      return;
    }

    const embeddedWallet = wallet.wallets.find(
      (candidate) => candidate.walletIndex === 0,
    );

    if (embeddedWallet === undefined) {
      setError('Privy wallet M is unavailable.');
      setStatus('error');
      return;
    }

    const scopeToken = captureInAppNotificationScope();
    activatingRef.current = true;
    setError(null);
    setStatus('activating');
    let derived: DerivedTradingWallet | null = null;

    try {
      const provider = await embeddedWallet.getProvider();
      const { signature: encodedSignature } = await provider.request({
        method: 'signMessage',
        params: {
          message: base64.encode(new TextEncoder().encode(DERIVATION_MESSAGE)),
        },
      });
      const signature = verifyDerivationSignature(
        encodedSignature,
        mainWalletAddress,
      );
      try {
        derived = deriveTradingWallet(signature, mainWalletAddress);
      } finally {
        signature.fill(0);
      }
      const recorded = await readTradingWalletIdentity(mainWalletAddress);
      const identity = checkTradingWalletIdentity(recorded, derived);

      if (walletAddressRef.current !== mainWalletAddress) {
        zeroize(derived.secretKey);
        return;
      }

      if (identity.status === 'mismatch' || identity.status === 'version-upgrade') {
        recoveryCandidateRef.current = {
          rootSecretKey: derived.secretKey.slice(),
          wallet: derived,
        };
        setRecovery({
          reason: identity.status,
          recorded: identity.recorded,
          derived: identity.derived,
        });
        setStatus('recovery-required');
        return;
      }

      await writeActivatedTradingWallet(mainWalletAddress, derived);

      if (walletAddressRef.current !== mainWalletAddress) {
        return;
      }

      clearSecret();
      seedRef.current = derived.secretKey;
      setAddress(derived.address);
      setGeneration(derived.generation);
      setRecovery(null);
      setStatus('ready');
      publishInAppNotification({
        kind: 'wallet',
        outcome: 'success',
        scopeToken,
        title: 'Trading setup complete',
        message: 'Ready to fund and trade.',
      });
    } catch (cause) {
      clearSecret();
      setAddress(null);
      setError('Trading setup paused. Try again.');
      setStatus('error');
      logTradingWalletError('activate', cause);
      publishInAppNotification({
        kind: 'wallet',
        outcome: 'error',
        scopeToken,
        title: 'Trading setup paused',
        message: 'Retry from your profile.',
      });
    } finally {
      if (
        derived !== null &&
        seedRef.current !== derived.secretKey &&
        recoveryCandidateRef.current?.wallet.secretKey !== derived.secretKey
      ) {
        zeroize(derived.secretKey);
      }
      activatingRef.current = false;
    }
  }, [clearSecret, mainWalletAddress, status, wallet]);

  useEffect(() => {
    if (
      status !== 'inactive' ||
      mainWalletAddress === null ||
      automaticActivationRef.current === mainWalletAddress
    ) return;
    automaticActivationRef.current = mainWalletAddress;
    void activate();
  }, [activate, mainWalletAddress, status]);

  const retryRestore = useCallback(() => {
    automaticActivationRef.current = null;
    setRestoreAttempt((attempt) => attempt + 1);
  }, []);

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

  const signer = useMemo<GatewayRequestSigner | null>(() => {
    if (status !== 'ready' || address === null) {
      return null;
    }

    return {
      publicKey: base58.decode(address),
      sign: async (message) => {
        const seed = seedRef.current;

        if (seed === null) {
          throw new Error('Trading wallet is unavailable.');
        }

        return ed25519.sign(message, seed);
      },
    };
  }, [address, status]);

  const phoenixSigner = useCallback(async (coSignerAddress?: string) => {
    if (primaryWallet === undefined || status !== 'ready') {
      throw new Error('Your fee-paying wallet is unavailable.');
    }
    const provider = await primaryWallet.getProvider();
    if (walletAddressRef.current !== primaryWallet.address) {
      throw new Error('The active fee-paying wallet changed.');
    }
    const authority = coSignerAddress === undefined
      ? createWalletLegacyTransactionAuthority({ address: primaryWallet.address, provider })
      : createWalletMultiAuthorityLegacySigner({ address: primaryWallet.address, coSignerAddress, provider });
    return {
      ...authority,
      signTransaction: (transaction: Parameters<typeof authority.signTransaction>[0]) => {
        if (walletAddressRef.current !== primaryWallet.address) {
          throw new Error('The active fee-paying wallet changed.');
        }
        return authority.signTransaction(transaction);
      },
    };
  }, [primaryWallet, status]);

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
    if (address === null) throw new Error('Your trading wallet is unavailable.');
    return phoenixSigner(address);
  }, [address, phoenixSigner]);

  return useMemo(
    () => ({
      activate,
      address,
      error,
      generation,
      feePayerSigner,
      mainWalletAddress,
      phoenixSigner,
      recovery,
      recover,
      retryRestore,
      signer,
      status,
      versionedSigner,
    }),
    [
      activate, address, error, feePayerSigner, generation, mainWalletAddress, phoenixSigner,
      recover, recovery, retryRestore, signer, status, versionedSigner,
    ],
  );
}
