import { PublicKey, SystemProgram, Transaction } from '@solana/web3.js';

import {
  latestBlockhash,
  minimumRent,
  readSolBalance,
  transactionFee,
  type WithdrawalRpcInput,
} from '@/integrations/solana/directWithdrawalRpc';
import { resolveNativeWithdrawalAmount } from '@/integrations/solana/nativeWithdrawalAmount';

export async function quoteNativeWithdrawalMaximum(
  owner: string,
  rpc: WithdrawalRpcInput,
): Promise<bigint> {
  const [recentBlockhash, balanceLamports, rentMinimumLamports] = await Promise.all([
    latestBlockhash(rpc),
    readSolBalance(owner, rpc),
    minimumRent(0, rpc),
  ]);
  const feePayer = new PublicKey(owner);
  // A fee-only message works before a recipient is entered. The actual transfer is built at review.
  const message = new Transaction({ feePayer, recentBlockhash }).add(SystemProgram.transfer({
    fromPubkey: feePayer,
    toPubkey: feePayer,
    lamports: 1n,
  }));
  const feeLamports = await transactionFee(message, rpc);
  return resolveNativeWithdrawalAmount({
    amount: 'max', balanceLamports, feeLamports, rentMinimumLamports,
  });
}
