import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, base64 } from '@scure/base';
import { PublicKey, Transaction, type TransactionInstruction } from '@solana/web3.js';
import { Buffer } from 'buffer';

import { accounts, ata, profile, tag } from '../../../src/integrations/perps-arena/instructions';
import { stakeGap, type Pair, type Participant, type Quote, type StakeGap } from '../../../src/integrations/perps-arena/funds';
import type { GameView, Move } from '../../../src/integrations/perps-arena/game';

export type Block = { blockhash: string; lastValidBlockHeight: number };
export type BinaryAccount = { owner: string; data: [string, string]; lamports: number };
type AccountResponse = { context: { slot: number }; value: (BinaryAccount | null)[] };
export type Deployment = { recorder: string; token: string; expiresAt: number; program: string; network: string };

export class ChainDelay extends Error {
  constructor(readonly stage: string) { super('Retrying devnet operation.'); }
}

export function verifyDeployment(secret: string): Deployment {
  const d = JSON.parse(secret) as Deployment;
  const raw = base64.decode(d.recorder);
  if (d.network !== 'devnet' || d.program !== profile.program || !d.token ||
      raw.length !== 64 || !Number.isSafeInteger(d.expiresAt) ||
      base58.encode(ed25519.getPublicKey(raw.subarray(0, 32))) !== profile.recorder) throw Error('Invalid recorder.');
  return d;
}

export class ArenaChain {
  private readonly providers: { name: string; url: URL }[] = [];
  private preferred = 0;

  constructor(private readonly deployment: Deployment, helius?: string, alchemy?: string) {
    if (helius) {
      const url = new URL(profile.workerRpc);
      url.searchParams.set('api-key', helius);
      this.providers.push({ name: 'Helius', url });
    }
    if (alchemy) {
      const url = new URL(profile.alchemyRpc);
      url.pathname += encodeURIComponent(alchemy);
      this.providers.push({ name: 'Alchemy', url });
    }
    if (!this.providers.length) this.providers.push({ name: 'Solana', url: new URL(profile.rpc) });
  }

  async rpc<T>(rollup: boolean, method: string, params: unknown[]): Promise<T> {
    if (rollup) {
      if (this.deployment.expiresAt <= Date.now()) throw new ChainDelay('PER session expired');
      const target = new URL(profile.tee);
      target.searchParams.set('token', this.deployment.token);
      return this.request<T>(target, 'PER', method, params);
    }
    const index = this.preferred;
    const provider = this.providers[index]!;
    try {
      return await this.request<T>(provider.url, provider.name, method, params);
    } catch (e) {
      if (this.providers.length === 1 || !(e instanceof ChainDelay) ||
          !(e.stage.includes('HTTP ') || e.stage === provider.name + ' ' + method)) throw e;
      this.preferred = 1 - index;
      const next = this.providers[this.preferred]!;
      return this.request<T>(next.url, next.name, method, params);
    }
  }

  private async request<T>(target: URL, name: string, method: string, params: unknown[]): Promise<T> {
    const stage = name + ' ' + method;
    const response = await fetch(target, {
      method: 'POST', headers: { 'content-type': 'application/json' }, redirect: 'manual',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(3_500),
    }).catch(() => { throw new ChainDelay(stage); });
    if (!response.ok) throw new ChainDelay(stage + ' HTTP ' + response.status);
    const reader = response.body?.getReader();
    if (!reader) throw Error('No response.');
    const decoder = new TextDecoder();
    let text = '';
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      text += decoder.decode(part.value, { stream: true });
      if (text.length > 80_000) {
        await reader.cancel();
        throw Error('Oversize response.');
      }
    }
    const result = JSON.parse(text + decoder.decode());
    if (result.id !== 1 || result.error || result.result === undefined) {
      const code = result.error?.code;
      const custom = result.error?.data?.err?.InstructionError?.[1]?.Custom;
      throw new ChainDelay(stage + (Number.isInteger(code) ? ' ' + code : '') +
        (Number.isInteger(custom) ? ' program ' + custom : ''));
    }
    return result.result as T;
  }

  async latest(er: boolean) {
    const data = await this.rpc<{ value: Block }>(er, 'getLatestBlockhash', [{ commitment: 'confirmed' }]);
    if ((!er && !Number.isSafeInteger(data.value.lastValidBlockHeight)) || base58.decode(data.value.blockhash).length !== 32) {
      throw new ChainDelay(er ? 'PER blockhash' : 'Solana blockhash');
    }
    return data.value;
  }

  async read(
    er: boolean, keys: PublicKey[], minimum = 0, commitment: 'confirmed' | 'finalized' = 'confirmed',
  ): Promise<AccountResponse> {
    if (er && keys.length === 1) {
      const single = await this.rpc<{ context: { slot: number }; value: BinaryAccount | null }>(
        true, 'getAccountInfo', [keys[0]!.toBase58(), { commitment: 'confirmed', encoding: 'base64' }],
      );
      return { context: single.context, value: [single.value] };
    }
    return this.rpc<AccountResponse>(er, 'getMultipleAccounts', [
      keys.map(k => k.toBase58()), { commitment, encoding: 'base64', ...(minimum ? { minContextSlot: minimum } : {}) },
    ]);
  }

  sign(tx: Transaction) {
    if (tx.feePayer?.toBase58() !== profile.recorder || tx.instructions.length !== 1 ||
        tx.instructions[0]!.programId.toBase58() !== profile.program) throw Error('Unrecognized instruction.');
    const seed = base64.decode(this.deployment.recorder);
    try {
      const signature = ed25519.sign(tx.serializeMessage(), seed.subarray(0, 32));
      tx.addSignature(tx.feePayer, Buffer.from(signature));
      return tx;
    } finally { seed.fill(0); }
  }

  tx(ix: TransactionInstruction, blockhash: string) {
    return this.sign(new Transaction({ feePayer: new PublicKey(profile.recorder), recentBlockhash: blockhash }).add(ix));
  }

  async send(er: boolean, tx: Transaction) {
    // Serialization verifies every signature, including both players on a stake.
    const raw = base64.encode(tx.serialize({ requireAllSignatures: true, verifySignatures: true }));
    const signature = await this.rpc<string>(er, 'sendTransaction', [
      raw, { encoding: 'base64', preflightCommitment: 'confirmed', skipPreflight: false, maxRetries: 2 },
    ]);
    if (!tx.signature || base58.encode(tx.signature) !== signature) throw Error('Invalid submission.');
    return signature;
  }

  /** One devnet snapshot for both players. Store deficits only, never the opponent's balance. */
  async stakeBalances(pair: Pair, amount: string, minimum = 0) {
    const keys = pair.flatMap(p => {
      const key = new PublicKey(p.wallet);
      return [key, ata(key)];
    });
    const { context, value } = await this.read(false, keys, minimum);
    if (!Number.isSafeInteger(context.slot) || context.slot < Math.max(1, minimum) || value.length !== 4) {
      throw new ChainDelay('devnet balances');
    }
    const gap = (index: 0 | 1): StakeGap => {
      const wallet = value[index * 2];
      const token = value[index * 2 + 1];
      const lamports = wallet === null ? 0 : wallet?.lamports;
      if (lamports === undefined || !Number.isSafeInteger(lamports) || lamports < 0 || token === undefined) {
        throw new ChainDelay('devnet balances');
      }
      const usdc = token === null ? 0n : walletUnits(pair[index], token);
      return stakeGap(amount, index, usdc, BigInt(lamports));
    };
    const gaps: [StakeGap, StakeGap] = [gap(0), gap(1)];
    return { slot: context.slot, gaps };
  }

  async wallet(person: Participant, slot: number) {
    const key = new PublicKey(person.wallet);
    const { value: [wallet, token], context } = await this.read(false, [key, ata(key)], slot);
    if (context.slot < slot || !wallet || !Number.isSafeInteger(wallet.lamports) || !token ||
        token.owner !== profile.protocol.token) throw Error('Waiting for wallet.');
    return { usdc: String(walletUnits(person, token)), lamports: String(wallet.lamports) };
  }
}

function walletUnits(person: Participant, token: BinaryAccount): bigint {
  if (token.owner !== profile.protocol.token || token.data[1] !== 'base64') throw Error('Wrong account.');
  const bytes = base64.decode(token.data[0]);
  if (bytes.length !== 165 || base58.encode(bytes.slice(0, 32)) !== profile.usdc ||
      base58.encode(bytes.slice(32, 64)) !== person.wallet) throw Error('Wrong account.');
  return new DataView(bytes.buffer, bytes.byteOffset).getBigUint64(64, true);
}

function bytesOf(account: BinaryAccount, name: string, id: string, size: number, legacySize?: number) {
  const bytes = base64.decode(account.data[0]);
  if (account.owner !== profile.program || (bytes.length !== size && bytes.length !== legacySize) ||
      !tag('account:' + name).every((b, i) => b === bytes[i]) ||
      !accounts(id).round.every((b, i) => b === bytes[i + 8])) throw Error('Wrong match account.');
  return bytes;
}

export function readStake(id: string, account: BinaryAccount, quote: Quote, amount: bigint) {
  const bytes = bytesOf(account, 'Stake', id, 113);
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  if (base58.encode(bytes.slice(24, 56)) !== quote.pair[0].wallet ||
      base58.encode(bytes.slice(56, 88)) !== quote.pair[1].wallet || view.getBigUint64(88, true) !== amount ||
      bytes[112] !== 1) throw Error('Unverified stake.');
  return Number(view.getBigInt64(96, true)) * 1_000;
}

export type Score = {
  start: number; ended: number; outcome: number; reason: number; slot: number; prices: string[];
  players: Pick<GameView, 'side' | 'equity' | 'entry' | 'entries' | 'sequence' | 'pending' | 'exposure' | 'atStart'>[];
};

export function readBoard(id: string, account: BinaryAccount, quote: Quote, funded: number): Score {
  const bytes = bytesOf(account, 'Board', id, 480, 460);
  const v = new DataView(bytes.buffer, bytes.byteOffset);
  const numberAt = (p: number) => Number(v.getBigUint64(p, true));
  if (base58.encode(bytes.slice(24,56)) !== profile.recorder ||
      base58.encode(bytes.slice(56,88)) !== quote.pair[0].key ||
      base58.encode(bytes.slice(88,120)) !== quote.pair[1].key ||
      numberAt(120) * 1_000 !== funded || bytes[456]! > 31 || bytes[457]! > 4) throw Error('Invalid game.');
  const moves: (Move | null)[] = [null, 'long', 'short', 'close', 'reverse'];
  return {
    start: numberAt(128) * 1_000, ended: numberAt(136) * 1_000, slot: numberAt(144),
    outcome: bytes[457]!, reason: bytes[458]!,
    prices: Array.from({ length: bytes[456]! }, (_, i) => String(v.getBigUint64(152 + 8 * i, true))),
    players: [400, 428].map((offset, i) => ({
      // A reserved boundary (u8::MAX) means PER has accepted a pre-round entry.
      ...(bytes[469 + 10 * i] === 255 && bytes[offset + 27] ? { atStart: true } : {}),
      ...(bytes.length === 480 && bytes[offset + 24] ? {
        exposure: { margin: String(v.getBigUint64(460 + 10 * i, true)), leverage: bytes[468 + 10 * i]! },
      } : {}),
      equity: String(v.getBigUint64(offset + 8, true)),
      entry: bytes[offset + 24] ? String(v.getBigUint64(offset + 16, true)) : null,
      side: bytes[offset + 24] === 1 ? 'long' : bytes[offset + 24] === 2 ? 'short' : null,
      entries: bytes[offset + 25]!, sequence: bytes[offset + 26]!, pending: moves[bytes[offset + 27]!] ?? null,
    })),
  };
}
