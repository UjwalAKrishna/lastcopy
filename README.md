<img src="assets/logo.svg" alt="" width="240">

# lastcopy

Lists what exists nowhere else before you delete a git worktree or branch, and exits with 1 when something would be lost.

[![CI](https://img.shields.io/github/actions/workflow/status/UjwalAKrishna/lastcopy/ci.yml?branch=main&label=CI)](https://github.com/UjwalAKrishna/lastcopy/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/lastcopy)](https://www.npmjs.com/package/lastcopy)
[![licence: MIT](https://img.shields.io/badge/licence-MIT-green)](LICENSE)

```sh
npx lastcopy ../my-worktree
```

[![lastcopy listing ignored files that git status does not show](assets/demo.gif)](assets/demo.mp4)

`git worktree remove` stops for modified and untracked files, but it deletes git-ignored files without a word, and with `--force` it deletes everything. If a run wrote its results to an ignored folder in that worktree, they are gone. `git status` calls such a worktree clean.

## Quickstart

Needs Node.js 22 or later and git 2.36 or later. In a repository that has worktrees:

```sh
git worktree list            # pick one
npx lastcopy ../parser       # check it, change nothing
npx lastcopy rm ../parser    # check it, then remove it if nothing is lost
```

```text
worktree /home/dev/code/parser (branch parser)

  would be lost
    ignored          node_modules/  40 files, 160.0 kB
    ignored          runs/          6 files, 48.0 MB

  stays in this repository, but is on no remote
    commits          branch parser  1 commit on no remote
                     a558e8150c add parser

2 items would be lost.
Ignored files that can be rebuilt can be allowed by name, for example --allow node_modules.
```

To have the `lastcopy` command everywhere: `npm install --global lastcopy`.

## What it checks

| You are about to delete | Would be lost (exit code 1) | Stays, but is on no remote |
| :-- | :-- | :-- |
| A linked worktree | Uncommitted changes, also those hidden by `assume-unchanged` or `skip-worktree`. Untracked files. Ignored files, with file count and size. Commits held only by its detached HEAD, its HEAD reflog or its own refs. The autostash of an unfinished rebase or merge. Everything local in its submodules. | Unpushed commits of its branch. Stashes made on its branch. |
| A branch (`--branch`) | Commits that no other branch, tag, remote or detached worktree holds | Commits that only other local refs hold |
| A whole clone (point it at the main worktree) | The files as above. Every branch and tag with commits on no remote. All stashes. Linked worktrees that depend on the clone. | |

Removing a worktree does not remove its branch, so unpushed commits on the branch are listed but do not change the exit code. Use `--strict` if they should.

Targets given in one run are treated as deleted together. `lastcopy --branch a --branch b` does not count `b` as a copy of `a`.

When the final content of a branch is already in the remote's default branch, as after a squash merge, the line says so. It still counts as lost, because the individual commits exist nowhere else.

## Usage

```text
lastcopy [<worktree>...] [--branch <name>]... [flags]
lastcopy rm <worktree> [--force] [flags]
```

Without arguments it checks the worktree of the current directory.

| Flag | Meaning |
| :-- | :-- |
| `--branch <name>` | Check deleting this local branch of the current repository. Repeatable. |
| `--allow <pattern>` | Ignored files that may be lost, such as `node_modules`. Repeatable. |
| `--strict` | Also count commits and stashes that stay but are on no remote |
| `--full` | List every item, not only the first 10 of each kind |
| `--json` | Print one JSON object and nothing else on stdout |
| `--force` | `rm` only: list everything that will be lost, then remove anyway |
| `--no-color` | Disable colour. `NO_COLOR` does the same; `FORCE_COLOR=1` turns colour on without a terminal. |
| `-h`, `--help` | Show help |
| `-v`, `--version` | Show the version |

| Exit code | Check | `rm` |
| :-- | :-- | :-- |
| `0` | Nothing would be lost | Removed |
| `1` | Something would be lost | Refused, nothing was deleted |
| `2` | Error, with a message on stderr | Error. If git stopped halfway, the message says so. |

A failing git command is always exit code 2, so an unreadable repository is never reported as safe.

### Files that can be rebuilt

Nothing is assumed to be disposable. Name what is:

```sh
npx lastcopy ../parser --allow node_modules --allow "*.log"
git config --add lastcopy.allow node_modules        # remember it for this repository
git config --global --add lastcopy.allow node_modules    # or for all of them
```

A pattern without a slash matches a file or folder name at any depth. A pattern with a slash, such as `build/cache`, starts at the worktree root. `*` and `?` match within one name. Patterns cover ignored files only, never untracked ones, and allowed items are still listed.

### Removing a worktree

`lastcopy rm` runs the check and then `git worktree remove`.

- It refuses when anything would be lost. `--force` prints the full list first and then removes; if the list cannot be printed, nothing is deleted.
- With or without `--force`, it does not touch the main worktree, a locked worktree, a path that is not the root of a worktree, or the worktree you are in.
- It never deletes a branch.
- git itself refuses to remove a worktree with submodules unless `--force` is given. lastcopy passes that refusal on.

### In scripts

Put the check in front of whatever does the cleanup:

```sh
lastcopy "$worktree" --allow node_modules && git worktree remove "$worktree"
```

```sh
lastcopy --json | jq -r '.targets[].lost[] | select(.kind == "ignored") | "\(.bytes)\t\(.path)"'
```

`--json` prints this (shortened to one finding):

```json
{
  "version": 1,
  "safe": false,
  "targets": [
    {
      "type": "worktree",
      "path": "/home/dev/code/parser",
      "branch": "parser",
      "head": "a558e8150c...",
      "locked": false,
      "lost": [
        {
          "kind": "ignored",
          "path": "runs/",
          "files": 6,
          "bytes": 48000000,
          "complete": true,
          "repository": false
        }
      ],
      "kept": [],
      "allowed": []
    }
  ]
}
```

`kind` is `uncommitted`, `untracked`, `ignored`, `commits`, `stash`, `linked-worktree` or `submodule`. `rm --json` adds `removed`; with `--force` the list goes to stderr before the deletion.

## Limitations

- It does not contact remotes. "On a remote" means that a remote-tracking ref has the commit, as of your last fetch or push. If the branch was deleted on the server since then, run `git fetch --prune` first.
- It looks for copies in git only. A file that you also saved elsewhere is still listed.
- Files written between the check and the removal are not seen. Stop programs that write to the worktree first.
- For a branch or a whole clone, commits that only a reflog remembers are not listed. Commits replaced by a rebase are not listed either.
- Custom hooks, local git config and Git LFS objects that were never uploaded are not checked.
- On Windows, git can leave empty folders behind when an ignored folder contains junctions, or stop halfway when a file is in use. lastcopy reports both with exit code 2.
- It does not back up or restore anything.

## Tested on

The tests create real repositories in a temporary folder. They were run on Windows 11 with git 2.56 and Node.js 26. The workflow in `.github/workflows/ci.yml` is set up for Linux and Windows with Node.js 22, 24 and 26, but has not run yet. Linux, macOS and older git versions have not been tested.

## Website

The page in `website/` is static and has no build step. `wrangler.toml` holds the Cloudflare Pages settings. When you change a file, raise its `?v=` number where it is referenced.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md). A case where lastcopy says "nothing would be lost" and something was is the most useful bug report. Security reports: [SECURITY.md](SECURITY.md).

## Licence

[MIT](LICENSE)
