/** Protocol identifiers used by both transaction validation and activity decoding. */
export const JUPITER_SWAP_PROGRAM_ID = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
export const LIGHTHOUSE_PROGRAM_ID = 'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95';

// Single-account read-only assertions of the immutable mainnet Lighthouse program.
const lighthouseAssertions = new Set([2, 3, 5, 6, 7, 8, 9, 10]);

export function isReadOnlyLighthouseAssertion(data: Uint8Array): boolean {
  return data.length >= 3 && data[0] !== undefined && lighthouseAssertions.has(data[0]);
}
