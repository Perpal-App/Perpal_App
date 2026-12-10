/** @jest-environment-options {"customExportConditions":["node","node-addons"]} */
import {
  AddressLookupTableAccount, ComputeBudgetProgram, PublicKey, SystemProgram,
  TransactionInstruction, TransactionMessage,
} from '@solana/web3.js';
import { Buffer } from 'buffer';

import { LIGHTHOUSE_PROGRAM_ID } from '@/integrations/solana/programIds';
import { assertReviewedWalletMessage } from '@/integrations/solana/reviewedWalletMessage';

const key = (seed: number) => new PublicKey(new Uint8Array(32).fill(seed));
const payer = key(1);
const destination = key(2);
const blockhash = key(3).toBase58();
const lookupTable = new AddressLookupTableAccount({
  key: key(4),
  state: { addresses: [destination], deactivationSlot: 2n ** 64n - 1n, lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0 },
});
const price = ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 0n });
const transfer = SystemProgram.transfer({ fromPubkey: payer, toPubkey: destination, lamports: 100n });
const assertions = new TransactionInstruction({
  programId: new PublicKey(LIGHTHOUSE_PROGRAM_ID),
  keys: [{ pubkey: destination, isSigner: false, isWritable: false }],
  // AssertAccountInfo, silent, owner equals System Program.
  data: Buffer.from([5, 0, 1, ...SystemProgram.programId.toBytes(), 0]),
});

function compile(instructions: TransactionInstruction[], version: 'legacy' | 0 = 0, recentBlockhash = blockhash) {
  const message = new TransactionMessage({ payerKey: payer, recentBlockhash, instructions });
  return version === 0 ? message.compileToV0Message([lookupTable]) : message.compileToLegacyMessage();
}

describe('reviewed wallet message', () => {
  it.each(['legacy', 0] as const)('verifies a Lighthouse-only addition in version %s', (version) => {
    const reviewed = compile([price, transfer], version).serialize();
    expect(assertReviewedWalletMessage(reviewed, compile([price, transfer], version))).toBe(false);
    expect(assertReviewedWalletMessage(reviewed, compile([price, transfer, assertions], version), true)).toBe(true);
    expect(() => assertReviewedWalletMessage(reviewed, compile([price, transfer, assertions], version)))
      .toThrow(expect.objectContaining({ code: 'wallet_message_changed' }));
  });

  it('rejects changed amounts, priority fees, blockhashes, and unrelated instructions', () => {
    const reviewed = compile([price, transfer]).serialize();
    const rejected = [
      compile([price, SystemProgram.transfer({ fromPubkey: payer, toPubkey: destination, lamports: 101n }), assertions]),
      compile([ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1n }), transfer, assertions]),
      compile([price, transfer, assertions], 0, key(5).toBase58()),
      compile([price, transfer, assertions, transfer]),
      compile([price, assertions, transfer]),
    ];
    for (const candidate of rejected) {
      expect(() => assertReviewedWalletMessage(reviewed, candidate, true))
        .toThrow(expect.objectContaining({ code: 'wallet_message_changed' }));
    }
  });

  it('rejects memory operations, new guard accounts, and elevated account privileges', () => {
    const reviewed = compile([price, transfer]).serialize();
    const rejected = [
      new TransactionInstruction({ ...assertions, data: Buffer.from([0, 0, 1]) }),
      new TransactionInstruction({ ...assertions, keys: [{ pubkey: key(6), isSigner: false, isWritable: false }] }),
      new TransactionInstruction({ ...assertions, keys: [{ pubkey: destination, isSigner: true, isWritable: false }] }),
    ];
    for (const guard of rejected) {
      expect(() => assertReviewedWalletMessage(reviewed, compile([price, transfer, guard]), true))
        .toThrow(expect.objectContaining({ code: 'wallet_message_changed' }));
    }
  });
});
