import { Keypair, PublicKey, SystemProgram } from '@solana/web3.js';

import { directWithdrawalRecipient } from '@/integrations/solana/directWithdrawalRecipient';

describe('direct withdrawal recipient', () => {
  const owner = Keypair.fromSeed(new Uint8Array(32).fill(1)).publicKey;
  const recipient = Keypair.fromSeed(new Uint8Array(32).fill(2)).publicKey;

  it('accepts a distinct wallet address', () => {
    expect(directWithdrawalRecipient(owner, recipient.toBase58())).toEqual(recipient);
  });

  it('distinguishes the source wallet, invalid addresses, and unsupported accounts', () => {
    const [programAccount] = PublicKey.findProgramAddressSync([], SystemProgram.programId);

    expect(() => directWithdrawalRecipient(owner, owner.toBase58()))
      .toThrow(expect.objectContaining({ code: 'recipient_is_source' }));
    expect(() => directWithdrawalRecipient(owner, 'not an address'))
      .toThrow(expect.objectContaining({ code: 'recipient_invalid' }));
    expect(() => directWithdrawalRecipient(owner, programAccount.toBase58()))
      .toThrow(expect.objectContaining({ code: 'recipient_unsupported' }));
  });
});
