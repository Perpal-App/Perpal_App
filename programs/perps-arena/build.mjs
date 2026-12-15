import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const profiles = JSON.parse(await readFile(new URL('./profiles.json', import.meta.url), 'utf8'));
const [network, output] = process.argv.slice(2);
const profile = profiles[network];
const root = fileURLToPath(new URL('./', import.meta.url));
if (!profile?.program || !profile.usdc || !profile.recorder ||
    !isAbsolute(output ?? '') || resolve(output).startsWith(root)) {
  throw new Error('Choose a configured network and a private output directory outside the checkout.');
}
const compiler = process.env.CARGO_BUILD_SBF || 'cargo-build-sbf';
const result = spawnSync(compiler, [
  '--arch', 'v3', '--tools-version', 'v1.57', '--manifest-path', 'Cargo.toml', '--sbf-out-dir', output,
], {
  cwd: root, stdio: 'inherit', env: {
    ...process.env, ARENA_PROGRAM_ID: profile.program, ARENA_TEE_VALIDATOR: profile.validator,
    ARENA_USDC: profile.usdc, ARENA_RECORDER: profile.recorder,
  },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
