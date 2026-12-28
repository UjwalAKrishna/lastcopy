// Runs the built CLI on a throwaway sample repository and writes website/demo-data.json.
// All terminal output in the demo comes from these runs.
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCommand, writeDemoData } from './capture-helpers.mjs';

const fromRepo = (file) => fileURLToPath(new URL(`../../${file}`, import.meta.url));
const base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'lastcopy-demo-')));
const app = path.join(base, 'app');
const parser = path.join(base, 'parser');

async function run(cwd, cmd, args, expectedCode = 0) {
  const env = {
    GIT_CONFIG_GLOBAL: path.join(base, 'gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_DATE: '2026-12-01T10:00:00Z',
    GIT_COMMITTER_DATE: '2026-12-01T10:00:00Z',
  };
  const result = await runCommand(cmd, args, { cwd, env });
  if (result.code !== expectedCode) {
    throw new Error(`Expected exit code ${expectedCode} from ${args.join(' ')}, got ${result.code}\n${result.output}`);
  }
  const portable = (text) =>
    [base, base.replaceAll('\\', '/')].reduce(
      (all, folder) => all.replaceAll(`${folder}${path.sep}`, '/home/dev/code/').replaceAll(`${folder}/`, '/home/dev/code/'),
      text,
    );
  return { ...result, output: portable(result.output) };
}
const git = (cwd, ...args) => run(cwd, 'git', args);
const lastcopy = (args, code) => run(app, process.execPath, [fromRepo('dist/cli.js'), ...args], code);

async function put(file, content) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
}

async function createSample() {
  await put(
    path.join(base, 'gitconfig'),
    '[user]\n\tname = Dev\n\temail = dev@example.com\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n',
  );
  await git(base, 'init', '-q', '--bare', 'remote.git');
  await git(base, 'init', '-q', 'app');
  await git(app, 'remote', 'add', 'origin', '../remote.git');
  await put(path.join(app, '.gitignore'), 'node_modules/\nruns/\n');
  await put(path.join(app, 'index.js'), 'export {};\n');
  await git(app, 'add', '.');
  await git(app, 'commit', '-q', '-m', 'first version');
  await git(app, 'push', '-q', '-u', 'origin', 'main');
  await git(app, 'switch', '-q', '-c', 'spike');
  for (const message of ['try a streaming parser', 'measure memory use']) {
    await git(app, 'commit', '-q', '--allow-empty', '-m', message);
  }
  await git(app, 'switch', '-q', 'main');

  await git(app, 'worktree', 'add', '-q', '-b', 'parser', parser);
  await put(path.join(parser, 'parser.js'), 'export {};\n');
  await git(parser, 'add', '.');
  await git(parser, 'commit', '-q', '-m', 'add parser');
  for (let i = 1; i <= 6; i++) await put(path.join(parser, `runs/epoch-${i}.ckpt`), Buffer.alloc(8_000_000));
  for (let i = 1; i <= 40; i++) await put(path.join(parser, `node_modules/pkg-${i}/index.js`), 'x'.repeat(4000));
}

const command = (text) => ({ type: 'command', text });
const output = (text) => ({ type: 'output', text });
const pause = (ms) => ({ type: 'pause', ms });

try {
  await createSample();
  const status = await git(parser, 'status', '--short');
  if (status.output !== '') throw new Error(`The sample should look clean to git status:\n${status.output}`);
  const check = await lastcopy(['../parser'], 1);
  const refused = await lastcopy(['rm', '../parser'], 1);
  await rename(path.join(parser, 'runs'), path.join(base, 'saved-runs'));
  const removed = await lastcopy(['rm', '../parser', '--allow', 'node_modules'], 0);
  const branch = await lastcopy(['--branch', 'spike'], 1);
  const json = await lastcopy(['--branch', 'spike', '--json'], 1);

  await writeDemoData(fromRepo('website/demo-data.json'), {
    product: 'lastcopy',
    tagline: 'See what exists nowhere else before you delete a git worktree.',
    install: 'npx lastcopy',
    url: 'https://lastcopy.pages.dev',
    accent: '#e879f9',
    og: { command: 'npx lastcopy ../parser', text: check.output.split('\n').slice(0, 5).join('\n') },
    scenes: [
      {
        title: 'git status says clean',
        caption: 'The ignored checkpoints in runs/ are the only copy. git status does not mention them.',
        hold: 7500,
        steps: [command('git -C ../parser status --short'), pause(1200), command('lastcopy ../parser'), output(check.output)],
      },
      {
        title: 'The wrapper refuses',
        caption: 'lastcopy rm deletes nothing while something would be lost.',
        hold: 5500,
        steps: [command('lastcopy rm ../parser'), output(refused.output), pause(600), command('echo "exit code $?"'), output(`exit code ${refused.code}\n`)],
      },
      {
        title: 'Save the files, then remove',
        caption: 'Move the results out, allow what can be rebuilt, and the worktree goes. The branch stays.',
        hold: 6500,
        steps: [
          command('mv ../parser/runs ../saved-runs'),
          command('lastcopy rm ../parser --allow node_modules'),
          output(removed.output),
        ],
      },
      {
        title: 'Check a branch',
        caption: 'Two commits on spike are on no remote and in no other branch.',
        hold: 5500,
        steps: [
          command('lastcopy --branch spike'),
          output(branch.output),
          pause(800),
          command('lastcopy --branch spike --json | jq .safe'),
          output(`${JSON.parse(json.stdout).safe}\n`),
        ],
      },
    ],
  });
} finally {
  await rm(base, { recursive: true, force: true, maxRetries: 5 });
}
