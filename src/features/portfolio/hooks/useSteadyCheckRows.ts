import { useState } from 'react';

import type { SwapCheckRow } from '@/features/portfolio/components/swapCheckRows';

type Held = { readonly key: string; readonly signature: string; readonly rows: ReadonlyMap<string, SwapCheckRow> };
const EMPTY: Held = { key: '', signature: '', rows: new Map() };

/**
 * The swap check's rows, steady through a quote refresh.
 *
 * Each refresh drops the quote for the length of a request, and without this every row built on it fell
 * back to a placeholder (or, for the swap-back estimate, vanished) and then came back: the panel flickered
 * and changed height every few seconds. For the same request (`key`: the pair and the amount), a row that
 * is waiting again shows its last figure until the new one lands, and while `holding` (a refresh is in
 * flight) a row that dropped out keeps its place. A new pair or amount starts clean.
 */
export function useSteadyCheckRows(rows: readonly SwapCheckRow[], key: string, holding: boolean): readonly SwapCheckRow[] {
  const [held, setHeld] = useState<Held>(EMPTY);
  const live = rows.filter((row) => row.value !== null);
  const signature = `${key}|${live.map(rowSignature).join('|')}`;
  // State set during render, React's pattern for keeping a previous render's information.
  if (signature !== held.signature && (live.length > 0 || held.key !== key)) {
    const next = new Map(held.key === key ? held.rows : []);
    for (const row of live) next.set(row.id, row);
    setHeld({ key, signature, rows: next });
  }
  const memory = held.key === key ? held.rows : EMPTY.rows;
  if (memory.size === 0) return rows;
  const steady = rows.map((row) => row.value === null ? memory.get(row.id) ?? row : row);
  if (!holding) return steady;
  const present = new Set(rows.map((row) => row.id));
  for (const [id, row] of memory) if (!present.has(id)) steady.push(row);
  return steady;
}

function rowSignature(row: SwapCheckRow): string {
  return [row.id, row.label, row.value, row.tone].join('\u0001');
}

