export interface Commit {
  id: string;
  subject: string;
}

export interface UncommittedFinding {
  kind: "uncommitted";
  path: string;
  state: string;
}

export interface FileFinding {
  kind: "untracked" | "ignored";
  /** Relative to the target; ends with a slash for a directory. */
  path: string;
  files: number;
  bytes: number;
  /** False when part of the directory could not be read. */
  complete: boolean;
  /** True when the directory holds a git repository of its own. */
  repository: boolean;
}

export interface CommitsFinding {
  kind: "commits";
  /** What holds the commits, for example "branch feature" or "detached HEAD". */
  source: string;
  count: number;
  /** The newest commits, at most 50. */
  commits: Commit[];
  /** Remote branch that already has the final content of these commits. */
  contentIn?: string;
}

export interface StashFinding {
  kind: "stash";
  name: string;
  id: string;
  subject: string;
}

export interface LinkedWorktreeFinding {
  kind: "linked-worktree";
  path: string;
}

export interface SubmoduleFinding {
  kind: "submodule";
  name: string;
}

export type Finding = (
  | UncommittedFinding
  | FileFinding
  | CommitsFinding
  | StashFinding
  | LinkedWorktreeFinding
  | SubmoduleFinding
) & {
  /** Path of the submodule the finding belongs to. */
  submodule?: string;
};

export interface TargetReport {
  type: "worktree" | "repository" | "branch";
  path: string;
  branch: string | null;
  head: string | null;
  locked: boolean;
  /** Gone after the deletion. */
  lost: Finding[];
  /** Stays in the repository, but is on no remote. */
  kept: Finding[];
  /** Gone after the deletion, and matched by --allow. */
  allowed: Finding[];
}

/** Everything the caller is about to delete. Members do not vouch for each other. */
export interface Doomed {
  branches: ReadonlySet<string>;
  /** Canonical paths. */
  worktrees: ReadonlySet<string>;
}
