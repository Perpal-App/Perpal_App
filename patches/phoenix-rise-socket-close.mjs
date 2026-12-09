import { readFileSync, writeFileSync } from 'node:fs';

const sdk = new URL('../node_modules/@ellipsis-labs/rise/', import.meta.url);
const { version } = JSON.parse(readFileSync(new URL('package.json', sdk), 'utf8'));

if (version !== '0.12.1') throw new Error(`Review the Rise socket close patch for ${version}.`);

// Retire an intentionally closed socket before the transport can report back.
// Otherwise a late native error can fail that socket or interfere with its replacement.
const replacements = [
  [
    '\t\t\ttry {\n\t\t\t\tws?.close();\n\t\t\t} catch {}\n\t\t}, config.idleCloseMs);',
    [
      '\t\t\tconst socket = ws;',
      '\t\t\tif (!socket) return;',
      '\t\t\tvoid onClose(socket, { code: 1000 });',
      '\t\t\ttry {',
      '\t\t\t\tsocket.close(1000);',
      '\t\t\t} catch {}',
      '\t\t}, config.idleCloseMs);',
    ].join('\n'),
  ],
  [
    '\t\t\tsessionUnsub?.();\n\t\t\tws?.close();',
    '\t\t\tsessionUnsub?.();\n\t\t\tconst socket = ws;\n\t\t\tws = void 0;\n\t\t\tsocket?.close(1000);',
  ],
];

for (const path of ['dist/index.js', 'dist/native/index.js']) {
  const file = new URL(path, sdk);
  const original = readFileSync(file, 'utf8');
  let patched = original;
  for (const [before, after] of replacements) {
    if (patched.includes(after)) continue;
    if (patched.split(before).length !== 2) throw new Error(`Review the Rise socket close patch in ${path}.`);
    patched = patched.replace(before, after);
  }
  if (patched !== original) writeFileSync(file, patched);
}
