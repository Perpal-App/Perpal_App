import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, base64 } from '@scure/base';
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

import { readAppConfig } from '@/config/appConfig';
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
import { signerForDerivedWallet, type RecoveryCandidate } from '@/wallet/trading/recordedTradingIdentity';
import { hasPreviousTradingWallet } from '@/wallet/trading/identityReadiness';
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
  const [status, setStatus] = useState<PreviousWalletStatus>('restoring');
  const [previousOwner, setPreviousOwner] = useState<string | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<TradingSessionRecovery | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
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
  }, [clearSecret, mainWalletAddress]);

  useEffect(() => clearSecret, [clearSecret]);
  const restorePreviousWallet = useCallback(async () => {
    const config = readAppConfig();
    if (
      activatingRef.current || address !== null || !config.ok ||
      primaryWallet === undefined || mainWalletAddress === null ||
      walletAddressRef.current !== mainWalletAddress
    ) {
      return;
    }

    const scopeToken = captureInAppNotificationScope();
    activatingRef.current = true;
    setError(null);
    setStatus('activating');
    let derived: DerivedTradingWallet | null = null;

    try {
      const provider = await primaryWallet.getProvider();
      if (walletAddressRef.current !== mainWalletAddress) return;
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

      if (recorded === null && !(await hasPreviousTradingWallet({
        config: config.value,
        signer: restrictToGatewayMessages(signerForDerivedWallet(derived)),
        tradingWalletAddress: derived.address,
      }))) throw new Error('No previous wallet found.');

      if (walletAddressRef.current !== mainWalletAddress) return;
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
        title: 'Previous wallet restored',
        message: 'View it in Portfolio.',
      });
    } catch (cause) {
      if (walletAddressRef.current !== mainWalletAddress) return;
      setStatus(status);
      logTradingWalletError('activate', cause);
      throw cause;
    } finally {
      if (
        derived !== null &&
        seedRef.current !== derived.secretKey &&
        recoveryCandidateRef.current?.wallet.secretKey !== derived.secretKey
      ) {
        zeroize(derived.secretKey);
      }
      if (walletAddressRef.current === mainWalletAddress) activatingRef.current = false;
    }
  }, [address, clearSecret, mainWalletAddress, primaryWallet, status]);

  const retryRestore = useCallback(() => {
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

  const phoenixSigner = useCallback(async (coSignerAddress?: string) => {
    if (primaryWallet === undefined || signer === null) {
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
  const canRestorePrevious = sessionStatus === 'ready' && previousOwner === mainWalletAddress &&
    (status === 'ready' || status === 'error') && previousWallet === null;

  return useMemo(
    () => ({
      address: previousWallet,
      error: previousIdentityRecovery === null ? null : error,
      generation,
      feePayerSigner,
      mainWalletAddress,
      phoenixSigner,
      previousWalletSigner,
      priceAlertSigner,
      recovery: previousIdentityRecovery,
      recover,
      retryRestore,
      restorePreviousWallet: canRestorePrevious ? restorePreviousWallet : null,
      signer,
      status: sessionStatus,
      versionedSigner,
    }),
    [
      canRestorePrevious, error, feePayerSigner, generation, mainWalletAddress, phoenixSigner,
      previousIdentityRecovery, previousWallet, previousWalletSigner, priceAlertSigner, recover,
      restorePreviousWallet, retryRestore, sessionStatus, signer, versionedSigner,
    ],
  );
}
