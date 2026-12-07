import {
  buildRegisterTraderIxResolved, decodeTrader, MarginType, MAX_SUBACCOUNTS, toMaxPositions, type Authority, type PhoenixClient,
} from '@ellipsis-labs/rise';
import { base64 } from '@scure/base';
import { PublicKey, Transaction } from '@solana/web3.js';
import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';

import type { PhoenixIsolatedAccount, PhoenixPortfolioSnapshot } from './phoenixPortfolio';
import { PhoenixOrderValidationError } from './phoenixOrderValidation';
import {
  phoenixBlockhash, phoenixInstruction, quotePhoenixTransaction, verifiedPhoenixClient, verifyPhoenixInstructions,
  type PhoenixRpc,
} from './phoenixTransactions';

export type PhoenixIsolatedOrder = {
  readonly subaccountIndex: number;
  readonly needsRegistration: boolean;
  readonly transferBaseUnits: bigint;
  readonly rentLamports: bigint | null;
};

export function assertPhoenixOpeningDestination(
  portfolio: PhoenixPortfolioSnapshot,
  isolated: PhoenixIsolatedOrder | null,
): void {
  if (!portfolio.initialized) throw new PhoenixOrderValidationError('Phoenix account unavailable.');
  if (isolated === null) throw new PhoenixOrderValidationError('New positions use isolated margin.');
  const accounts = portfolio.riskContext?.isolatedAccounts;
  if (accounts === undefined) throw new PhoenixOrderValidationError('Isolated accounts unavailable.');
  const account = accounts.find((row) => row.subaccount.subaccountIndex === isolated.subaccountIndex);
  if ((isolated.needsRegistration ? account !== undefined : account === undefined || !isUnused(account)) ||
      portfolio.positions.some((row) => row.subaccountIndex === isolated.subaccountIndex) ||
      portfolio.orders.some((row) => row.subaccountIndex === isolated.subaccountIndex)) {
    throw new PhoenixOrderValidationError('Trading account changed. Review again.');
  }
}

/** The indexer can trail a fill. Check the target PDA before a signed entry can reuse it. */
export async function assertPhoenixOpeningAccount(input: PhoenixRpc & {
  readonly account: string;
  readonly apiOrigin: string;
  readonly isolated: PhoenixIsolatedOrder;
}): Promise<void> {
  const { client } = await verifiedPhoenixClient(input.apiOrigin);
  const { account, isolated } = input;
  const address = await client.pda.getTraderAddress({ authority: account as Authority, traderPdaIndex: 0,
    subaccountIndex: isolated.subaccountIndex });
  const { value } = await signedSolanaRpc<{ readonly value: null | {
    readonly owner: string;
    readonly data: readonly [string, 'base64'];
  } }>({ ...input, method: 'getAccountInfo', params: [address, { encoding: 'base64', commitment: 'confirmed' }] });
  if (isolated.needsRegistration && value === null) return;
  if (!isolated.needsRegistration && value?.owner === client.pda.getProgramAddress()) {
    const trader = decodeTrader(base64.decode(value.data[0]));
    if (trader.authority === account && trader.traderPdaIndex === 0 && trader.traderSubaccountIndex === isolated.subaccountIndex &&
        trader.maxPositions === toMaxPositions(MarginType.Isolated) && trader.positions.len === 0n &&
        trader.state.quoteLotCollateral === 0n && trader.numMarketsWithSplines === 0 &&
        trader.occupiedConditionalOrderIndices.length === 0 && trader.lockedDeposit === null &&
        !trader.spotCollaterals.some(({ balance }) => balance !== 0n)) return;
  }
  throw new PhoenixOrderValidationError('Trading account changed. Review again.');
}

export function selectPhoenixIsolatedAccount(portfolio: PhoenixPortfolioSnapshot): {
  readonly account: PhoenixIsolatedAccount | undefined;
  readonly subaccountIndex: number;
} {
  const accounts = portfolio.riskContext?.isolatedAccounts;
  if (accounts === undefined) throw new PhoenixOrderValidationError('Isolated accounts unavailable.');
  const sorted = [...accounts].sort((a, b) => a.subaccount.subaccountIndex - b.subaccount.subaccountIndex);
  const existing = sorted.find(isUnused);
  if (existing !== undefined) return { account: existing, subaccountIndex: existing.subaccount.subaccountIndex };

  const occupied = new Set(accounts.map((row) => row.subaccount.subaccountIndex));
  for (let index = 1; index <= MAX_SUBACCOUNTS; index += 1) {
    if (!occupied.has(index)) return { account: undefined, subaccountIndex: index };
  }
  throw new PhoenixOrderValidationError('All isolated slots in use.');
}

function isUnused(account: PhoenixIsolatedAccount): boolean {
  return account.reusable && account.activeSymbols.length === 0;
}

export async function buildPhoenixIsolatedSetup(input: {
  readonly client: PhoenixClient;
  readonly account: string;
  readonly feePayer: string;
  readonly subaccountIndex: number;
}) {
  const { client, subaccountIndex } = input;
  if (!Number.isInteger(subaccountIndex) || subaccountIndex < 1 || subaccountIndex > MAX_SUBACCOUNTS) {
    throw new PhoenixOrderValidationError('Isolated account invalid.');
  }
  const authority = input.account as Authority;
  const [sync, childAddress, logAuthorityAddress, globalConfigurationAddress] = await Promise.all([
    client.ixs.buildSyncParentToChild({ traderWallet: authority, traderPdaIndex: 0, traderSubaccountIndex: subaccountIndex }),
    client.pda.getTraderAddress({ authority, traderPdaIndex: 0, subaccountIndex }),
    client.pda.getLogAuthorityAddress(),
    client.pda.getGlobalConfigurationAddress(),
  ]);
  if (!sync.accounts.some(({ address }) => address === childAddress)) {
    throw new Error('Phoenix isolated account setup did not match the reviewed account.');
  }
  const state = await client.rpc.accounts.getLamportAccountState(childAddress);
  if (state.exists) throw new Error('The Phoenix isolated account changed. Review the order again.');
  const registration = buildRegisterTraderIxResolved({
    exchange: { phoenixProgramAddress: client.pda.getProgramAddress(), logAuthorityAddress, globalConfigurationAddress },
    trader: { payer: input.feePayer as Authority, authority, traderAccount: childAddress },
    traderPdaIndex: 0,
    traderSubaccountIndex: subaccountIndex,
    maxPositions: BigInt(toMaxPositions(MarginType.Isolated)),
  });
  return { childAddress, instructions: [phoenixInstruction(registration), phoenixInstruction(sync)] };
}

export async function quotePhoenixIsolatedRent(input: PhoenixRpc & {
  readonly account: string;
  readonly apiOrigin: string;
  readonly feePayer: string;
  readonly subaccountIndex: number;
}): Promise<bigint> {
  const [{ client }, blockhash] = await Promise.all([
    verifiedPhoenixClient(input.apiOrigin), phoenixBlockhash(input),
  ]);
  const setup = await buildPhoenixIsolatedSetup({ ...input, client });
  verifyPhoenixInstructions(setup.instructions, [input.account, input.feePayer]);
  const tx = new Transaction({ feePayer: new PublicKey(input.feePayer), recentBlockhash: blockhash })
    .add(...setup.instructions);
  const { accountLamports } = await quotePhoenixTransaction(tx, input, [setup.childAddress]);
  const rent = accountLamports[0];
  if (rent == null || rent <= 0n) throw new Error('Phoenix could not quote the isolated account rent.');
  return rent;
}
