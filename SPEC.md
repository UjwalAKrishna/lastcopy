# lastcopy: product specification

## 1. Problem and scope
`git worktree remove` checks for modified and untracked files, but deletes git-ignored files without a word. With
`--force` it deletes everything. Training output, databases and local notes are often ignored on purpose, and the
worktree may hold the only copy.

One problem: **before a worktree or a branch is deleted, list what exists nowhere else, and refuse to delete it by accident.**

In scope for 1.0: uncommitted changes, untracked files, ignored files, commits that no other ref holds, unpushed commits,
unmerged branches, stashes; `--json`; exit code 1 when something would be lost; the wrapper `lastcopy rm <worktree>`.

## 2. Stack
- TypeScript compiled with `tsc` to ESM in `dist/`. Node 22 or later. Zero runtime dependencies.
- Needs the `git` command, 2.36 or later. No network access: remotes are judged by the remote-tracking refs on disk.
- Dev dependencies: `typescript`, `@types/node`, `@biomejs/biome`. Tests use `node:test` on real temporary repositories.

## 3. CLI contract
```
lastcopy [<worktree>...] [--branch <name>]... [flags]   check only, never changes anything
lastcopy rm <worktree> [--force] [flags]                check, then remove
```

| Flag | Meaning |
| :-- | :-- |
| `--branch <name>` | Check deleting this local branch of the current repository. Repeatable. |
| `--allow <pattern>` | Ignored files that may be lost, for example `node_modules`. Repeatable. |
| `--strict` | Commits and stashes that stay in the repository but are on no remote count too. |
| `--full` | List every item instead of the first 10 of each kind. |
| `--json` | Print one JSON object. |
| `--force` | `rm` only. Remove although something is lost, after listing all of it. |
| `--no-color`, `-h`, `-v` | As usual. `NO_COLOR` and `FORCE_COLOR=1` are honoured. |

Without arguments the worktree that contains the current directory is checked. Several targets in one run are treated as
deleted together: two branches that hold each other's commits do not vouch for one another.

`--allow` applies to ignored files only. A pattern without a slash matches any path segment; one with a slash is
anchored at the worktree root. `*` and `?` match within a segment. Patterns can be stored with
`git config --add lastcopy.allow <pattern>`. Nothing is allowed by default. Allowed items are still listed.

### Exit codes
| Code | Check | `rm` |
| :-- | :-- | :-- |
| 0 | Nothing would be lost | Removed |
| 1 | Something would be lost | Refused, nothing deleted |
| 2 | Usage or runtime error | Error. Any failed git command ends here, never in 0. |

## 4. What is checked
Each finding is **lost** (gone after the deletion) or **kept** (stays in this repository, but is on no remote).

| Target | Lost | Kept |
| :-- | :-- | :-- |
| Linked worktree | Uncommitted changes, including files hidden by `assume-unchanged` or `skip-worktree`; untracked files; ignored files with file count and size; commits only its detached HEAD, its HEAD reflog or its per-worktree refs hold; the autostash of an unfinished rebase or merge; everything local in its submodules | Commits of its branch on no remote; stashes made on its branch |
| Main worktree or plain clone | The files as above; every branch, tag or other local ref with commits on no remote; all stashes; linked worktrees that depend on it | none |
| Branch | Commits no other ref or worktree holds | Commits only other local refs hold |

- When a branch's final content is already in the remote's default branch (a squash merge), the finding says so. It still
  counts, because the individual commits exist nowhere else.
- Commits replaced by a rebase are not reported from the reflog. Other reflog-only commits of a worktree are.

## 5. `lastcopy rm`
- Runs the check first and refuses when anything would be lost.
- `--force` prints every item that will be lost before git is called. If that list cannot be written, nothing is deleted.
- Never accepts: the main worktree or a clone, a path that is not the root of a worktree, a locked worktree, a worktree
  that contains the current directory. `--force` does not change this.
- Calls `git worktree remove`, without `--force` unless it was given, so git's own check still applies.
- Never deletes a branch.
- Reports files that git left behind, with exit code 2.

## 6. JSON
`{ version: 1, safe, targets: [{ type, path, branch, head, locked, lost, kept, allowed }] }`, plus `removed` for `rm`.
Findings have a `kind`: `uncommitted`, `untracked`, `ignored`, `commits`, `stash`, `linked-worktree` or
`submodule` (the repository of a submodule that is not checked out, which is not examined further). A finding inside a
submodule names it in `submodule`.
Commit findings carry the full `count` and at most the 50 newest commits.

## 7. Left out
Backup or restore of files, deleting branches, asking remotes over the network, scanning all worktrees at once, guessing
which ignored files can be rebuilt, hooks into other tools, a config file.

## 8. Tests
Real repositories in a temporary directory, never the working copy. Every row of the table above, every refusal of `rm`,
the forced removal, failure to print the list, paths with spaces and non-ASCII names, a failing git command.
CI runs on Linux and Windows.
