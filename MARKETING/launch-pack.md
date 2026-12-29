# Launch pack

Post only after the repository is public, the package is on npm and the site is deployed. Fill in every bracketed placeholder, or delete the sentence.

## Hacker News

Title:

> Show HN: Lastcopy – what would you lose by deleting this git worktree?

First comment:

> `git worktree remove` refuses when there are modified or untracked files, but it deletes git-ignored files without mentioning them. If a job wrote its results to an ignored folder in that worktree, `git status` says clean and the results are gone. [Your own experience here.]
>
> lastcopy lists what a worktree or branch holds that exists nowhere else: ignored files with sizes, untracked files, uncommitted changes (including files hidden by assume-unchanged or skip-worktree), commits that only a detached HEAD or that worktree's reflog knows, and local work in submodules. Exit code 1 if anything would be lost. `lastcopy rm` is a wrapper that refuses in that case.
>
> It assumes nothing is disposable, so the first run will complain about node_modules. You name what can be rebuilt with `--allow` or a git config setting.
>
> It does not contact remotes. "On a remote" means your remote-tracking refs say so. I would like to hear about cases it misses.

## Reddit

Read each subreddit's rules on self-promotion before posting; they change.

### r/git

Title: git worktree remove deletes ignored files without a warning, so I wrote a check

> `git worktree remove` stops for modified and untracked files. Ignored files are deleted silently. `git status --ignored` shows them, if you remember to run it.
>
> `npx lastcopy ../worktree` lists them with sizes, together with detached commits, hidden index changes and unpushed work, and exits with 1 if something would be lost. It uses plain git commands and changes nothing. What else can a worktree hold that is easy to forget?

### r/MachineLearning or r/datascience (check the rules; tool posts are often limited to a thread)

> If you run experiments in git worktrees and keep checkpoints in an ignored folder, removing the worktree removes the checkpoints. This lists them first: [repository link]

## X

1. `git status` says clean. `git worktree remove` succeeds. Your ignored checkpoints are gone. I built a check for that. #git
2. `npx lastcopy ../worktree` lists what exists nowhere else: ignored and untracked files, detached commits, hidden changes, unpushed work. Exit code 1 if you would lose something.
3. `lastcopy rm` refuses in that case. `--force` prints the full list before it deletes. MIT, no runtime dependencies. [repository link]

## LinkedIn

> Files are ignored by git for many reasons. "Worthless" is only one of them.
>
> lastcopy is a small open source command line tool that answers one question before a git worktree or branch is deleted: what in here exists nowhere else?
>
> [Your own experience here.]
>
> [repository link]

## Directories and lists

Verify before submitting that each still accepts submissions.

| Where | Note |
| :-- | :-- |
| Terminal Trove | Catalogue of terminal tools |
| LibHunt | Indexes open source projects |
| `awesome-git` lists | Read the contribution guide; one pull request per list |

Suggested entry:

> [lastcopy](https://github.com/UjwalAKrishna/lastcopy) - Lists what exists nowhere else before you delete a git worktree or branch.

## Questions to expect

- **`git worktree remove` already checks.** For modified and untracked files, yes. Not for ignored files, detached commits or hidden index changes.
- **`git clean -ndX` shows ignored files.** It does. lastcopy adds sizes, commits, stashes, submodules and an exit code in one step.
- **Is it a backup?** No. It only tells you what to save.
