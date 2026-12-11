import type { DigestCoverage, DigestDriver, PortfolioDigest } from '../../../src/integrations/solana/portfolioDigestProtocol';
import { digestValue, valueSol, type DigestPrices } from './portfolioDigestPrices';
import type { PhoenixDigest } from './portfolioDigestPhoenix';
import { NATIVE_SOL_MINT, type DigestLedger, type DigestQuantity } from './portfolioDigestSolana';

const ZERO = { units: 0n, decimals: 0 } as const;

export function assembleDigest(input: {
  readonly startAtMs: number;
  readonly endAtMs: number;
  readonly updatedAtMs: number;
  readonly collateralMint: string;
  readonly ledger: DigestLedger | null;
  readonly prices: DigestPrices;
  readonly phoenix: readonly PhoenixDigest[];
}): PortfolioDigest {
  const { ledger, prices, collateralMint, startAtMs, endAtMs, updatedAtMs } = input;
  const completions = input.phoenix.map(({ completed }) => completed);
  const completedPerps = completions.length === 0 || completions.some((completed) => completed === null) ? null : {
    count: completions.reduce((count, completed) => count + (completed?.count ?? 0), 0),
    netPnlUsdUnits: completions.some((completed) => completed?.netPnl === null)
      ? null : completions.reduce((pnl, completed) => pnl + (completed?.netPnl ?? 0n), 0n).toString(),
  };
  const base = { startAtMs, endAtMs, updatedAtMs, completedPerps };
  if (ledger === null) return {
    ...base, coverage: 'unavailable', usesCoinGeckoPrices: false,
    performanceUsdUnits: null, moneyInUsdUnits: null, moneyOutUsdUnits: null, drivers: [],
  };

  const mints = new Set([...ledger.start.keys(), ...ledger.end.keys(),
    ...ledger.entries.flatMap((entry) => [...entry.effects.keys(), ...entry.external.keys()])]);
  if (ledger.entries.some(({ fee, rent }) => fee !== 0n || rent !== 0n)) mints.add(NATIVE_SOL_MINT);
  const unresolved = new Set<string>();
  for (const { kind, effects, external, fee } of ledger.entries) {
    if (kind !== 'unknown') continue;
    for (const mint of new Set([...effects.keys(), ...external.keys()])) {
      const actual = effects.get(mint);
      const transfer = external.get(mint);
      const networkFee = mint === NATIVE_SOL_MINT ? fee : 0n;
      // One unexplained asset does not invalidate another asset's independently reconciled transfer.
      if ((actual?.units ?? 0n) !== (transfer?.units ?? 0n) - networkFee ||
          (actual !== undefined && transfer !== undefined && actual.decimals !== transfer.decimals)) {
        unresolved.add(mint);
      }
    }
  }
  const parts: DigestDriver[] = [];
  let spotOpening = 0n;
  let spotClosing = 0n;
  let spot = 0n;
  let moneyIn = 0n;
  let moneyOut = 0n;
  let verifiedAssets = 0;
  let deposits = 0n;
  let withdrawals = 0n;
  let phoenixFlowUsd = 0n;
  let usesCoinGeckoPrices = false;

  for (const mint of mints) {
    if (unresolved.has(mint)) continue;
    const openingQuantity = ledger.start.get(mint) ?? ZERO;
    const closingQuantity = ledger.end.get(mint) ?? ZERO;
    const opening = digestValue(prices, mint, openingQuantity, startAtMs);
    const closing = digestValue(prices, mint, closingQuantity, endAtMs);
    if (opening === null || closing === null) continue;
    let inflows = 0n;
    let outflows = 0n;
    let venueUnitsIn = 0n;
    let venueUnitsOut = 0n;
    let venueFlow = 0n;
    let fees = 0n;
    let rent = 0n;
    let complete = true;
    let usesMark = openingQuantity.units !== 0n || closingQuantity.units !== 0n;
    for (const entry of ledger.entries) {
      const flow = entry.external.get(mint);
      const flowAtMark = flow === undefined ? 0n : digestValue(prices, mint, flow, entry.atMs);
      const networkCost = mint === NATIVE_SOL_MINT ? valueSol(prices, entry.fee, entry.atMs) : 0n;
      const rentEffect = mint === NATIVE_SOL_MINT ? valueSol(prices, entry.rent, entry.atMs) : 0n;
      if (flowAtMark === null || networkCost === null || rentEffect === null) {
        complete = false;
        break;
      }
      usesMark ||= flow !== undefined && flow.units !== 0n;
      usesMark ||= mint === NATIVE_SOL_MINT && (entry.fee !== 0n || entry.rent !== 0n);
      if (entry.kind === 'phoenix' && flow !== undefined) {
        venueFlow += flowAtMark;
        if (flow.units < 0n) venueUnitsIn -= flow.units;
        else venueUnitsOut += flow.units;
      } else if (flowAtMark > 0n) inflows += flowAtMark;
      else outflows -= flowAtMark;
      fees -= networkCost;
      rent += rentEffect;
    }
    if (!complete) continue;
    usesCoinGeckoPrices ||= usesMark;

    const performance = closing - opening - (inflows - outflows + venueFlow);
    verifiedAssets += 1;
    spotOpening += opening;
    spotClosing += closing;
    spot += performance;
    moneyIn += inflows;
    moneyOut += outflows;
    deposits += venueUnitsIn;
    withdrawals += venueUnitsOut;
    phoenixFlowUsd += venueFlow;
    if (fees !== 0n) parts.push({ kind: 'fees', asset: mint, usdUnits: fees.toString() });
    if (rent !== 0n) parts.push({ kind: 'rent', asset: mint, usdUnits: rent.toString() });
    if (performance !== fees + rent) parts.push({ kind: 'spot', asset: mint, usdUnits: (performance - fees - rent).toString() });
  }

  let coverage: DigestCoverage = verifiedAssets < mints.size ? 'partial_spot' : 'spot_only';
  let performance: bigint | null = verifiedAssets === 0 && mints.size > 0 ? null : spot;
  let openingUsdUnits: string | null = null;
  let closingUsdUnits: string | null = null;
  if (coverage === 'spot_only' && input.phoenix.length > 0 && input.phoenix.every(({ equity }) => equity !== null)) {
    const equity = input.phoenix.reduce((total, report) => ({
      start: total.start + (report.equity?.start ?? 0n), end: total.end + (report.equity?.end ?? 0n),
      deposits: total.deposits + (report.equity?.deposits ?? 0n),
      withdrawals: total.withdrawals + (report.equity?.withdrawals ?? 0n),
    }), { start: 0n, end: 0n, deposits: 0n, withdrawals: 0n });
    const usd = (units: bigint, atMs: number) =>
      digestValue(prices, collateralMint, { units, decimals: 6 } satisfies DigestQuantity, atMs);
    const opening = usd(equity.start, startAtMs);
    const closing = usd(equity.end, endAtMs);
    if (opening !== null && closing !== null && deposits === equity.deposits && withdrawals === equity.withdrawals) {
      const phoenixChange = closing - opening + phoenixFlowUsd;
      const combinedOpening = spotOpening + opening;
      const combinedClosing = spotClosing + closing;
      const combinedPerformance = spot + phoenixChange;
      if (combinedClosing - combinedOpening - moneyIn + moneyOut === combinedPerformance) {
        coverage = 'complete';
        performance = combinedPerformance;
        openingUsdUnits = combinedOpening.toString();
        closingUsdUnits = combinedClosing.toString();
        usesCoinGeckoPrices ||= equity.start !== 0n || equity.end !== 0n;
        if (phoenixChange !== 0n) parts.push({ kind: 'phoenix', asset: 'Phoenix', usdUnits: phoenixChange.toString() });
      }
    }
  }
  return {
    ...base, coverage, openingUsdUnits, closingUsdUnits, usesCoinGeckoPrices, performanceUsdUnits: performance?.toString() ?? null,
    moneyInUsdUnits: coverage === 'partial_spot' ? null : moneyIn.toString(),
    moneyOutUsdUnits: coverage === 'partial_spot' ? null : moneyOut.toString(),
    drivers: parts.sort((left, right) => {
      const magnitude = (row: DigestDriver) => BigInt(row.usdUnits.replace('-', ''));
      return magnitude(left) > magnitude(right) ? -1 : magnitude(left) < magnitude(right) ? 1 : 0;
    }).slice(0, 3),
  };
}
