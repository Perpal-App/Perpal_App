import * as Crypto from 'expo-crypto';

import { fetchPhoenixMarketConfig, fetchPhoenixPrice, isPhoenixPriceCurrent } from './phoenixMarketData';
import { fetchFreshPhoenixPortfolio, type PhoenixPosition } from './phoenixPortfolio';
import { submitPhoenixCommand } from './phoenixOrderLifecycle';
import { quotePhoenixOrderTransaction } from './phoenixOrderPreflight';
import { buildPhoenixProtectionInstructions, phoenixProtectionPrices, readPhoenixProtection,
  type PhoenixProtectionPrices } from './phoenixProtectionInstructions';
import { phoenixBlockhash, verifiedPhoenixClient, type PhoenixRpc } from './phoenixTransactions';

type PositionInput = PhoenixRpc & {
  readonly account: string;
  readonly apiOrigin: string;
  readonly position: PhoenixPosition;
};

export async function readPhoenixPositionProtection(input: PositionInput) {
  const { account, apiOrigin, position } = input;
  const [{ client }, market, portfolio] = await Promise.all([
    verifiedPhoenixClient(apiOrigin), fetchPhoenixMarketConfig(apiOrigin, position.symbol),
    fetchFreshPhoenixPortfolio(apiOrigin, account, input.signal),
  ]);
  const current = portfolio.positions.find((candidate) => candidate.symbol === position.symbol &&
    candidate.subaccountIndex === position.subaccountIndex && candidate.positionSequenceNumber === position.positionSequenceNumber &&
    candidate.side === position.side && candidate.amount === position.amount);
  if (current === undefined) throw new Error('Position changed. Reopen TP/SL.');
  const context = { ...input, client, market, subaccountIndex: position.subaccountIndex, side: position.side };
  const state = await readPhoenixProtection(context, position.positionSequenceNumber);
  return { context, state };
}

export async function quotePhoenixPositionProtection(
  input: PositionInput, prices: PhoenixProtectionPrices, expectedRevision: string | null,
) {
  const [{ context, state }, mark, blockhash] = await Promise.all([
    readPhoenixPositionProtection(input), fetchPhoenixPrice(input.apiOrigin, input.position.symbol, input.signal), phoenixBlockhash(input),
  ]);
  if (state.revision !== expectedRevision) throw new Error('TP/SL changed. Reopen it.');
  if (!isPhoenixPriceCurrent(mark)) throw new Error('Live price unavailable.');
  const next = phoenixProtectionPrices(prices, context.market, input.position.side, mark);
  if (next.takeProfit === state.prices.takeProfit && next.stopLoss === state.prices.stopLoss) {
    throw new Error('TP/SL is already up to date.');
  }
  const { instructions, rentAddress, stopLossLimit } = await buildPhoenixProtectionInstructions({ ...context, state, prices: next });
  const expires = Date.now() + 30_000;
  const quote = await quotePhoenixOrderTransaction({ ...input, feePayer: input.account }, instructions, expires,
    rentAddress === null ? [] : [{ address: rentAddress }], false, blockhash);
  return { prices: next, feeLamports: quote.feeLamports, rentLamports: quote.rentLamports, stopLossLimit, expires };
}

export async function submitPhoenixPositionProtection(input: PositionInput & {
  readonly expectedRevision: string | null;
  readonly publicSigner: Parameters<typeof submitPhoenixCommand>[0]['publicSigner'];
  readonly quote: Awaited<ReturnType<typeof quotePhoenixPositionProtection>>;
}) {
  const { account, expectedRevision, quote } = input;
  const trace = Crypto.randomUUID();
  const checkState = async () => {
    const current = await readPhoenixPositionProtection(input);
    if (current.state.revision !== expectedRevision) throw new Error('TP/SL changed. Reopen it.');
    return current;
  };
  await submitPhoenixCommand({ ...input, feePayer: account }, async () => {
    const [{ context, state }, mark] = await Promise.all([
      checkState(), fetchPhoenixPrice(input.apiOrigin, input.position.symbol, input.signal),
    ]);
    if (!isPhoenixPriceCurrent(mark)) throw new Error('Live price unavailable.');
    const prices = phoenixProtectionPrices(quote.prices, context.market, input.position.side, mark);
    const { instructions, rentAddress, stopLossLimit } = await buildPhoenixProtectionInstructions({ ...context, state, prices });
    if (stopLossLimit !== quote.stopLossLimit) throw new Error('Stop-loss limit changed. Review again.');
    return { instructions, stopLossLimit, rentAccounts: rentAddress === null ? [] : [{ address: rentAddress, maxLamports: quote.rentLamports }] };
  }, trace, trace, quote.expires, quote.feeLamports, undefined, async () => { await checkState(); });
}
