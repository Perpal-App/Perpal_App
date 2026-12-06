import { DISCRIMINANTS, EMBER_PROGRAM_ADDRESS, ExchangeKeysSchema } from '@ellipsis-labs/rise';
import { ed25519 } from '@noble/curves/ed25519.js';
import { base64 } from '@scure/base';
import { Keypair, PublicKey, VersionedTransaction } from '@solana/web3.js';

import { buildFlightOnboardingInstruction } from '../../../src/integrations/perps/phoenix/phoenixFlightInstruction';
import type { PhoenixFlightConfig } from '../../../src/integrations/perps/phoenix/phoenixFlightProtocol';
import type { WorkerEnv } from './env';
import { errorResponse, JSON_HEADERS } from './gatewayResponses';
import { readJsonBody } from './http';

const REQUIRED_FLIGHT_BINDINGS = [
  'PHOENIX_FLIGHT_API_ORIGIN',
  'PHOENIX_FLIGHT_BUILDER_AUTHORITY',
  'PHOENIX_FLIGHT_ONBOARDER_KEYPAIR',
] as const;

export async function handlePhoenixFlightRequest(input: {
  readonly env: WorkerEnv;
  readonly payload: unknown;
  readonly sign: boolean;
  readonly traceId: string;
}): Promise<Response> {
  let configuration: ReturnType<typeof resolveConfiguration>;
  try {
    configuration = resolveConfiguration(input.env);
  } catch {
    const missingBindings = REQUIRED_FLIGHT_BINDINGS.filter((name) => !input.env[name]?.trim());
    console.warn('[Perpal Phoenix Flight]', JSON.stringify({
      event: 'configuration_unavailable',
      traceId: input.traceId,
      reason: missingBindings.length === 0 ? 'invalid_bindings' : 'missing_bindings',
      missingBindings,
    }));
    return errorResponse(503, 'phoenix_flight_unconfigured', 'First trades are unavailable.', input.traceId);
  }

  const { config, keypair, origin } = configuration;
  const record = input.payload as Record<string, unknown> | null;
  if (!input.sign) {
    if (record === null || typeof record !== 'object' || Array.isArray(record) || Object.keys(record).length !== 0) {
      return errorResponse(400, 'phoenix_flight_invalid', 'Invalid Flight request.', input.traceId);
    }
    return json(config);
  }

  if (typeof record?.transaction !== 'string' || record.transaction.length > 1644 ||
      !Number.isSafeInteger(record.expiresAtMs) || Number(record.expiresAtMs) <= Date.now() ||
      Number(record.expiresAtMs) > Date.now() + 35_000 || Object.keys(record).length !== 2) {
    return errorResponse(400, 'phoenix_flight_invalid', 'Invalid Flight transaction.', input.traceId);
  }

  try {
    const transaction = VersionedTransaction.deserialize(base64.decode(record.transaction));
    const message = transaction.message;
    const [payer, cosigner] = message.staticAccountKeys;
    const owner = payer?.toBase58();
    if (transaction.version !== 0 || owner === undefined || cosigner?.toBase58() !== config.onboarderAddress ||
        owner === config.onboarderAddress || owner === config.builderAuthority ||
        message.header.numRequiredSignatures !== 2 || message.header.numReadonlySignedAccounts !== 1 ||
        transaction.signatures.length !== 2 || transaction.signatures[1]?.some((byte) => byte !== 0) !== false ||
        !ed25519.verify(transaction.signatures[0]!, message.serialize(), payer!.toBytes()) ||
        !message.addressTableLookups.every((table) => config.lookupTables.includes(table.accountKey.toBase58()))) {
      throw new Error('Invalid signing authority.');
    }

    const upstream = await fetch(new URL('/v1/view/exchange/keys', origin), {
      signal: AbortSignal.timeout(4_000), redirect: 'manual',
    });
    const body = upstream.ok ? await readJsonBody(upstream, 32 * 1024) : null;
    if (!body?.ok) throw new Error('Phoenix metadata unavailable.');
    const keys = ExchangeKeysSchema.parse(body.payload);
    const onboard = await buildFlightOnboardingInstruction(config, owner, keys);
    const allowed = new Set([
      onboard.accounts[1]!.address, EMBER_PROGRAM_ADDRESS, '11111111111111111111111111111111',
      'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
      'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
      'ComputeBudget111111111111111111111111111111',
    ]);

    const remaining = message.compiledInstructions.filter((ix) =>
      message.staticAccountKeys[ix.programIdIndex]?.toBase58() !== 'ComputeBudget111111111111111111111111111111');
    const [setup, ...trade] = remaining;
    const order = trade.at(-1);
    const prefix = (data: Uint8Array, expected: Uint8Array | undefined) =>
      expected !== undefined && data.length >= expected.length && expected.every((byte, index) => byte === data[index]);
    const program = onboard.accounts[1]!.address;
    if (setup === undefined || order === undefined ||
        message.staticAccountKeys[setup.programIdIndex]?.toBase58() !== onboard.programAddress ||
        setup.accountKeyIndexes.length !== onboard.accounts.length ||
        setup.data.length !== onboard.data.length || !setup.data.every((byte, index) => byte === onboard.data[index]) ||
        setup.accountKeyIndexes.some((index, offset) => {
          const expected = onboard.accounts[offset]!;
          return message.staticAccountKeys[index]?.toBase58() !== expected.address ||
            ((expected.role === 1 || expected.role === 3) && !message.isAccountWritable(index));
        }) ||
        message.compiledInstructions.some((ix) => ix !== setup &&
          (!allowed.has(message.staticAccountKeys[ix.programIdIndex]?.toBase58() ?? '') || ix.accountKeyIndexes.includes(1))) ||
        message.staticAccountKeys[order.programIdIndex]?.toBase58() !== program ||
        !(prefix(order.data, DISCRIMINANTS.PLACE_MARKET_ORDER) || prefix(order.data, DISCRIMINANTS.PLACE_LIMIT_ORDER)) ||
        !trade.some((ix) => message.staticAccountKeys[ix.programIdIndex]?.toBase58() === program &&
          prefix(ix.data, DISCRIMINANTS.DEPOSIT_FUNDS)) ||
        Date.now() >= Number(record.expiresAtMs)) {
      throw new Error('The onboarding signature is outside its allowed instruction.');
    }

    transaction.sign([keypair]);
    return json({ transaction: base64.encode(transaction.serialize()) });
  } catch {
    return errorResponse(422, 'phoenix_flight_rejected', 'Flight could not verify the trade.', input.traceId);
  }
}

function resolveConfiguration(env: WorkerEnv) {
  const key = JSON.parse(env.PHOENIX_FLIGHT_ONBOARDER_KEYPAIR ?? 'null') as unknown;
  if (!Array.isArray(key) || key.length !== 64 || key.some((byte) => !Number.isInteger(byte) || byte < 0 || byte > 255)) {
    throw new Error('Onboarder not configured.');
  }
  const keypair = Keypair.fromSecretKey(Uint8Array.from(key));
  const origin = new URL(env.PHOENIX_FLIGHT_API_ORIGIN ?? '');
  if (origin.protocol !== 'https:' || origin.username !== '' || origin.password !== '' ||
      origin.pathname !== '/' || origin.search !== '' || origin.hash !== '') throw new Error('Invalid Phoenix origin.');
  const builderAuthority = new PublicKey(env.PHOENIX_FLIGHT_BUILDER_AUTHORITY?.trim() ?? '').toBase58();
  const onboarderAddress = keypair.publicKey.toBase58();
  const lookupTables = (env.PHOENIX_FLIGHT_LOOKUP_TABLES ?? '').split(',').map((entry) => entry.trim())
    .filter(Boolean).map((entry) => new PublicKey(entry).toBase58());
  if (builderAuthority === onboarderAddress || lookupTables.length > 4 ||
      new Set(lookupTables).size !== lookupTables.length) throw new Error('Invalid Flight configuration.');
  return { config: { builderAuthority, onboarderAddress, lookupTables } satisfies PhoenixFlightConfig, keypair, origin };
}

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), { headers: { ...JSON_HEADERS, 'cache-control': 'no-store' } });
}
