# Changelog

All notable changes to this project are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows [Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-29

First version, prepared as 1.0.0.

### Added

- Check of a linked worktree, a whole clone or a branch for uncommitted changes, untracked and ignored files, commits that nothing else holds, and stashes
- `lastcopy rm`, which refuses to remove a worktree when something would be lost, and lists everything first with `--force`
- `--allow` and the git setting `lastcopy.allow` for ignored files that can be rebuilt
- `--strict`, `--full` and `--json`
