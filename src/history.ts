import { git, lines, records } from "./git.ts";
import type { Commit, CommitsFinding, StashFinding } from "./types.ts";

const LISTED_COMMITS = 50;

/** Ids reachable from the candidates, newest first, without those reachable from `held`. */
export async function reachable(
  cwd: string,
  candidates: readonly string[],
  held: readonly string[],
  options: { ignoreMissing?: boolean } = {},
): Promise<string[]> {
  if (candidates.length === 0) return [];
  const { stdout } = await git(
    cwd,
    [
      "rev-list",
      ...(options.ignoreMissing ? ["--ignore-missing"] : []),
      "--stdin",
      "--not",
      ...held,
    ],
    { input: `${candidates.join("\n")}\n` },
  );
  return lines(stdout);
}

async function readSubjects(
  cwd: string,
  ids: readonly string[],
): Promise<Commit[]> {
  if (ids.length === 0) return [];
  const { stdout } = await git(cwd, [
    "log",
    "-z",
    "--no-walk=unsorted",
    "--format=%H %s",
    ...ids,
    "--",
  ]);
  return records(stdout).map((record) => {
    const space = record.indexOf(" ");
    return { id: record.slice(0, space), subject: record.slice(space + 1) };
  });
}

export async function commitsFinding(
  cwd: string,
  source: string,
  ids: readonly string[],
  contentIn?: string | null,
): Promise<CommitsFinding> {
  const commits = await readSubjects(cwd, ids.slice(0, LISTED_COMMITS));
  return {
    kind: "commits",
    source,
    count: ids.length,
    commits,
    ...(contentIn ? { contentIn } : {}),
  };
}

export async function resolveCommit(
  cwd: string,
  name: string,
): Promise<string | null> {
  const { stdout } = await git(
    cwd,
    ["rev-parse", "--verify", "--quiet", "--end-of-options", name],
    { accept: [1] },
  );
  return stdout.trim() || null;
}

async function defaultRemoteBranch(cwd: string): Promise<string | null> {
  const { stdout } = await git(
    cwd,
    ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"],
    { accept: [1] },
  );
  const candidates = [
    stdout.trim(),
    "refs/remotes/origin/main",
    "refs/remotes/origin/master",
  ];
  for (const ref of candidates) {
    if (ref && (await resolveCommit(cwd, ref))) return ref;
  }
  return null;
}

/**
 * Names the remote default branch when it holds the same version of every file that `tip`
 * changed, which is what a squash merge leaves behind.
 */
export async function findContent(
  cwd: string,
  tip: string,
): Promise<string | null> {
  const remote = await defaultRemoteBranch(cwd);
  if (!remote) return null;
  const { stdout: bases } = await git(cwd, ["merge-base", tip, remote], {
    accept: [1],
  });
  const base = bases.trim();
  if (!base) return null;
  const changedPaths = async (from: string, to: string) => {
    const { stdout } = await git(cwd, [
      "diff-tree",
      "-r",
      "-z",
      "--name-only",
      "--no-renames",
      from,
      to,
    ]);
    return records(stdout);
  };
  const changed = await changedPaths(base, tip);
  if (changed.length === 0) return null;
  const different = new Set(await changedPaths(tip, remote));
  return changed.some((path) => different.has(path))
    ? null
    : remote.replace("refs/remotes/", "");
}

export async function listStashes(cwd: string): Promise<StashFinding[]> {
  if (!(await resolveCommit(cwd, "refs/stash"))) return [];
  const { stdout } = await git(cwd, [
    "log",
    "-g",
    "-z",
    "--format=%H %gs",
    "refs/stash",
    "--",
  ]);
  return records(stdout).map((record, index) => {
    const space = record.indexOf(" ");
    return {
      kind: "stash",
      name: `stash@{${index}}`,
      id: record.slice(0, space),
      subject: record.slice(space + 1),
    };
  });
}

export interface ReflogEntry {
  ref: string;
  id: string;
  message: string;
}

/** Every reflog. In a linked worktree "HEAD" is its own; the others have a prefix. */
export async function readReflogs(cwd: string): Promise<ReflogEntry[]> {
  const { stdout } = await git(cwd, [
    "reflog",
    "show",
    "--all",
    "-z",
    "--format=%gD %H %gs",
  ]);
  return records(stdout).map((record) => {
    // A selector can hold a date with spaces, but a ref name cannot hold "@{".
    const [, ref = "", id = "", message = ""] =
      /^(.*?)@\{[^}]*\} ([0-9a-f]+) (.*)$/s.exec(record) ?? [];
    if (!id) throw new Error(`Could not read the reflog entry "${record}"`);
    return { ref, id, message };
  });
}
