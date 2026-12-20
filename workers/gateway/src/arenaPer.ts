import profiles from '../../../programs/perps-arena/profiles.json';
import { bytesToHex } from '../../../src/integrations/api/gatewayProtocol';
import type { ArenaNetwork } from '../../../src/integrations/perps-arena/protocol';
import { sha256Hex } from './requestAuth';

type Binding = {
  network: ArenaNetwork;
  program: string;
  session: string;
  permission: string;
  token: string;
  expiresAt: number;
  recorder: string;
};

function bindingFor(network: ArenaNetwork, secret: string): Binding {
  const binding: Binding = JSON.parse(secret);
  if (binding.network !== network || !profiles[network].program || binding.program !== profiles[network].program ||
      !Number.isSafeInteger(binding.expiresAt) || binding.expiresAt <= Date.now() ||
      !binding.token || !binding.session || !binding.permission || !binding.recorder) {
    throw new Error('Arena session unavailable');
  }
  return binding;
}

async function rpc(binding: Binding, method: string, params: unknown[]): Promise<unknown> {
  const url = new URL(profiles[binding.network].tee);
  url.searchParams.set('token', binding.token);
  const response = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    redirect: 'manual', signal: AbortSignal.timeout(2_500),
  });
  if (!response.ok) throw new Error('TEE unavailable');
  const text = await response.text();
  if (text.length > 12_288) throw new Error('Invalid TEE response');
  const envelope = JSON.parse(text);
  if (envelope?.id !== 1 || envelope.error || envelope.result === undefined) throw new Error('TEE rejected request');
  return envelope.result;
}

type Batch = { first: number; last: number; sequence: number; previous: string; digest: string };

// The relay signs only the fixed record instruction for its own unfunded PDA.
// A confirmed account read, never a send acknowledgement, advances the durable checkpoint.
async function publish(binding: Binding, batch: Batch) {
  const { Keypair, PublicKey, Transaction, TransactionInstruction } = await import('@solana/web3.js');
  const { Buffer } = await import('buffer');
  const programId = new PublicKey(binding.program);
  const signer = Keypair.fromSecretKey(Buffer.from(binding.recorder, 'base64'));
  const [session] = PublicKey.findProgramAddressSync([Buffer.from('arena-v1'), signer.publicKey.toBytes()], programId);
  if (session.toBase58() !== binding.session) throw new Error('Invalid session');
  const account = await rpc(binding, 'getAccountInfo', [
    binding.session, { encoding: 'base64', commitment: 'confirmed' },
  ]) as { value: { owner: string; data: [string, string] } | null };
  if (account.value?.owner !== binding.program || account.value.data[1] !== 'base64') throw new Error('Unknown owner');
  const data = Buffer.from(account.value.data[0], 'base64');
  if (data.length !== 81 || data[40] !== 1 ||
      bytesToHex(data.subarray(8, 40)) !== bytesToHex(signer.publicKey.toBytes()) ||
      bytesToHex(data.subarray(0, 8)) !== (await sha256Hex('account:Session')).slice(0, 16)) {
    throw new Error('Invalid private record');
  }
  const current = new DataView(data.buffer, data.byteOffset, data.length).getBigUint64(41, true);
  const digest = bytesToHex(data.subarray(49));
  if (current === BigInt(batch.sequence) && digest === batch.digest) return true;
  if (current + 1n !== BigInt(batch.sequence) || digest !== batch.previous) throw new Error('Sequence mismatch');
  const recent = await rpc(binding, 'getLatestBlockhash', [{ commitment: 'confirmed' }]) as { value: { blockhash: string } };
  const bytes = Buffer.alloc(48);
  bytes.set(Buffer.from((await sha256Hex('global:record')).slice(0, 16), 'hex'));
  new DataView(bytes.buffer, bytes.byteOffset, bytes.length).setBigUint64(8, BigInt(batch.sequence), true);
  bytes.set(Buffer.from(batch.digest, 'hex'), 16);
  const tx = new Transaction({ feePayer: signer.publicKey, recentBlockhash: recent.value.blockhash });
  tx.add(new TransactionInstruction({
    programId, data: bytes,
    keys: [
      { pubkey: signer.publicKey, isSigner: true, isWritable: true },
      { pubkey: session, isSigner: false, isWritable: true },
      { pubkey: new PublicKey(binding.permission), isSigner: false, isWritable: false },
    ],
  }));
  tx.sign(signer);
  await rpc(binding, 'sendTransaction', [
    tx.serialize().toString('base64'), { encoding: 'base64', preflightCommitment: 'confirmed' },
  ]);
  return false;
}

export class ArenaJournal {
  private readonly sql: SqlStorage;
  private retries = 0;
  private retryAt = 0;

  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly network: ArenaNetwork,
    private readonly secret: string,
  ) {
    bindingFor(network, secret);
    this.sql = storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS events(
        id INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT NOT NULL, event TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS event_room ON events(room);
      CREATE TABLE IF NOT EXISTS checkpoint(
        id INTEGER PRIMARY KEY CHECK(id=1), sequence INTEGER NOT NULL, digest TEXT NOT NULL, batch TEXT
      );
    `);
    this.sql.exec('INSERT OR IGNORE INTO checkpoint VALUES (1, 0, ?, NULL)', '0'.repeat(64));
  }

  append(room: string, state: string) {
    // Salt the private transcript. No position, device identifier or stake leaves the game server.
    this.sql.exec('INSERT INTO events(room, event) VALUES (?, ?)', room, crypto.randomUUID() + state);
  }

  pending(room?: string) {
    return room ? this.sql.exec('SELECT 1 FROM events WHERE room = ? LIMIT 1', room).toArray().length > 0
      : this.sql.exec('SELECT 1 FROM events LIMIT 1').toArray().length > 0;
  }

  canStart() {
    // Keep space for active rounds to finish if the TEE is temporarily offline.
    return this.sql.exec('SELECT 1 FROM events LIMIT 1 OFFSET 2047').toArray().length === 0;
  }

  nextWake(now: number) {
    return Math.max(now + 1_000, this.retryAt);
  }

  async flush() {
    if (this.retryAt > Date.now() || !this.pending()) return;
    try {
      const binding = bindingFor(this.network, this.secret);
      const checkpoint = this.sql.exec<{ sequence: number; digest: string; batch: string | null }>(
        'SELECT sequence, digest, batch FROM checkpoint WHERE id = 1',
      ).one();
      let batch: Batch;
      if (checkpoint.batch) {
        batch = JSON.parse(checkpoint.batch);
      } else {
        const rows = this.sql.exec<{ id: number; room: string; event: string }>(
          'SELECT id,room,event FROM events ORDER BY id LIMIT 64',
        ).toArray();
        const sequence = checkpoint.sequence + 1;
        const previous = checkpoint.digest;
        const digest = await sha256Hex(JSON.stringify([this.network, sequence, previous, rows]));
        batch = { first: rows[0]!.id, last: rows[rows.length - 1]!.id, digest, sequence, previous };
        this.sql.exec('UPDATE checkpoint SET batch = ? WHERE id = 1', JSON.stringify(batch));
      }
      if (await publish(binding, batch)) {
        this.storage.transactionSync(() => {
          this.sql.exec('UPDATE checkpoint SET sequence = ?, digest = ?, batch = NULL WHERE id = 1',
            batch.sequence, batch.digest);
          this.sql.exec('DELETE FROM events WHERE id BETWEEN ? AND ?', batch.first, batch.last);
        });
      }
      this.retries = 0;
    } catch {
      this.retries = Math.min(this.retries + 1, 6);
      this.retryAt = Date.now() + 500 * 2 ** this.retries + Math.random() * 300;
    }
  }
}
