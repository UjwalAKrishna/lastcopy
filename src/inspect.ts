import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AllowMatcher } from "./allow.ts";
import {
  canonical,
  exists,
  isMissing,
  mapLimit,
  measurePaths,
  readHiddenChanges,
  readStatus,
} from "./files.ts";
import { git, lines, records } from "./git.ts";
import {
  commitsFinding,
  findContent,
  listStashes,
  reachable,
  readReflogs,
  resolveCommit,
} from "./history.ts";
import type { Doomed, Finding, StashFinding, TargetReport } from "./types.ts";

export interface Location {
  root: string;
  gitDir: string;
  commonDir: string;
  /** True for a worktree made by `git worktree add`. */
  linked: boolean;
}

export async function locate(path: string): Promise<Location> {
  const { stdout } = await git(path, [
    "rev-parse",
    "--path-format=absolute",
    "--show-toplevel",
    "--git-dir",
    "--git-common-dir",
  ]);
  const paths = lines(stdout);
  if (paths.length !== 3) {
    throw new Error(`Could not locate the git directory of ${path}`);
  }
  const [root, gitDir, commonDir] = (await Promise.all(
    paths.map(canonical),
  )) as [string, string, string];
  return { root, gitDir, commonDir, linked: gitDir !== commonDir };
}

interface WorktreeEntry {
  path: string;
  head: string | null;
  branch: string | null;
  bare: boolean;
  locked: boolean;
  prunable: boolean;
}

async function listWorktrees(cwd: string): Promise<WorktreeEntry[]> {
  const { stdout } = await git(cwd, ["worktree", "list", "--porcelain", "-z"]);
  const entries: WorktreeEntry[] = [];
  for (const field of records(stdout)) {
    const space = field.indexOf(" ");
    const key = space === -1 ? field : field.slice(0, space);
    const value = space === -1 ? "" : field.slice(space + 1);
    if (key === "worktree") {
      entries.push({
        path: await canonical(value),
        head: null,
        branch: null,
        bare: false,
        locked: false,
        prunable: false,
      });
      continue;
    }
    const entry = entries.at(-1);
    if (!entry) continue;
    if (key === "HEAD") entry.head = /^0+$/.test(value) ? null : value;
    else if (key === "branch") entry.branch = value.replace("refs/heads/", "");
    else if (key === "bare") entry.bare = true;
    else if (key === "locked") entry.locked = true;
    else if (key === "prunable") entry.prunable = true;
  }
  return entries;
}

/**
 * Arguments that name everything that still holds commits after the deletion: all shared refs
 * except the doomed branches, and the detached HEADs of the other worktrees.
 */
function holders(
  worktrees: readonly WorktreeEntry[],
  doomed: Doomed,
  target: string | null,
): string[] {
  const heads = worktrees.filter(
    (entry) =>
      entry.head !== null &&
      entry.branch === null &&
      !entry.prunable &&
      entry.path !== target &&
      !doomed.worktrees.has(entry.path),
  );
  return [
    "--exclude=refs/bisect/*",
    "--exclude=refs/worktree/*",
    "--exclude=refs/rewritten/*",
    ...[...doomed.branches].map((name) => `--exclude=refs/heads/${name}`),
    "--glob=refs/*",
    ...heads.map((entry) => entry.head as string),
  ];
}

const REMOTES = ["--remotes"];

async function currentBranch(root: string): Promise<string | null> {
  const { stdout } = await git(
    root,
    ["symbolic-ref", "--quiet", "--short", "HEAD"],
    { accept: [1] },
  );
  return stdout.trim() || null;
}

/** Splits commits that are on no remote into those the deletion loses and those it leaves. */
async function splitCommits(
  cwd: string,
  tip: string,
  source: string,
  held: readonly string[],
): Promise<{ lost: Finding[]; kept: Finding[]; lostIds: string[] }> {
  const unpushed = await reachable(cwd, [tip], REMOTES);
  if (unpushed.length === 0) return { lost: [], kept: [], lostIds: [] };
  const lostIds = await reachable(cwd, [tip], held);
  const gone = new Set(lostIds);
  const keptIds = unpushed.filter((id) => !gone.has(id));
  const contentIn = await findContent(cwd, tip);
  const lost: Finding[] = [];
  const kept: Finding[] = [];
  if (lostIds.length > 0) {
    lost.push(await commitsFinding(cwd, source, lostIds, contentIn));
  }
  if (keptIds.length > 0) {
    kept.push(await commitsFinding(cwd, source, keptIds, contentIn));
  }
  return { lost, kept, lostIds };
}

/** HEAD's reflog without git's help, which does not show it while HEAD is unborn. */
async function readHeadLog(gitDir: string): Promise<[string, string][]> {
  try {
    const log = await readFile(join(gitDir, "logs", "HEAD"), "utf8");
    return lines(log).map((line) => {
      const [fields = "", message = ""] = line.split("\t", 2);
      return [fields.split(" ")[1] ?? "", message];
    });
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}

/** Commits that disappear with the worktree although its HEAD does not point at them. */
async function worktreeOnlyCommits(
  location: Location,
  head: string | null,
  held: readonly string[],
  doomed: Doomed,
  known: readonly string[],
): Promise<Finding[]> {
  const { root } = location;
  const findings: Finding[] = [];
  const seen = new Set(known);
  const add = async (source: string, ids: readonly string[]) => {
    const fresh = ids.filter((id) => !seen.has(id));
    for (const id of fresh) seen.add(id);
    if (fresh.length > 0) {
      findings.push(await commitsFinding(root, source, fresh));
    }
  };

  const { stdout } = await git(root, [
    "for-each-ref",
    "--format=%(refname)",
    "refs/bisect",
    "refs/worktree",
    "refs/rewritten",
  ]);
  await add(
    "refs of this worktree",
    await reachable(root, lines(stdout), held),
  );

  const reflogs = await readReflogs(root);
  const own: [string, string][] = head
    ? reflogs
        .filter(({ ref }) => ref === "HEAD")
        .map(({ id, message }) => [id, message])
    : await readHeadLog(location.gitDir);
  // A rebase leaves the commits it replaced; the branch reflog or the new commits have them.
  const candidates = own
    .filter(([id, message]) => !/^0*$/.test(id) && !/^rebase\b/.test(message))
    .map(([id]) => id);
  // A reflog may name commits that git has already pruned.
  const ignoreMissing = { ignoreMissing: true };
  const orphans = await reachable(
    root,
    [...new Set(candidates)],
    held,
    ignoreMissing,
  );
  if (orphans.length > 0) {
    const inBranchReflogs = reflogs
      .filter(
        ({ ref }) =>
          ref.startsWith("refs/heads/") &&
          !doomed.branches.has(ref.slice("refs/heads/".length)),
      )
      .map(({ id }) => id);
    const stillHeld = new Set(
      await reachable(root, inBranchReflogs, held, ignoreMissing),
    );
    await add(
      "HEAD reflog of this worktree",
      orphans.filter((id) => !stillHeld.has(id)),
    );
  }
  return findings;
}

/** Every local ref of a clone that has commits on no remote. */
async function repositoryCommits(
  root: string,
  worktrees: readonly WorktreeEntry[],
): Promise<Finding[]> {
  const { stdout } = await git(root, ["for-each-ref", "--format=%(refname)"]);
  const refs = lines(stdout).filter(
    (ref) => !/^refs\/(remotes|prefetch)\//.test(ref) && ref !== "refs/stash",
  );
  const tips = [
    ...refs
      .filter((ref) => ref.startsWith("refs/heads/"))
      .map((ref) => ({
        tip: ref,
        source: `branch ${ref.slice("refs/heads/".length)}`,
        held: REMOTES,
      })),
    ...refs
      .filter((ref) => !ref.startsWith("refs/heads/"))
      .map((ref) => ({
        tip: ref,
        source: ref.replace("refs/tags/", "tag "),
        held: [...REMOTES, "--branches"],
      })),
    ...worktrees
      .filter((entry) => entry.head && !entry.branch)
      .map((entry) => ({
        tip: entry.head as string,
        source: `detached HEAD in ${entry.path}`,
        held: [...REMOTES, "--branches", "--tags"],
      })),
  ];
  const findings = await mapLimit(tips, 6, async ({ tip, source, held }) => {
    // Tags and other refs may point at something that is not a commit.
    if (!(await resolveCommit(root, `${tip}^{commit}`))) return [];
    const ids = await reachable(root, [tip], held);
    if (ids.length === 0) return [];
    return [
      await commitsFinding(root, source, ids, await findContent(root, tip)),
    ];
  });
  return findings.flat();
}

/** `git rebase --autostash` and `git merge --autostash` keep the stash in the git directory. */
async function findAutostash(gitDir: string): Promise<StashFinding[]> {
  const files = [
    "rebase-merge/autostash",
    "rebase-apply/autostash",
    "MERGE_AUTOSTASH",
  ];
  const findings: StashFinding[] = [];
  for (const file of files) {
    try {
      const id = (await readFile(join(gitDir, file), "utf8")).trim();
      findings.push({
        kind: "stash",
        name: "autostash",
        id,
        subject: "changes set aside by the unfinished rebase or merge",
      });
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }
  return findings;
}

/** Repositories under `modules/`, by submodule name. */
async function listModules(directory: string, prefix = ""): Promise<string[]> {
  let names: string[];
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    names = entries.filter((e) => e.isDirectory()).map((e) => e.name);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  const found: string[] = [];
  for (const name of names) {
    const path = join(directory, name);
    if (await exists(join(path, "HEAD"))) found.push(prefix + name);
    else found.push(...(await listModules(path, `${prefix}${name}/`)));
  }
  return found;
}

/** The repository of a submodule lives inside the git directory that is deleted. */
async function inspectSubmodules(location: Location): Promise<Finding[]> {
  const { root, gitDir } = location;
  const { stdout } = await git(root, ["ls-files", "-s", "-z"]);
  const paths = records(stdout)
    .filter((entry) => entry.startsWith("160000 "))
    .map((entry) => entry.slice(entry.indexOf("\t") + 1));
  const findings: Finding[] = [];
  const inspected = new Set<string>();
  for (const path of new Set(paths)) {
    const directory = join(root, path);
    if (!(await exists(join(directory, ".git")))) continue;
    const submodule = await locate(directory);
    inspected.add(submodule.gitDir);
    const { lost, kept } = await inspectLocation(submodule, {
      branches: new Set(),
      worktrees: new Set(),
    });
    for (const finding of [...lost, ...kept]) {
      const nested = finding.submodule;
      findings.push({
        ...finding,
        ...("path" in finding && finding.kind !== "linked-worktree"
          ? { path: `${path}/${finding.path}` }
          : {}),
        submodule: nested ? `${path}/${nested}` : path,
      });
    }
  }
  const modules = join(gitDir, "modules");
  for (const name of await listModules(modules)) {
    if (!inspected.has(await canonical(join(modules, name)))) {
      findings.push({ kind: "submodule", name });
    }
  }
  return findings;
}

async function inspectLocation(
  location: Location,
  doomed: Doomed,
): Promise<TargetReport> {
  const { root, gitDir, linked } = location;
  const worktrees = await listWorktrees(root);
  const head = await resolveCommit(root, "HEAD");
  const branch = await currentBranch(root);

  const status = await readStatus(root);
  const lost: Finding[] = [
    ...status.uncommitted,
    ...(await readHiddenChanges(root)),
    ...(await measurePaths(root, "untracked", status.untracked)),
    ...(await measurePaths(root, "ignored", status.ignored)),
    ...(await inspectSubmodules(location)),
    ...(await findAutostash(gitDir)),
  ];
  const kept: Finding[] = [];
  const stashes = await listStashes(root);

  if (linked) {
    const held = holders(worktrees, doomed, root);
    let known: string[] = [];
    if (head) {
      const source = branch ? `branch ${branch}` : "detached HEAD";
      const commits = await splitCommits(root, head, source, held);
      lost.push(...commits.lost);
      kept.push(...commits.kept);
      known = commits.lostIds;
    }
    lost.push(
      ...(await worktreeOnlyCommits(location, head, held, doomed, known)),
    );
    if (branch) {
      const prefixes = [`WIP on ${branch}:`, `On ${branch}:`];
      kept.push(
        ...stashes.filter(({ subject }) =>
          prefixes.some((prefix) => subject.startsWith(prefix)),
        ),
      );
    }
  } else {
    lost.push(...(await repositoryCommits(root, worktrees)), ...stashes);
    for (const { path, bare } of worktrees) {
      if (path !== root && !bare && (await exists(path))) {
        // A submodule's own entry names its git directory and not its worktree.
        if (path !== gitDir) lost.push({ kind: "linked-worktree", path });
      }
    }
  }

  const locked = worktrees.some((entry) => entry.path === root && entry.locked);
  return {
    type: linked ? "worktree" : "repository",
    path: root,
    branch,
    head,
    locked,
    lost,
    kept,
    allowed: [],
  };
}

export async function inspectWorktree(
  path: string,
  doomed: Doomed,
  isAllowed: AllowMatcher,
): Promise<TargetReport> {
  const report = await inspectLocation(await locate(path), doomed);
  const allowed = report.lost.filter(
    (finding) => finding.kind === "ignored" && isAllowed(finding.path),
  );
  return {
    ...report,
    lost: report.lost.filter((finding) => !allowed.includes(finding)),
    allowed,
  };
}

export async function inspectBranch(
  cwd: string,
  name: string,
  doomed: Doomed,
): Promise<TargetReport> {
  const ref = `refs/heads/${name}`;
  const head = await resolveCommit(cwd, ref);
  if (!head) throw new Error(`There is no local branch named "${name}"`);
  const held = holders(await listWorktrees(cwd), doomed, null);
  const { stdout } = await git(cwd, [
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ]);
  const { lost, kept } = await splitCommits(cwd, head, `branch ${name}`, held);
  return {
    type: "branch",
    path: await canonical(stdout.trimEnd()),
    branch: name,
    head,
    locked: false,
    lost,
    kept,
    allowed: [],
  };
}
