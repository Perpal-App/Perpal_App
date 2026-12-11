import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const gitOptions = { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] };

function git(...args) {
  return execFileSync('git', args, gitOptions);
}

function gitPath(name) {
  return git('rev-parse', '--path-format=absolute', '--git-path', name).trim();
}

function requireState(condition, message) {
  if (!condition) throw new Error(message);
}

function identity() {
  return {
    branch: git('symbolic-ref', '--quiet', 'HEAD').trim(),
    head: git('rev-parse', 'HEAD').trim(),
  };
}

function requireRegularGitState() {
  const operations = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer'];
  requireState(operations.every((name) => !existsSync(gitPath(name))), 'Finish the active Git operation first.');
}

function queueCommit(queue, message, paths) {
  requireState(typeof message === 'string' && message.trim().length > 0, 'Provide a commit message.');
  requireState(paths.length > 0 && new Set(paths).size === paths.length, 'Provide unique, exact paths for this task.');
  requireState(!existsSync(queue), 'A task commit is already queued. Finish it before preparing another.');
  requireRegularGitState();
  const owner = identity();
  requireState(git('diff', '--cached', '--name-only', '-z') === '', 'The index already has staged changes. Leave those changes in place.');

  const changed = new Set(git('--literal-pathspecs', 'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--', ...paths)
    .split('\0').filter(Boolean).map((entry) => entry.slice(3)));
  for (const path of paths) {
    requireState(changed.has(path), `Provide an exact, changed file path: ${path}`);
    const name = path.split('/').at(-1);
    const credentialsFile = /^(?:\.env|\.dev\.vars)(?:\.|$)/u.test(name) &&
      name !== '.env.example' && name !== '.dev.vars.example';
    requireState(!credentialsFile, `Environment credentials are excluded: ${path}`);
    const ignored = spawnSync('git', ['check-ignore', '--no-index', '--quiet', '--', path], gitOptions);
    requireState(ignored.status === 1, `Git ignored or could not verify this path: ${path}`);
  }

  git('--literal-pathspecs', 'add', '--', ...paths);
  const staged = git('diff', '--cached', '--name-only', '--no-renames', '-z').split('\0').filter(Boolean);
  requireState(staged.length === paths.length && staged.every((path) => paths.includes(path)), 'The index changed while staging. Review it before committing.');
  const tree = git('write-tree').trim();
  writeFileSync(queue, JSON.stringify({ ...owner, message, tree }), { flag: 'wx', mode: 0o600 });
}

function finishCommit(queue) {
  if (!existsSync(queue)) return 'No reviewed task commit is queued.';
  requireRegularGitState();
  const commit = JSON.parse(readFileSync(queue, 'utf8'));
  const current = identity();
  requireState(current.branch === commit.branch && current.head === commit.head, 'The branch or HEAD changed. Review the queued commit before proceeding.');
  requireState(git('write-tree').trim() === commit.tree, 'The staged changes changed. Review them before committing.');
  const result = git('commit', '-m', commit.message).trim();
  rmSync(queue, { force: true });
  return result;
}

const [mode, ...args] = process.argv.slice(2);
try {
  if (mode === '--hook' && !process.stdin.isTTY) {
    for await (const _chunk of process.stdin) {
      // Consume lifecycle input without retaining or logging it.
    }
  }
  const queue = gitPath('perpal-task-commit.json');
  if (mode === '--finish' || mode === '--hook') {
    const result = finishCommit(queue);
    console.log(mode === '--hook' ? '{}' : result);
  } else if (mode === '--clear') {
    rmSync(queue, { force: true });
    console.log('Cleared the queue. Review any staged changes before committing.');
  } else {
    const [message, separator, ...paths] = mode === '--ready' ? args : [mode, ...args];
    requireState(separator === '--', 'Usage: npm run task:commit -- [--ready] "message" -- file ...');
    queueCommit(queue, message, paths);
    console.log(mode === '--ready' ? 'Queued reviewed task files for the completion hook.' : finishCommit(queue));
  }
} catch (error) {
  console.error(error.stderr?.trim() || error.message);
  process.exitCode = 1;
}
