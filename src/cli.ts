#!/usr/bin/env node
import { readFile, stat } from "node:fs/promises";
import { parseArgs } from "node:util";
import { createAllowMatcher } from "./allow.ts";
import { canonical, isMissing } from "./files.ts";
import { git, lines } from "./git.ts";
import { inspectBranch, inspectWorktree, locate } from "./inspect.ts";
import { removeWorktree } from "./remove.ts";
import { isSafe, printable, renderJson, renderReport } from "./report.ts";
import type { Doomed, TargetReport } from "./types.ts";

const HELP = `Usage: lastcopy [<worktree>...] [--branch <name>]... [flags]
       lastcopy rm <worktree> [--force] [flags]

Lists what exists nowhere else before a git worktree or branch is deleted.
Without arguments it checks the worktree of the current directory.

  rm <worktree>       Check, then remove the worktree; refuses if something is lost

Flags:
  --branch <name>     Check deleting this local branch; repeatable
  --allow <pattern>   Ignored files that may be lost, e.g. node_modules; repeatable
                      (stored: git config --add lastcopy.allow <pattern>)
  --strict            Also count commits and stashes that stay but are on no remote
  --full              List every item
  --json              Print a JSON report
  --force             rm only: list what will be lost, then remove anyway
  --no-color          Disable colour (also: NO_COLOR); FORCE_COLOR=1 forces it on
  -h, --help          Show this help
  -v, --version       Show the version

Exit codes: 0 nothing would be lost (rm: removed), 1 something would be lost
(rm: refused), 2 usage or runtime error
`;

function parseArguments(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      branch: { type: "string", multiple: true, default: [] },
      allow: { type: "string", multiple: true, default: [] },
      strict: { type: "boolean", default: false },
      full: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      force: { type: "boolean", default: false },
      "no-color": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", short: "v", default: false },
    },
  });
  return { ...values, positionals };
}

type Options = ReturnType<typeof parseArguments>;

async function readVersion(): Promise<string> {
  const manifest = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  ) as { version: string };
  return manifest.version;
}

/** Resolves once the text is handed over, so a closed pipe is noticed before anything else happens. */
function write(stream: NodeJS.WriteStream, text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.write(text, (error) => (error ? reject(error) : resolve()));
  });
}

function useColor(options: Options, stream: NodeJS.WriteStream): boolean {
  if (options["no-color"] || process.env.NO_COLOR) return false;
  const forced = process.env.FORCE_COLOR;
  if (forced !== undefined) return forced !== "0" && forced !== "false";
  return stream.isTTY === true;
}

async function requireDirectory(path: string): Promise<void> {
  try {
    if ((await stat(path)).isDirectory()) return;
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  throw new Error(`${path} is not a directory`);
}

async function allowMatcher(cwd: string, options: Options) {
  const { stdout } = await git(cwd, ["config", "--get-all", "lastcopy.allow"], {
    accept: [1],
  });
  return createAllowMatcher([...options.allow, ...lines(stdout)]);
}

const ALLOW_HINT =
  "Ignored files that can be rebuilt can be allowed by name, for example --allow node_modules.\n";

function hint(reports: readonly TargetReport[]): string {
  const ignored = reports.some((report) =>
    report.lost.some((finding) => finding.kind === "ignored"),
  );
  return ignored ? ALLOW_HINT : "";
}

async function check(options: Options): Promise<number> {
  const paths =
    options.positionals.length === 0 && options.branch.length === 0
      ? ["."]
      : options.positionals;
  const roots = new Set<string>();
  for (const path of paths) {
    await requireDirectory(path);
    roots.add((await locate(path)).root);
  }
  const doomed: Doomed = {
    branches: new Set(options.branch),
    worktrees: roots,
  };

  const reports: TargetReport[] = [];
  for (const root of roots) {
    const isAllowed = await allowMatcher(root, options);
    reports.push(await inspectWorktree(root, doomed, isAllowed));
  }
  for (const name of doomed.branches) {
    reports.push(await inspectBranch(process.cwd(), name, doomed));
  }

  if (options.json) {
    await write(process.stdout, renderJson(reports, options.strict));
  } else {
    const color = useColor(options, process.stdout);
    const text = reports
      .map((report) => renderReport(report, { color, full: options.full }))
      .join("\n");
    await write(process.stdout, text + hint(reports));
  }
  return reports.every((report) => isSafe(report, options.strict)) ? 0 : 1;
}

async function remove(options: Options): Promise<number> {
  const path = options.positionals[1];
  if (path === undefined || options.positionals.length > 2) {
    throw new Error("lastcopy rm expects exactly one worktree");
  }
  if (options.branch.length > 0) {
    throw new Error("--branch cannot be used with rm, which keeps the branch");
  }
  await requireDirectory(path);

  // With --json, stdout holds only the report, so the list goes to stderr.
  const stream = options.json ? process.stderr : process.stdout;
  const { report, removed } = await removeWorktree(await canonical(path), {
    force: options.force,
    strict: options.strict,
    isAllowed: await allowMatcher(path, options),
    announce: async (found) => {
      if (options.json && !options.force) return;
      const text = renderReport(found, {
        color: useColor(options, stream),
        full: options.full || options.force,
      });
      await write(stream, text);
    },
  });

  if (options.json) {
    await write(process.stdout, renderJson([report], options.strict, removed));
  } else if (removed) {
    await write(process.stdout, `Removed ${printable(report.path)}\n`);
  } else {
    const text = `Refused, nothing was deleted.\n${hint([report])}`;
    await write(process.stdout, text);
  }
  return removed ? 0 : 1;
}

async function run(args: string[]): Promise<number> {
  const options = parseArguments(args);
  if (options.help) {
    await write(process.stdout, HELP);
    return 0;
  }
  if (options.version) {
    await write(process.stdout, `${await readVersion()}\n`);
    return 0;
  }
  if (options.positionals[0] === "rm") return remove(options);
  if (options.force) throw new Error("--force only applies to lastcopy rm");
  return check(options);
}

// Write errors are reported through the callback in write().
process.stdout.on("error", () => {});
process.stderr.on("error", () => {});

try {
  process.exitCode = await run(process.argv.slice(2));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`lastcopy: ${message}\n`);
  process.exitCode = 2;
}
