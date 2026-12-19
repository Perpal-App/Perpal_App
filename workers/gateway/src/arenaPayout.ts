import { base58, base64 } from '@scure/base';
import { PublicKey, Transaction } from '@solana/web3.js';
import { Buffer } from 'buffer';

import { accounts, actionPayoutIx, ata, fundingTx, payoutIx, profile, tag } from '../../../src/integrations/perps-arena/instructions';
import { FUNDING_FEE, hasShortfall, SETTLEMENT_FEE, stakeUnits } from '../../../src/integrations/perps-arena/funds';
import { ChainDelay, readStake, type ArenaChain, type Score } from './arenaChain';
import type { ArenaDeals, Deal, Payment } from './arenaDeals';

type TokenRow = { accountIndex: number; mint: string; uiTokenAmount: { amount: string } };
type Instruction = { programIdIndex: number; accounts: number[]; data: string };
type Confirmed = {
  slot: number; transaction: { signatures: string[]; message: {
    accountKeys: string[];
    instructions: Instruction[];
  } };
  meta: {
    loadedAddresses?: { writable: string[]; readonly: string[] };
    innerInstructions?: { index: number; instructions: Instruction[] }[] | null;
    err: unknown; fee: number; logMessages: string[]; postTokenBalances: TokenRow[]; preTokenBalances: TokenRow[] };
};

export function verifyReceipt(d: Deal, sig: string, tx: Confirmed): { payment: Payment; score: Score } {
  const { meta, transaction, slot } = tx;
  const { accountKeys, instructions } = transaction.message;
  if (!meta || meta.err !== null || !Number.isSafeInteger(slot) || slot <= 0 ||
      transaction.signatures[0] !== sig) throw Error('Unconfirmed payout.');
  const keys = [...accountKeys, ...meta.loadedAddresses?.writable ?? [], ...meta.loadedAddresses?.readonly ?? []];
  const matches = (ix: Instruction, expected: ReturnType<typeof payoutIx>, direct: boolean) =>
    keys[ix.programIdIndex] === profile.program && ix.data === base58.encode(expected.data) &&
    ix.accounts.length === expected.keys.length &&
    expected.keys.every((k,i) => (direct && i === 0) || k.pubkey.toBase58() === keys[ix.accounts[i]!]);
  const direct = payoutIx(d.id, d.quote!);
  const callback = actionPayoutIx(d.id, d.quote!);
  const standalone = instructions.some(ix => matches(ix, direct, true));
  const magic = meta.innerInstructions?.some(group => {
    const outer = instructions[group.index];
    return outer && keys[outer.programIdIndex] === profile.protocol.delegation &&
      group.instructions.some(ix => matches(ix, callback, false));
  });
  if ((!standalone && !magic) || (d.attempt?.signature === sig &&
      (!standalone || keys[0] !== profile.recorder || meta.fee !== SETTLEMENT_FEE))) {
    throw Error('Unconfirmed payout.');
  }
  // Ignore data emitted by other programs in the same transaction, including nested CPIs.
  const stack: string[] = [];
  const receipts: string[] = [];
  for (const line of meta.logMessages) {
    const invoke = /^Program (\w+) invoke \[\d+\]$/.exec(line);
    if (invoke) stack.push(invoke[1]!);
    else if (/^Program \w+ (success|failed:)/.test(line)) stack.pop();
    else if (line.startsWith('Program data: ') && stack.at(-1) === profile.program &&
        ((standalone && stack.length === 1) ||
          (magic && stack.length === 2 && stack[0] === profile.protocol.delegation))) {
      const data = base64.decode(line.slice(14));
      if (tag('event:Paid').every((b,i) => data[i] === b) &&
          accounts(d.id).round.every((b,i) => data[i + 8] === b)) receipts.push(line);
    }
  }
  if (receipts.length !== 1 || stack.length) throw Error('Missing receipt.');
  const bytes = base64.decode(receipts[0]!.slice(14));
  const fields = new DataView(bytes.buffer, bytes.byteOffset);
  const { round, pot } = accounts(d.id);
  const outcome = bytes[24]!;
  if (bytes.length !== 73 || !tag('event:Paid').every((b,i) => bytes[i] === b) ||
      !round.every((b,i) => bytes[8+i] === b) || outcome < 1 || outcome > 4 ||
      meta.postTokenBalances.some(t => t.accountIndex === keys.indexOf(pot.toBase58()))) {
    throw Error('Wrong receipt.');
  }
  const amount = stakeUnits(d.amount);
  const escrow = meta.preTokenBalances.find(t => t.accountIndex === keys.indexOf(pot.toBase58()));
  if (escrow?.mint !== profile.usdc || BigInt(escrow.uiTokenAmount.amount) < amount * 2n) {
    throw Error('Invalid escrow.');
  }
  // A commit can win the race with a timeout refund. Recover from the consumed escrow.
  const score: Score = d.score?.outcome === outcome ? d.score : {
    outcome, reason: outcome === 4 ? 3 : 4, start: 0, ended: 0, slot: 0, prices: [],
    players: [0,1].map(i => ({
      equity: String(fields.getBigUint64(41 + i * 8, true)), entries: 0, sequence: 0,
      entry: null, pending: null, side: null,
    })),
  };
  const returned = fields.getBigUint64(57, true);
  const gross = fields.getBigUint64(65, true);
  const costs: string[] = [];
  const amounts = d.pair.map((p, i) => {
    const index = keys.indexOf(ata(new PublicKey(p.wallet)).toBase58());
    const before = meta.preTokenBalances.find(t => t.accountIndex === index && t.mint === profile.usdc);
    const after = meta.postTokenBalances.find(t => t.accountIndex === index && t.mint === profile.usdc);
    const due = fields.getBigUint64(25 + i * 8, true);
    const expected = outcome >= 3 ? amount : outcome === i + 1 ? amount * 2n : 0n;
    if (index < 0 || !before || !after || due !== expected ||
        String(fields.getBigUint64(41 + i * 8, true)) !== score.players[i]!.equity ||
        BigInt(after.uiTokenAmount.amount) - BigInt(before.uiTokenAmount.amount) < due) {
      throw Error('Payout not verified.');
    }
    const cost = i === 0 ? gross - gross / 2n - (returned - returned / 2n) : gross / 2n - returned / 2n;
    costs.push(String(cost < 0n ? 0n : cost));
    return String(due);
  });
  return { score, payment: { amounts, costs, balances: [null,null], slot } };
}

function nextBalanceRead(expires: number, balances: NonNullable<Deal['balances']>) {
  const deadline = expires * 1_000;
  const next = Date.now() + (balances.gaps.some(hasShortfall) ? 5_000 : 12_000);
  return next >= deadline - 3_000 ? deadline : next;
}

export class ArenaPayout {
  constructor(private readonly deals: ArenaDeals, private readonly chain: ArenaChain) {}

  private async fee(tx: Transaction, required: number) {
    const fee = await this.chain.rpc<{ value: number | null }>(false, 'getFeeForMessage', [
      base64.encode(tx.serializeMessage()), { commitment: 'confirmed' },
    ]);
    if (fee.value !== required) throw new ChainDelay('Solana fee check');
  }

  async quote(d: Deal) {
    const [block, genesis, balances] = await Promise.all([
      this.chain.latest(false), this.chain.rpc<string>(false, 'getGenesisHash', []),
      this.chain.stakeBalances(d.pair, d.amount), this.chain.latest(true),
    ]);
    if (genesis !== profile.genesis) throw new ChainDelay('network check');
    const q = {
      pair: d.pair, index: 0 as const, expires: Math.floor(Date.now() / 1_000) + 55,
      height: block.lastValidBlockHeight, blockhash: block.blockhash,
    };
    await this.fee(fundingTx(d.id, d.amount, q), FUNDING_FEE);
    this.deals.update(d.id, d.revision, live => {
      if (live.phase !== 'preparing') return;
      live.quote = q;
      live.phase = 'review';
      live.balances = balances;
      live.retry = nextBalanceRead(q.expires, balances);
      live.issue = null;
    });
  }

  async review(d: Deal) {
    const q = d.quote!;
    if (Date.now() >= q.expires * 1_000) return this.deals.refreshQuote(d, Date.now());
    const balances = await this.chain.stakeBalances(d.pair, d.amount, d.balances?.slot);
    this.deals.update(d.id, d.revision, live => {
      // The final signature can arrive while the RPC read is in flight.
      if (live.phase !== 'review' || live.quote?.blockhash !== q.blockhash) return;
      live.balances = balances;
      live.retry = nextBalanceRead(q.expires, balances);
    });
  }

  async broadcast(d: Deal) {
    const q = d.quote!;
    const vault = accounts(d.id).stake;
    const { value: [locked] } = await this.chain.read(false, [vault]);
    if (locked) {
      const funded = readStake(d.id, locked, q, stakeUnits(d.amount));
      this.deals.update(d.id, d.revision, live => {
        live.phase = 'delegating';
        live.funded = funded;
        live.signatures = [null,null];
        live.issue = null;
        live.retry = 0;
      });
      return;
    }
    if (Date.now() >= q.expires * 1_000) {
      // A phone timeout cannot prove absence. Pin the final escrow read to a slot
      // past the blockhash lifetime, even if the RPC provider changes between calls.
      const { absoluteSlot, blockHeight } = await this.chain.rpc<{ absoluteSlot: number; blockHeight: number }>(
        false, 'getEpochInfo', [{ commitment: 'finalized' }],
      );
      if (!Number.isSafeInteger(absoluteSlot) || absoluteSlot < 1 ||
          !Number.isSafeInteger(blockHeight) || blockHeight <= q.height) return;
      const last = await this.chain.read(false, [vault], absoluteSlot, 'finalized');
      if (!Number.isSafeInteger(last.context.slot) || last.context.slot < absoluteSlot ||
          last.value.length !== 1 || last.value[0] !== null) return;
      this.deals.refreshQuote(d, Date.now());
      return;
    }
    const tx = fundingTx(d.id, d.amount, q);
    d.pair.forEach((player,i) => tx.addSignature(new PublicKey(player.wallet), Buffer.from(base64.decode(d.signatures[i]!))));
    await this.chain.send(false, tx);
  }

  async settle(d: Deal) {
    const stake = accounts(d.id).stake;
    if (!d.attempt) {
      const block = await this.chain.latest(false);
      const tx = this.chain.tx(payoutIx(d.id, d.quote!), block.blockhash);
      await this.fee(tx, SETTLEMENT_FEE);
      const attempt = { signature: base58.encode(tx.signature!), hash: block.blockhash, height: block.lastValidBlockHeight };
      this.deals.update(d.id, d.revision, live => { live.attempt = attempt; });
      // Persist the exact attempt before the network can observe it.
      await this.chain.send(false, tx);
      return;
    }
    const { signature, hash, height } = d.attempt;
    const landed = await this.chain.rpc<Confirmed | null>(false, 'getTransaction', [
      signature, { commitment: 'confirmed', encoding: 'json', maxSupportedTransactionVersion: 0 },
    ]);
    if (landed && !landed.meta?.err) {
      this.confirm(d, signature, landed);
      return;
    }
    if (!(await this.chain.read(false, [stake])).value[0]) {
      return this.recover(d);
    }
    if (landed?.meta?.err || await this.chain.rpc<number>(false,'getBlockHeight',[{ commitment: 'finalized' }]) > height) {
      this.deals.update(d.id, d.revision, live => { live.attempt = null; live.retry = Date.now() + 5_000; });
      return;
    }
    const tx = this.chain.tx(payoutIx(d.id, d.quote!), hash);
    if (base58.encode(tx.signature!) !== signature) throw Error('Changed transaction.');
    await this.chain.send(false, tx);
  }

  private confirm(d: Deal, signature: string, tx: Confirmed) {
    const { score, payment } = verifyReceipt(d, signature, tx);
    this.deals.update(d.id, d.revision, live => {
      live.phase = 'refresh';
      live.score = score;
      live.payment = payment;
      live.returned = true;
      live.retry = 0;
      live.issue = null;
    });
  }

  async recover(d: Deal) {
    // Permissionless recovery may have paid first. Locate the matching event, never pay twice.
    const history = await this.chain.rpc<{ signature: string; err: unknown }[]>(false, 'getSignaturesForAddress', [
      accounts(d.id).stake.toBase58(), { limit: 8, commitment: 'confirmed' },
    ]);
    for (const entry of history) {
      if (entry.err) continue;
      const receipt = await this.chain.rpc<Confirmed | null>(false, 'getTransaction', [
        entry.signature, { commitment: 'confirmed', encoding: 'json', maxSupportedTransactionVersion: 0 },
      ]);
      if (!receipt?.meta?.logMessages.some(line => line.includes('Instruction: Payout'))) continue;
      try { this.confirm(d, entry.signature, receipt); return; }
      catch { continue; }
    }
    throw Error('Receipt not indexed.');
  }

  async refresh(d: Deal) {
    const balances = await Promise.all(d.pair.map(p => this.chain.wallet(p, d.payment!.slot)));
    this.deals.update(d.id, d.revision, live => {
      live.payment!.balances = balances;
      live.phase = 'paid';
      live.issue = null;
    });
  }
}
