export function collateralShortfall(
  required: bigint,
  available: bigint,
): bigint {
  return required > available ? required - available : 0n;
}

export function fundingRequiredSol(
  feeLamports: bigint,
  rentLamports: bigint,
): bigint {
  return feeLamports + rentLamports;
}
