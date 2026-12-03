import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

/** Earlier builds can still settle these operations. Keep their checkpoints intact. */
export async function hasPendingLegacyPrivateTransfer(
  mainWalletAddress: string,
  tradingWalletAddress: string,
): Promise<boolean> {
  const [fundingPending, exitPending] = await Promise.all([
    isPending('perpal.umbra.private-funding.v1.', 'mainWalletAddress', mainWalletAddress, [1, 2]),
    isPending('perpal.umbra.private-exit.v1.', 'sourceWalletAddress', tradingWalletAddress, [1]),
  ]);
  return fundingPending || exitPending;
}

async function isPending(
  prefix: string,
  ownerField: 'mainWalletAddress' | 'sourceWalletAddress',
  owner: string,
  versions: readonly number[],
): Promise<boolean> {
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, owner);
  const value = await SecureStore.getItemAsync(prefix + digest);
  if (value === null) return false;

  try {
    const record = JSON.parse(value);
    return record?.phase !== 'complete' || record[ownerField] !== owner ||
      !versions.includes(record.version);
  } catch {
    return true;
  }
}
