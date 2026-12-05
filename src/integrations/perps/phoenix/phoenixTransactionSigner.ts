import { signAndSubmitLegacyTransaction } from '@/integrations/solana/signedLegacyTransaction';
import { signAndSubmitMultiAuthorityLegacyTransaction } from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';

/** Existing positions retain both authorities. New trades and releases require only Main. */
export function signAndSubmitPhoenixTransaction(
  input: Parameters<typeof signAndSubmitMultiAuthorityLegacyTransaction>[0],
) {
  if (input.feePayerAddress !== input.tradingOwnerAddress) {
    return signAndSubmitMultiAuthorityLegacyTransaction(input);
  }
  return signAndSubmitLegacyTransaction({
    ...input,
    owner: input.tradingOwnerAddress,
    signer: input.requestSigner,
    transactionAuthority: input.publicSigner,
  });
}
