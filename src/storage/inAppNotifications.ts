import { createMMKV, type MMKV } from 'react-native-mmkv';
import { friendlyNotificationMessage } from '@/storage/notificationText';

import { recordClientTelemetry } from '@/integrations/observability/clientTelemetry';
import { showAppToast, TOAST_MESSAGE_LIMIT } from '@/storage/appToast';
import { privateIdentifier } from '@/storage/privateIdentifier';

export type InAppNotificationKind = 'trade' | 'funding' | 'withdrawal' | 'wallet' | 'price-alert' | 'arena';
export type InAppNotificationStatus =
  | 'accepted'
  | 'cancelled'
  | 'confirmed'
  | 'failed'
  | 'filled'
  | 'info'
  | 'liquidated'
  | 'settled'
  | 'submitted';

export type InAppNotificationCorrelation = {
  readonly namespace:
    | 'phoenix-balance'
    | 'phoenix-order'
    | 'phoenix-trade'
    | 'solana-transaction'
    | 'wallet-operation';
  /** Used transiently to derive a digest. The source value is never persisted. */
  readonly value: string;
};

export type InAppNotification = {
  readonly createdAtMs: number;
  readonly id: string;
  readonly kind: InAppNotificationKind;
  readonly message: string;
  readonly outcome: 'success' | 'error' | 'info';
  /** Digests only. Raw signatures, addresses, request IDs, and provider IDs are never stored. */
  readonly correlationKeys: readonly string[];
  /**
   * When the reader acknowledged this, or null while it is still unread.
   *
   * A timestamp rather than a boolean, and stored per item rather than as a single
   * "last read at" watermark. A watermark is smaller but it cannot express reading one
   * event and leaving the one above it unread, which is exactly what a per-row action is
   * for. The value itself is not shown anywhere yet; it exists so that ordering by when
   * something was acknowledged stays possible without another migration.
   */
  readonly readAtMs: number | null;
  readonly status: InAppNotificationStatus;
  readonly title: string;
  /**
   * The figure the event moved, for the row (`0.60 USDC`), and the tickers involved, in order (paid
   * then received for a swap), for their logos. Display text only; absent on older events.
   */
  readonly amount?: string;
  readonly tokens?: readonly string[];
  /** The trade a trade event is about, for its details; absent on older and non-trade events. */
  readonly trade?: InAppNotificationTrade;
  readonly version: 2;
};

/** A trade event's market, and when known its side, whether it opened or closed, and its price. */
export type InAppNotificationTrade = {
  readonly symbol: string;
  readonly side?: 'long' | 'short';
  readonly action?: 'open' | 'close';
  /** Display text, `$64,210.5`. */
  readonly price?: string;
  /** The margin the trade put up, display text (`$0.12`); absent on a close. */
  readonly collateral?: string;
  /** The multiple it was placed at. */
  readonly leverage?: number;
};

export type InAppNotificationInput = Omit<
  InAppNotification,
  'correlationKeys' | 'createdAtMs' | 'id' | 'readAtMs' | 'status' | 'version'
> & {
  readonly correlations?: readonly InAppNotificationCorrelation[];
  /** Capture before starting asynchronous work; stale identity leases are rejected. */
  readonly scopeToken: InAppNotificationScopeToken | null;
  readonly status?: InAppNotificationStatus;
  /**
   * The one line the toast shows ("Sent 0.5 SOL"). The notification keeps its title and message for
   * the bell panel; the toast only says what happened. Without one, the toast takes the message or
   * the title, whichever fits on its one line.
   */
  readonly toast?: string;
};

export type InAppNotificationScope = {
  readonly network: 'mainnet';
  readonly ownerAddress: string;
};

declare const inAppNotificationScopeToken: unique symbol;
export type InAppNotificationScopeToken = string & {
  readonly [inAppNotificationScopeToken]: true;
};

const LEGACY_KEY = 'activity.v1';
const LEGACY_MIGRATION_KEY = 'activity.v1.quarantined';
const KEY_PREFIX = 'activity.v2.';
const MAX_ITEMS = 40;
const listeners = new Set<() => void>();
let storage: MMKV | null = null;
let activeKey: string | null = null;
let snapshot: readonly InAppNotification[] = [];
let sequence = 0;

function getStorage(): MMKV {
  storage ??= createMMKV({
    id: 'perpal.notifications.v1',
    compareBeforeSet: true,
    recoveryStrategy: 'discard-on-error',
  });
  return storage;
}

/**
 * How long a submitted event may stay pending before it is shown as not having landed. A Solana
 * transaction that has not confirmed by then has expired with its blockhash; showing it as still pending
 * would be the screen promising something that will not happen.
 */
export const NOTIFICATION_PENDING_LIMIT_MS = 5 * 60_000;

/** Submitted (or, for a wallet event, accepted) and older than the pending limit. */
export function isStalePending(item: InAppNotification, nowMs: number): boolean {
  return item.status === 'submitted' && nowMs - item.createdAtMs >= NOTIFICATION_PENDING_LIMIT_MS;
}

export function readInAppNotifications(): readonly InAppNotification[] {
  return snapshot;
}

/**
 * The trading account's own plumbing: USDC moved into it for a trade, the automatic return to the wallet,
 * balance and funding-payment updates. Recorded, but never shown on its own in the bell or the history:
 * the trade it serves is the event the reader cares about. Everything else (trades, swaps, sends,
 * receives, wallet deposits, setup and recovery) is shown. Matched by title so events stored before this
 * rule are covered too.
 */
const PERPS_PLUMBING_TITLES: ReadonlySet<string> = new Set([
  'Phoenix deposit credited',
  'Phoenix deposit failed',
  'Trading deposit confirmed',
  'Trading funds available',
  'Trading withdrawal settled',
  'Trading balance updated',
  'Funding payment settled',
  'Back in wallet',
  'Return to wallet failed',
]);

export function isPerpsPlumbing(item: Pick<InAppNotification, 'kind' | 'title'>): boolean {
  return item.kind !== 'trade' && item.kind !== 'wallet' && PERPS_PLUMBING_TITLES.has(item.title);
}

let visibleSource: readonly InAppNotification[] | null = null;
let visibleView: readonly InAppNotification[] = [];

/**
 * What the bell lists and counts: every event but the trading account's plumbing (`isPerpsPlumbing`).
 * The same array comes back until the store changes, so it is safe as a `useSyncExternalStore` snapshot.
 */
export function readVisibleNotifications(): readonly InAppNotification[] {
  if (visibleSource !== snapshot) {
    visibleSource = snapshot;
    visibleView = snapshot.filter((item) => !isPerpsPlumbing(item));
  }
  return visibleView;
}

/** Returns an opaque lease for the currently active wallet/network scope. */
export function captureInAppNotificationScope(): InAppNotificationScopeToken | null {
  return activeKey as InAppNotificationScopeToken | null;
}

/**
 * Atomically swaps the visible and persisted notification log to one owner and network.
 *
 * The legacy log had no owner identity, so assigning it to whichever user signs in first would
 * leak another account's activity. It is quarantined (removed) rather than guessed into a scope.
 */
export function setInAppNotificationScope(scope: InAppNotificationScope | null): void {
  quarantineLegacyLog();
  const nextKey = scope === null
    ? null
    : `${KEY_PREFIX}${privateIdentifier('notification-scope', `${scope.network}:${scope.ownerAddress}`)}`;
  if (nextKey === activeKey) return;

  activeKey = nextKey;
  snapshot = nextKey === null ? [] : readScopedSnapshot(nextKey);
  emitChange();
}

function readScopedSnapshot(key: string): readonly InAppNotification[] {
  try {
    const value = getStorage().getString(key);
    return value === undefined ? [] : parse(JSON.parse(value) as unknown);
  } catch {
    return [];
  }
}

export function subscribeInAppNotifications(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function importPriceAlertNotifications(scope: InAppNotificationScopeToken | null, items: readonly InAppNotification[]): void {
  if (scope === null || scope !== activeKey || items.length === 0) return;
  const existing = new Set(snapshot.map((item) => item.id));
  commit([...items.filter((item) => !existing.has(item.id)), ...snapshot]
    .sort((a, b) => b.createdAtMs - a.createdAtMs).slice(0, MAX_ITEMS));
}

export function publishInAppNotification(input: InAppNotificationInput): void {
  // Capturing the active scope after an await is unsafe: the wallet may have changed. Requiring
  // the caller's pre-operation lease prevents an old request from writing or toasting in the new
  // account. A null lease is deliberately rejected because there is no owner to receive it.
  if (input.scopeToken === null || input.scopeToken !== activeKey) return;

  const correlationKeys = [...new Set((input.correlations ?? [])
    .filter((item) => item.value.length > 0)
    .map((item) => `${item.namespace}:${privateIdentifier(item.namespace, item.value)}`))];
  const trade = parseTrade(input.trade);
  const normalized = {
    kind: input.kind,
    // Diagnostics (URLs, HTTP statuses) never reach the panel or the toast: one readable reason instead.
    message: friendlyNotificationMessage(input.message).slice(0, 160),
    outcome: input.outcome,
    correlationKeys,
    status: input.status ?? defaultStatus(input.outcome),
    title: input.title.slice(0, 80),
    ...(input.amount === undefined ? {} : { amount: input.amount.slice(0, 32) }),
    ...(input.tokens === undefined ? {} : { tokens: input.tokens.slice(0, 2).map((token) => token.slice(0, 12)) }),
    ...(trade === null ? {} : { trade }),
  };
  const toast = { outcome: normalized.outcome, message: toastLine(input.toast, normalized.message, normalized.title) };
  const traceId = correlationKeys[0]?.slice(correlationKeys[0].indexOf(':') + 1);
  recordClientTelemetry({
    durationMs: 0,
    operation: `notification.${normalized.kind}.${normalized.outcome}.${normalized.status}`,
    outcome: normalized.outcome === 'error' ? 'error' : 'ok',
    ...(traceId === undefined ? {} : { traceId }),
  });

  const now = Date.now();
  const current = readInAppNotifications();
  const latest = current[0];
  const correlatedIndex = correlationKeys.length === 0
    ? -1
    : current.findIndex((item) => overlaps(item.correlationKeys, correlationKeys));

  if (correlatedIndex >= 0) {
    const existing = current[correlatedIndex];
    if (
      existing === undefined ||
      (existing.status !== 'failed' && statusRank(normalized.status) < statusRank(existing.status))
    ) return;
    if (
      existing.status === normalized.status &&
      existing.outcome === normalized.outcome &&
      existing.title === normalized.title &&
      existing.message === normalized.message
    ) return;
    const replacement: InAppNotification = {
      ...existing,
      ...normalized,
      correlationKeys: [...new Set([...existing.correlationKeys, ...correlationKeys])],
      createdAtMs: now,
      readAtMs: null,
      version: 2,
    };
    commit([replacement, ...current.filter((_, index) => index !== correlatedIndex)]);
    // The same event reported again (the recovery poll confirming a send this screen already
    // announced) updates the record quietly: one toast per change of state, never two in a row.
    if (existing.status !== normalized.status || existing.outcome !== normalized.outcome) showAppToast(toast);
    return;
  }

  if (
    latest?.title === normalized.title &&
    latest.message === normalized.message &&
    now - latest.createdAtMs < 5_000
  ) return;

  const next: InAppNotification = {
    ...normalized,
    createdAtMs: now,
    id: `${now}-${sequence++}`,
    readAtMs: null,
    version: 2 as const,
  };
  commit([next, ...current].slice(0, MAX_ITEMS));
  showAppToast(toast);
}

/** The toast's one line: the explicit one, else the message or title that fits (`TOAST_MESSAGE_LIMIT`). */
function toastLine(explicit: string | undefined, message: string, title: string): string {
  if (explicit !== undefined) return explicit;
  if (message.length <= TOAST_MESSAGE_LIMIT) return message;
  return title;
}

export function readInAppNotificationStatus(
  correlation: InAppNotificationCorrelation,
): InAppNotificationStatus | null {
  if (activeKey === null || correlation.value.length === 0) return null;
  const key = `${correlation.namespace}:${privateIdentifier(correlation.namespace, correlation.value)}`;
  return readInAppNotifications().find((item) => item.correlationKeys.includes(key))?.status ?? null;
}

/**
 * Acknowledges one event.
 *
 * Bails when the event is already read or missing, and that bail matters: `useSyncExternalStore`
 * re-renders on any snapshot that is not reference-equal to the last one, so committing an
 * identical list would re-render every subscriber for nothing.
 */
export function markInAppNotificationRead(id: string): void {
  const current = readInAppNotifications();
  if (!current.some((item) => item.id === id && item.readAtMs === null)) return;

  const now = Date.now();
  commit(current.map((item) => (
    item.id === id && item.readAtMs === null ? { ...item, readAtMs: now } : item
  )));
}

/** Removes an event the reader has already read (a swipe on its row). Unread events stay. */
export function removeInAppNotification(id: string): void {
  const current = readInAppNotifications();
  if (!current.some((item) => item.id === id && item.readAtMs !== null)) return;
  commit(current.filter((item) => item.id !== id));
}
/** Acknowledges everything unread, under one timestamp so the batch stays identifiable. */
export function markAllInAppNotificationsRead(): void {
  const current = readInAppNotifications();
  if (!current.some((item) => item.readAtMs === null)) return;

  const now = Date.now();
  commit(current.map((item) => (
    item.readAtMs === null ? { ...item, readAtMs: now } : item
  )));
}

/** How many events are still unacknowledged, which is what the bell's badge counts. */
export function countUnreadInAppNotifications(
  items: readonly InAppNotification[],
): number {
  return items.reduce((total, item) => (item.readAtMs === null ? total + 1 : total), 0);
}

/**
 * Replaces the snapshot, persists it, and wakes every subscriber.
 *
 * The in-memory snapshot is swapped before the disk write and the write may fail on its own: an
 * acknowledgement is a direct response to a tap, so the UI has to move now, and a read flag that
 * survives the session but not a restart is a far smaller failure than a button that does nothing.
 */
function commit(next: readonly InAppNotification[]): void {
  snapshot = next;

  try {
    if (activeKey !== null) getStorage().set(activeKey, JSON.stringify(next));
  } catch {
    // Kept in memory for this session; see above.
  }

  emitChange();
}

function parse(value: unknown): readonly InAppNotification[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return [];
    const item = entry as Record<string, unknown>;
    if (
      typeof item.id !== 'string' ||
      typeof item.title !== 'string' ||
      item.title.length === 0 ||
      item.title.length > 80 ||
      typeof item.message !== 'string' ||
      item.message.length === 0 ||
      item.message.length > 160 ||
      typeof item.createdAtMs !== 'number' ||
      !Number.isFinite(item.createdAtMs) ||
      item.version !== 2 ||
      !['trade', 'funding', 'withdrawal', 'wallet', 'price-alert', 'arena'].includes(String(item.kind)) ||
      !['success', 'error', 'info'].includes(String(item.outcome)) ||
      !validStatus(item.status) ||
      !validCorrelationKeys(item.correlationKeys)
    ) return [];
    return [{
      correlationKeys: item.correlationKeys,
      createdAtMs: item.createdAtMs,
      id: item.id,
      kind: item.kind as InAppNotification['kind'],
      message: item.message,
      outcome: item.outcome as InAppNotification['outcome'],
      // Absent on anything written before read state existed, so a missing or unusable value
      // reads as unread rather than rejecting the record. Treating legacy events as unread is
      // the safe direction: the reader can clear them in one tap, whereas defaulting them to
      // read would silently bury events they never saw.
      readAtMs: typeof item.readAtMs === 'number' && Number.isFinite(item.readAtMs)
        ? item.readAtMs
        : null,
      status: item.status,
      title: item.title,
      ...(typeof item.amount === 'string' && item.amount.length > 0 && item.amount.length <= 32 ? { amount: item.amount } : {}),
      ...(Array.isArray(item.tokens) && item.tokens.length <= 2 && item.tokens.every((token) => typeof token === 'string' && token.length > 0 && token.length <= 12)
        ? { tokens: item.tokens as readonly string[] } : {}),
      ...(storedTrade(item.trade)),
      version: 2 as const,
    }];
  }).slice(0, MAX_ITEMS);
}

/** A stored trade, kept only when every field it carries is the shape and size it should be. */
function parseTrade(value: unknown): InAppNotificationTrade | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  const text = (field: unknown, max: number) => typeof field === 'string' && field.length > 0 && field.length <= max;
  if (!text(row.symbol, 16)) return null;
  if (row.side !== undefined && row.side !== 'long' && row.side !== 'short') return null;
  if (row.action !== undefined && row.action !== 'open' && row.action !== 'close') return null;
  if (row.price !== undefined && !text(row.price, 24)) return null;
  if (row.collateral !== undefined && !text(row.collateral, 24)) return null;
  if (row.leverage !== undefined && !(Number.isInteger(row.leverage) && (row.leverage as number) >= 1 && (row.leverage as number) <= 1000)) {
    return null;
  }
  return {
    symbol: row.symbol as string,
    ...(row.side === undefined ? {} : { side: row.side as 'long' | 'short' }),
    ...(row.action === undefined ? {} : { action: row.action as 'open' | 'close' }),
    ...(row.price === undefined ? {} : { price: row.price as string }),
    ...(row.collateral === undefined ? {} : { collateral: row.collateral as string }),
    ...(row.leverage === undefined ? {} : { leverage: row.leverage as number }),
  };
}

function storedTrade(value: unknown): { readonly trade?: InAppNotificationTrade } {
  const trade = parseTrade(value);
  return trade === null ? {} : { trade };
}

function defaultStatus(outcome: InAppNotification['outcome']): InAppNotificationStatus {
  return outcome === 'error' ? 'failed' : outcome === 'success' ? 'confirmed' : 'info';
}

function validStatus(value: unknown): value is InAppNotificationStatus {
  return [
    'accepted', 'cancelled', 'confirmed', 'failed', 'filled', 'info',
    'liquidated', 'settled', 'submitted',
  ].includes(String(value));
}

function validCorrelationKeys(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.length <= 8 && value.every((entry) => (
    typeof entry === 'string' &&
    /^(?:phoenix-(?:balance|order|trade)|solana-transaction|wallet-operation):[0-9a-f]{64}$/u
      .test(entry)
  ));
}

function statusRank(status: InAppNotificationStatus): number {
  switch (status) {
    case 'submitted': return 1;
    case 'accepted': return 2;
    case 'info': return 3;
    case 'confirmed': return 4;
    case 'filled': return 5;
    case 'cancelled':
    case 'failed':
    case 'liquidated':
    case 'settled': return 6;
  }
}

function overlaps(left: readonly string[], right: readonly string[]): boolean {
  return left.some((key) => right.includes(key));
}

function emitChange(): void {
  for (const listener of listeners) listener();
}

function quarantineLegacyLog(): void {
  try {
    const owner = getStorage();
    if (owner.getBoolean(LEGACY_MIGRATION_KEY) === true) return;
    owner.remove(LEGACY_KEY);
    owner.set(LEGACY_MIGRATION_KEY, true);
  } catch {
    // Retried on the next scope activation. The unscoped data is never exposed in the meantime.
  }
}
