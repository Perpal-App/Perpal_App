import {
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import type { TokenHolding } from '@/domain/money/tokenValuation';

/** Parsing and checking the wallet balance RPC responses. Every malformed field throws. */

type TokenAccountHolding = TokenHolding & {
  readonly address: string;
};

export function tokenHoldings(value: unknown, owner: string): readonly TokenAccountHolding[] {
  const entries = object(value).value;
  if (!Array.isArray(entries)) throw new Error('Token accounts are invalid.');
  return entries.map((raw) => {
    const entry = object(raw);
    const account = object(entry.account);
    if (typeof entry.pubkey !== 'string') throw new Error('Token account is invalid.');
    return {
      ...parseTokenHolding(account.data, owner),
      address: new PublicKey(entry.pubkey).toBase58(),
    };
  });
}

function parseTokenHolding(value: unknown, owner: string): TokenHolding {
  const record = object(value);
  const parsed = object(record.parsed);
  const info = object(parsed.info);
  const tokenAmount = object(info.tokenAmount);
  const amount = tokenAmount.amount;
  const decimals = tokenAmount.decimals;
  const mint = info.mint;

  if (
    info.owner !== owner ||
    typeof mint !== 'string' ||
    typeof amount !== 'string' ||
    !/^\d+$/u.test(amount) ||
    !Number.isInteger(decimals) ||
    (decimals as number) < 0 ||
    (decimals as number) > 255
  ) {
    throw new Error('Token balance is invalid.');
  }

  return { mint, baseUnits: BigInt(amount), decimals: decimals as number };
}

export function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Token balance is invalid.');
  }
  return value as Record<string, unknown>;
}

export function mergeHoldings(holdings: readonly TokenHolding[]): readonly TokenHolding[] {
  const merged = new Map<string, TokenHolding>();

  for (const holding of holdings) {
    if (holding.baseUnits === 0n) continue;
    const current = merged.get(holding.mint);
    if (current !== undefined && current.decimals !== holding.decimals) {
      throw new Error('Token decimals are inconsistent.');
    }
    merged.set(holding.mint, {
      ...holding,
      baseUnits: (current?.baseUnits ?? 0n) + holding.baseUnits,
    });
  }

  return [...merged.values()];
}

export function associatedTokenAmount(
  accounts: readonly TokenAccountHolding[],
  owner: string,
  mint: string,
): bigint {
  const ownerKey = new PublicKey(owner);
  const mintKey = new PublicKey(mint);
  const addresses = new Set([
    getAssociatedTokenAddressSync(mintKey, ownerKey, false, TOKEN_PROGRAM_ID).toBase58(),
    getAssociatedTokenAddressSync(mintKey, ownerKey, false, TOKEN_2022_PROGRAM_ID).toBase58(),
  ]);
  return accounts.reduce(
    (total, account) => account.mint === mint && addresses.has(account.address)
      ? total + account.baseUnits
      : total,
    0n,
  );
}
