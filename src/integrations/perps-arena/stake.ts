import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, base64 } from '@scure/base';
import { PublicKey, Transaction } from '@solana/web3.js';

import type { TradingSession } from '@/wallet/trading/TradingSessionContext';
import { GatewayError } from '@/integrations/api/gatewayClient';

import { fundingTx, profile, ata } from './instructions';
import { FUNDING_FEE, hasShortfall, stakeReserve, stakeUnits, type Participant } from './funds';
import type { ArenaLobby, ArenaRequest } from './protocol';

async function devRpc<T>(method: string, params: unknown[], signal: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal.aborted) cancel();
  signal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, 6_000);
  try {
    const res = await fetch(profile.rpc, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      signal: controller.signal, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    if (!res.ok) throw new Error('Devnet unavailable.');
    const reply = await res.json();
    if (reply.id !== 1 || reply.error || reply.result === undefined) throw Error('Devnet unavailable.');
    return reply.result as T;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}

type Value<T> = { value: T };
type Balances = ({ lamports: number; data: [string,string] } | null)[];
type Sim = Value<{ err: unknown; accounts: Balances | null }>;

function reject(code: string): never { throw new GatewayError('Stake approval stopped.', 400, code); }

export async function approveStake(
  session: TradingSession, person: Participant, lobby: ArenaLobby | null, id: string, revision: number,
  signal: AbortSignal,
): Promise<ArenaRequest> {
  const seat = lobby?.seat;
  const f = seat?.funding;
  const q = f?.quote;
  if (lobby?.network !== 'devnet' || seat?.phase !== 'paired' || seat.id !== id || seat.agreed ||
      revision !== seat.revision || !q || f.phase !== 'review') return reject('arena_changed');
  if (!f.readiness || hasShortfall(f.readiness) || !f.readiness.opponentReady) {
    return reject('arena_balances');
  }
  const me = q.pair[q.index];
  const other = q.pair[q.index === 0 ? 1 : 0];
  const expiry = q.expires * 1_000;
  const current = () => {
    if (Date.now() >= expiry - 2_000) reject('arena_quote_expired');
    if (signal.aborted || expiry > Date.now() + 75_000 ||
        me.wallet !== session.mainWalletAddress || me.key !== person.key ||
        person.wallet !== me.wallet) reject('arena_changed');
  };
  current();
  const tx = fundingTx(id, seat.stake, q);
  const wallet = new PublicKey(me.wallet);
  const token = ata(wallet);
  const message = tx.serializeMessage();
  const raw = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
  const rpc = <T>(method: string, params: unknown[]) => devRpc<T>(method, params, signal);
  const config = { commitment: 'confirmed' };
  const [genesis, fee, height, balances, simulation] = await Promise.all([
    rpc<string>('getGenesisHash', []),
    rpc<Value<number>>('getFeeForMessage', [base64.encode(message), config]),
    rpc<number>('getBlockHeight', [config]),
    rpc<Value<Balances>>('getMultipleAccounts', [[me.wallet, token.toBase58()], { ...config, encoding: 'base64' }])
      .then(result => result.value),
    rpc<Sim>('simulateTransaction', [base64.encode(raw), {
      ...config, encoding: 'base64', sigVerify: false, replaceRecentBlockhash: false,
      accounts: { encoding: 'base64', addresses: [me.wallet, token.toBase58()] },
    }]),
  ]).catch(() => reject('arena_rpc'));
  if (genesis !== profile.genesis || fee.value !== FUNDING_FEE || !Number.isSafeInteger(height) ||
      height > q.height - 4 || q.height > height + 165) return reject('arena_changed');
  const minimum = stakeReserve(q.index);
  if (!balances[0] || balances[0].lamports < minimum) return reject('arena_sol');
  const units = (account: Balances[number]) => {
    if (!account?.data || account.data[1] !== 'base64') return 0n;
    const bytes = base64.decode(account.data[0]);
    if (bytes.length !== 165 || base58.encode(bytes.slice(0,32)) !== profile.usdc ||
        base58.encode(bytes.slice(32,64)) !== me.wallet) return 0n;
    return new DataView(bytes.buffer, bytes.byteOffset).getBigUint64(64,true);
  };
  const before = units(balances[1] ?? null);
  if (before < stakeUnits(seat.stake)) return reject('arena_usdc');
  const after = simulation.value.accounts;
  if (simulation.value.err || !after?.[0] || !after[1] ||
      balances[0].lamports - after[0].lamports > minimum ||
      before - units(after[1]) !== stakeUnits(seat.stake)) return reject('arena_simulation');
  current();
  const signer = await session.phoenixSigner(other.wallet, q.index);
  const decoded = Transaction.from(raw);
  if (base58.encode(signer.publicKey) !== person.wallet || !decoded.serializeMessage().equals(message)) {
    return reject('arena_changed');
  }
  current();
  const signed = await signer.signTransaction(decoded, false, { signal, expiresAtMs: expiry })
    .catch(() => reject('arena_cancelled'));
  current();
  const signature = signed.signatures[q.index]?.signature;
  if (!signature || !signed.serializeMessage().equals(message) ||
      !ed25519.verify(signature, message, wallet.toBytes())) return reject('arena_changed');
  return { action: 'fund', id, revision, approval: { blockhash: q.blockhash, signature: base64.encode(signature) } };
}
