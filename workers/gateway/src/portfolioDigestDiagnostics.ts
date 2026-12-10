const ARCHIVE_FAILURES = new Set([
  'Invalid provider data.', 'Invalid provider list.', 'Invalid provider integer.', 'Invalid provider amount.',
  'Invalid provider mint.', 'Invalid token decimals.', 'Inconsistent token decimals.', 'Invalid portfolio provider response.',
  'Unexpected token account.', 'Wallet snapshot is behind the report.', 'Invalid transaction signature.',
  'Unknown wallet balance source.', 'Invalid wallet history cursor.', 'Wallet history exceeded the report window budget.',
  'Wallet history cannot be reconciled.', 'Wallet balance deltas do not reconcile.', 'Incomplete transaction balances.',
  'Missing transaction token account.', 'Missing transaction token owner.', 'Token account ownership changed.',
  'Missing token program.',
]);

export class ArchiveRpcError extends Error {
  constructor(readonly method: string, readonly status: number | null, readonly rpcCode: number | null) {
    super('Wallet archive is unavailable.');
  }
}

export function digestArchiveFailure(cause: unknown): Record<string, unknown> {
  if (cause instanceof ArchiveRpcError) return { method: cause.method, status: cause.status, rpcCode: cause.rpcCode };
  const known = cause instanceof Error && ARCHIVE_FAILURES.has(cause.message);
  return { reason: known ? cause.message : cause instanceof Error && cause.name === 'TimeoutError' ? 'timeout' : 'archive_failed' };
}
