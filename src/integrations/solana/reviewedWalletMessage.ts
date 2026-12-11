import { ComputeBudgetProgram, VersionedMessage } from '@solana/web3.js';

import { isReadOnlyLighthouseAssertion, LIGHTHOUSE_PROGRAM_ID } from './programIds';
import { TransactionSigningError } from './transactionSigningError';

export type WalletTransactionAuthority<T> = {
  readonly publicKey: Uint8Array;
  readonly externalWallet?: true;
  readonly supportsLighthouseGuards?: true;
  readonly signTransaction: (transaction: T, allowLighthouseGuards?: boolean, approval?: WalletApproval) => Promise<T>;
};

export type WalletApproval = {
  readonly expiresAtMs?: number | undefined;
  readonly signal?: AbortSignal | undefined;
};

export function assertWalletApprovalCurrent(approval?: WalletApproval) {
  if (approval?.signal?.aborted) throw new TransactionSigningError('Signing cancelled.', 'wallet_cancelled');
  if (approval?.expiresAtMs !== undefined && Date.now() >= approval.expiresAtMs) {
    throw new TransactionSigningError('Review expired. Open it again.', 'wallet_approval_expired');
  }
}

const computeBudgetProgram = ComputeBudgetProgram.programId.toBase58();

type WalletInstruction = {
  readonly program: string | undefined;
  readonly accounts: readonly (string | undefined)[];
  readonly data: Uint8Array;
};

export function assertReviewedWalletMessage(
  reviewedBytes: Uint8Array,
  returned: VersionedMessage,
  allowLighthouseGuards = false,
  logChanges = false,
): boolean {
  if (sameBytes(reviewedBytes, returned.serialize())) return false;

  const reviewed = VersionedMessage.deserialize(reviewedBytes);
  const before = describeMessage(reviewed);
  const after = describeMessage(returned);
  const blockhashChanged = reviewed.recentBlockhash !== returned.recentBlockhash;
  const payerChanged = before.keys[0] !== after.keys[0];
  const signerCount = reviewed.header.numRequiredSignatures;
  const signersChanged = signerCount !== returned.header.numRequiredSignatures ||
    before.keys.slice(0, signerCount).some((key, index) => key !== after.keys[index]);
  const guards: { index: number; opcode: number | undefined }[] = [];
  const changedInstructions: { index: number; program: string; opcode?: number }[] = [];
  let reviewedIndex = 0;

  // Phantom can assert preconditions and postconditions. The approved instructions must still match in order.
  for (const [index, instruction] of after.instructions.entries()) {
    const opcode = instruction.data[0];
    if (sameInstruction(before.instructions[reviewedIndex], instruction)) {
      reviewedIndex += 1;
    } else if (instruction.program === LIGHTHOUSE_PROGRAM_ID &&
      isReadOnlyLighthouseAssertion(instruction.data) &&
      instruction.accounts.length === 1 && instruction.accounts[0] !== undefined &&
      before.privileges.has(instruction.accounts[0])) {
      guards.push({ index, opcode });
    } else {
      const program = instruction.program === computeBudgetProgram ? 'compute_budget'
        : instruction.program === LIGHTHOUSE_PROGRAM_ID ? 'lighthouse' : 'other';
      changedInstructions.push({ index, program,
        ...(opcode === undefined || program === 'other' ? {} : { opcode }) });
    }
  }

  const privilegesChanged = before.privileges.size !== before.keys.length ||
    after.privileges.size !== after.keys.length ||
    [...before.privileges].some(([key, flags]) => after.privileges.get(key) !== flags) ||
    [...after.privileges].some(([key, flags]) => !before.privileges.has(key) &&
      (key !== LIGHTHOUSE_PROGRAM_ID || flags !== 0));
  const accepted = allowLighthouseGuards && reviewed.version === returned.version &&
    !blockhashChanged && !payerChanged && !signersChanged && !privilegesChanged &&
    reviewedIndex === before.instructions.length && changedInstructions.length === 0 && guards.length > 0;

  if (logChanges) {
    console.info('[Perpal wallet message]', JSON.stringify({
      outcome: accepted ? 'lighthouse_guards' : 'rejected',
      reviewedVersion: reviewed.version, returnedVersion: returned.version,
      blockhashChanged, payerChanged, signersChanged, privilegesChanged,
      reviewedInstructionCount: before.instructions.length, returnedInstructionCount: after.instructions.length,
      unchangedInstructionCount: reviewedIndex, guards, changedInstructions,
    }));
  }
  if (!accepted) throw new TransactionSigningError('Wallet changed transaction.', 'wallet_message_changed');
  return true;
}

function describeMessage(message: VersionedMessage) {
  const keys = [
    ...message.staticAccountKeys.map((key) => key.toBase58()),
    ...message.addressTableLookups.flatMap((table) =>
      table.writableIndexes.map((index) => `${table.accountKey.toBase58()}:${index}`)),
    ...message.addressTableLookups.flatMap((table) =>
      table.readonlyIndexes.map((index) => `${table.accountKey.toBase58()}:${index}`)),
  ];
  // Lookups use the verified table and index from the review, independent of recompiled slot order.
  const privileges = new Map(keys.map((key, index) => [
    key, Number(message.isAccountWritable(index)) + 2 * Number(message.isAccountSigner(index)),
  ]));
  const instructions: WalletInstruction[] = message.compiledInstructions.map((instruction) => ({
    program: keys[instruction.programIdIndex],
    accounts: instruction.accountKeyIndexes.map((index) => keys[index]),
    data: instruction.data,
  }));
  return { keys, privileges, instructions };
}

function sameInstruction(reviewed: WalletInstruction | undefined, candidate: WalletInstruction): boolean {
  return reviewed !== undefined && reviewed.program !== undefined && reviewed.program === candidate.program &&
    reviewed.accounts.length === candidate.accounts.length &&
    reviewed.accounts.every((key, index) => key !== undefined && key === candidate.accounts[index]) &&
    sameBytes(reviewed.data, candidate.data);
}

function sameBytes(reviewed: Uint8Array, candidate: Uint8Array): boolean {
  return reviewed.length === candidate.length && reviewed.every((byte, index) => byte === candidate[index]);
}
