import { createMMKV, type MMKV } from 'react-native-mmkv';
import { privateIdentifier } from '@/storage/privateIdentifier';

/**
 * The name the person chose for themselves, per account, on this device.
 *
 * A display preference, not identity: it is never sent anywhere and never authorises anything. Keyed by a
 * private digest of the account (the Privy user or the connected wallet), so no account identifier is
 * stored, and switching accounts never shows the last person's name.
 *
 * Reads are served from an in-memory snapshot per account, filled once from MMKV, so
 * `useSyncExternalStore` gets the same value back on every render and nothing is parsed in render twice.
 */
export const PROFILE_NAME_MAX_LENGTH = 32;

const listeners = new Set<() => void>();
const snapshots = new Map<string, string | null>();
let storage: MMKV | null = null;

function getStorage(): MMKV {
  storage ??= createMMKV({ id: 'perpal.profile-name.v1', compareBeforeSet: true, recoveryStrategy: 'discard-on-error' });
  return storage;
}

function nameKey(account: string): string {
  return 'name.' + privateIdentifier('profile-name', account);
}

/** Trimmed, inner runs of spaces collapsed, cut to the cap. Empty when nothing is left. */
export function normalizeProfileName(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, PROFILE_NAME_MAX_LENGTH).trim();
}

export function readProfileName(account: string | null): string | null {
  if (account === null) return null;
  const cached = snapshots.get(account);
  if (cached !== undefined) return cached;
  const stored = normalizeProfileName(getStorage().getString(nameKey(account)) ?? '');
  const value = stored.length > 0 ? stored : null;
  snapshots.set(account, value);
  return value;
}

/** Saves the name for this account; an empty name clears it, so the provider's name shows again. */
export function saveProfileName(account: string, value: string): void {
  const name = normalizeProfileName(value);
  if (name.length > 0) getStorage().set(nameKey(account), name);
  else getStorage().remove(nameKey(account));
  snapshots.set(account, name.length > 0 ? name : null);
  for (const listener of listeners) listener();
}

export function subscribeProfileName(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
