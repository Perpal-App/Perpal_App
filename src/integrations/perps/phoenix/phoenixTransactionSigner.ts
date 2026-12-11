import type { TradeTimingContext } from '@/integrations/observability/tradeTiming';
import { signAndSubmitLegacyTransaction } from '@/integrations/solana/signedLegacyTransaction';
import { signAndSubmitMultiAuthorityLegacyTransaction } from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';

/** Existing positions retain both authorities. New trades and releases require only Main. */
export function signAndSubmitPhoenixTransaction(
  input: Parameters<typeof signAndSubmitMultiAuthorityLegacyTransaction>[0] & {
    readonly tradeTiming?: TradeTimingContext;
    readonly skipBroadcastPreflight?: true;
    readonly delegatedOrder?: true;
    readonly verifiedUnsignedAtMs?: number;
  },
) {
  const orderConfirmation = input.operation === 'phoenix_order'
    ? { fastConfirmation: true, confirmationWindowMs: 4_000, submissionTimeoutMs: 5_000 } as const : {};
  if (input.delegatedOrder !== true && input.feePayerAddress !== input.tradingOwnerAddress) {
    return signAndSubmitMultiAuthorityLegacyTransaction({ ...input, ...orderConfirmation });
  }
  return signAndSubmitLegacyTransaction({
    ...input,
    ...orderConfirmation,
    ...(input.operation === 'phoenix_order' ? { providerMaxRetries: null } : {}),
    ...(input.operation === 'phoenix_release' ? {
      fastConfirmation: true,
      providerMaxRetries: null,
      skipBroadcastPreflight: true,
    } as const : {}),
    owner: input.feePayerAddress,
    signer: input.requestSigner,
    transactionAuthority: input.publicSigner,
  });
}
