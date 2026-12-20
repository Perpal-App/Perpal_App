import { unpackAccount } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import { Buffer } from 'buffer';

import { amountFromBaseUnits } from '@/domain/money/amount';
import { devRpc } from './devnetRpc';
import { ata, profile } from './instructions';

type Account = {
  readonly data: [string, string];
  readonly executable: boolean;
  readonly lamports: number;
  readonly owner: string;
};

const unavailable = () => new Error('Devnet balances unavailable.');

/** Read the same wallet and USDC account as Arena, together at one confirmed slot. */
export async function fetchDevnetBalances(address: string, signal: AbortSignal) {
  const owner = new PublicKey(address);
  const associated = ata(owner);
  const genesis = await devRpc<string>('getGenesisHash', [], signal);
  if (signal.aborted || genesis !== profile.genesis) throw unavailable();

  const { value } = await devRpc<{ value: (Account | null)[] }>('getMultipleAccounts', [
    [address, associated.toBase58()], { commitment: 'confirmed', encoding: 'base64' },
  ], signal);
  if (!Array.isArray(value) || value.length !== 2 || signal.aborted) throw unavailable();
  const [wallet, token] = value;
  if (wallet === undefined || token === undefined) throw unavailable();
  const lamports = wallet === null ? 0 : wallet.lamports;
  if (!Number.isSafeInteger(lamports) || lamports < 0 ||
      (wallet !== null && wallet.executable !== false)) throw unavailable();

  let usdc = 0n;
  if (token !== null) {
    if (token.executable !== false || token.owner !== profile.protocol.token ||
        token.data?.[1] !== 'base64' || typeof token.data[0] !== 'string') throw unavailable();
    const program = new PublicKey(profile.protocol.token);
    const data = Buffer.from(token.data[0], 'base64');
    const account = unpackAccount(associated, { ...token, data, owner: program }, program);
    if (!account.isInitialized || !account.owner.equals(owner) ||
        account.mint.toBase58() !== profile.usdc) throw unavailable();
    usdc = account.amount;
  }
  return { sol: amountFromBaseUnits(BigInt(lamports), 9), usdc: amountFromBaseUnits(usdc, 6) };
}
