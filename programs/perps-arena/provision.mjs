import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import mb from '@magicblock-labs/ephemeral-rollups-sdk';
import nacl from 'tweetnacl';

const profiles = JSON.parse(await readFile(new URL('./profiles.json', import.meta.url), 'utf8'));
const [network, directory] = process.argv.slice(2);
const config = profiles[network];
if (!config?.program || !directory || !directory.startsWith('/')) throw new Error('Unconfigured Arena network');
const programId = new PublicKey(config.program);
const base = new Connection(config.rpc, 'confirmed');
const key = async name => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(
  await readFile(join(directory, name + '.json'), 'utf8'),
)));
const write = pubkey => ({ pubkey, isWritable: true, isSigner: false });
const read = pubkey => ({ ...write(pubkey), isWritable: false });
const sign = (pubkey, isWritable = false) => ({ pubkey, isWritable, isSigner: true });
const discriminator = tag => createHash('sha256').update(tag).digest().subarray(0, 8);
const instruction = (name, keys) => new TransactionInstruction({
  programId, keys, data: discriminator('global:' + name),
});
let phase = 'configuration';
function requireState(condition) {
  if (!condition) throw new Error('Invalid deployment state');
}

async function submit(rpc, signers, instructions) {
  const { blockhash, lastValidBlockHeight } = await rpc.getLatestBlockhash('confirmed');
  const tx = new Transaction({ blockhash, lastValidBlockHeight, feePayer: signers[0].publicKey });
  tx.add(...instructions);
  tx.sign(...signers);
  const signature = await rpc.sendRawTransaction(tx.serialize(), { preflightCommitment: 'confirmed', maxRetries: 2 });
  for (let attempt = 0; attempt < 45; attempt++) {
    await sleep(700);
    const { value: [status] } = await rpc.getSignatureStatuses([signature]);
    if (!status) continue;
    requireState(!status.err);
    if (['confirmed', 'finalized'].includes(status.confirmationStatus)) return;
  }
  throw new Error('Confirmation timed out');
}

async function provision() {
  const recorder = await key('recorder');
  const signer = recorder.publicKey;
  phase = 'TEE attestation';
  await mb.verifyTeeRpcIntegrity(config.tee);
  phase = 'TEE authentication';
  const { token, expiresAt } = await mb.getAuthToken(config.tee, signer, async message =>
    nacl.sign.detached(message, recorder.secretKey));
  const expiry = Number(expiresAt);
  const expiryMs = expiry < 10_000_000_000 ? expiry * 1_000 : expiry;
  requireState(Number.isSafeInteger(expiryMs) && expiryMs > Date.now());
  const er = new Connection(config.tee + '?token=' + encodeURIComponent(token), 'confirmed');
  phase = 'cluster and program verification';
  const genesis = await base.getGenesisHash();
  requireState(genesis === config.genesis);
  requireState((await base.getAccountInfo(programId))?.executable === true);
  async function setupPrivate(seed, account, init, delegate, seal) {
    const [session] = PublicKey.findProgramAddressSync([Buffer.from(seed), signer.toBuffer()], programId);
    const permission = mb.permissionPdaFromAccount(session);
    const deployed = await base.getAccountInfo(session);
    if (!deployed?.owner.equals(mb.DELEGATION_PROGRAM_ID)) {
      phase = 'base initialization and delegation';
      const payer = await key('deployer');
      requireState(!signer.equals(payer.publicKey));
      const payerMeta = sign(payer.publicKey, true);
      const system = read(SystemProgram.programId);
      const setup = [];
      if (!deployed) {
        setup.push(instruction(init, [payerMeta, sign(signer), write(session), system]));
      } else {
        requireState(deployed.owner.equals(programId) && deployed.data.subarray(8, 40).equals(signer.toBuffer()));
      }
      setup.push(instruction(delegate, [
        payerMeta, sign(signer),
        write(mb.delegateBufferPdaFromDelegatedAccountAndOwnerProgram(session, programId)),
        write(mb.delegationRecordPdaFromDelegatedAccount(session)),
        write(mb.delegationMetadataPdaFromDelegatedAccount(session)),
        write(session), read(programId), read(mb.DELEGATION_PROGRAM_ID), system,
      ]));
      await submit(base, [payer, recorder], setup);
    }
    phase = 'delegation propagation';
    const getSession = async () => {
      for (let attempt = 0; attempt < 25; attempt++) {
        const data = await er.getAccountInfo(session);
        if (data?.owner.equals(programId) && data.data.subarray(0, 8).equals(discriminator('account:' + account)) &&
            data.data.subarray(8, 40).equals(signer.toBuffer())) return data.data;
        await sleep(1_000);
      }
      throw new Error('Delegation timed out');
    };
    if ((await getSession())[40] !== 1) {
      phase = 'private permission creation';
      await submit(er, [recorder], [instruction(seal, [
        sign(signer, true), write(session), write(permission), write(mb.EPHEMERAL_VAULT_ID),
        read(mb.MAGIC_PROGRAM_ID), read(mb.PERMISSION_PROGRAM_ID),
      ])]);
    }
    phase = 'private permission verification';
    const acl = await er.getAccountInfo(permission);
    requireState((await getSession())[40] === 1 && acl?.owner.equals(mb.PERMISSION_PROGRAM_ID) &&
      acl.data.subarray(2, 34).equals(session.toBuffer()) && acl.data[34] === 1);
    return { session, permission };
  }

  const { session, permission } = await setupPrivate('arena-v1', 'Session', 'initialize', 'delegate', 'make_private');
  if (network === 'devnet') {
    await setupPrivate('arena-lobby-v1', 'Lobby', 'init_lobby', 'delegate_lobby', 'seal_lobby');
  }
  // Only the unfunded recorder and short-lived access token belong on the Worker.
  await writeFile(join(directory, 'binding.json'), JSON.stringify({
    network, program: config.program, session: session.toBase58(), permission: permission.toBase58(),
    token, expiresAt: expiryMs, recorder: Buffer.from(recorder.secretKey).toString('base64'),
  }), { mode: 0o600 });
  console.log('Verified the delegated private session. Worker binding prepared.');
}

try {
  await provision();
} catch (cause) {
  const message = String(cause?.message ?? '');
  const diagnostic = message.match(/custom program error: 0x[a-f0-9]+|[A-Za-z]+Error occurred|Invalid quote|insufficient funds|429|invalid account data|not found|timed out|fetch failed|403|401|502|503|404|challenge|unsupported|verification failed/i);
  console.error('Arena provisioning stopped at ' + phase + (diagnostic ? ' (' + diagnostic[0] + ')' : ''));
  process.exitCode = 1;
}
