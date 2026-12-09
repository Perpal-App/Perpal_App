type ActivityKind = 'perps' | 'swap';

const revisions = new Map<string, number>();
const listeners = new Set<() => void>();
const MAX_SCOPES = 16;
let lastRevision = 0;

export function publishConfirmedPortfolioActivity(account: string, kind: ActivityKind): void {
  const key = `${kind}:${account}`;
  const revision = Math.max(Date.now(), lastRevision + 1);
  lastRevision = revision;
  revisions.delete(key);
  revisions.set(key, revision);
  const oldest = revisions.keys().next().value;
  if (revisions.size > MAX_SCOPES && oldest !== undefined) revisions.delete(oldest);
  for (const listener of listeners) listener();
}

export function readConfirmedPortfolioActivity(account: string | null, kind: ActivityKind): number {
  return account === null ? 0 : revisions.get(`${kind}:${account}`) ?? 0;
}

export function subscribeConfirmedPortfolioActivity(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
