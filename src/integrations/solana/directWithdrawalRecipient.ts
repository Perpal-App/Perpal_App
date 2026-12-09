import { PublicKey } from '@solana/web3.js';

import { DirectWithdrawalError } from '@/integrations/solana/directWithdrawalError';

export function directWithdrawalRecipient(owner: PublicKey, address: string): PublicKey {
  let recipient: PublicKey;
  try {
    recipient = new PublicKey(address);
  } catch {
    throw new DirectWithdrawalError('Enter a valid Solana address.', 'recipient_invalid');
  }
  if (recipient.equals(owner)) {
    throw new DirectWithdrawalError('Recipient is the same wallet.', 'recipient_is_source');
  }
  if (!PublicKey.isOnCurve(recipient.toBytes())) {
    throw new DirectWithdrawalError('Use a Solana wallet address.', 'recipient_unsupported');
  }
  return recipient;
}
