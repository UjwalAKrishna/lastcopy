# Distribution plan

Work through the steps in order. Items marked "verify" depend on a third party and were not tested.

## Name

On 2026-12-28 `lastcopy` was free on npm and PyPI, and `lastcopy.pages.dev` did not answer. Check again before publishing.

## Repository metadata

Description:

> Lists what exists nowhere else before you delete a git worktree or branch. Refuses to delete the last copy.

Topics: `git`, `git-worktree`, `worktree`, `cli`, `developer-tools`, `data-loss`, `gitignore`, `git-stash`, `nodejs`, `typescript`

Both are already set. Add the homepage once the site is live:

```sh
gh repo edit UjwalAKrishna/lastcopy --homepage "https://lastcopy.pages.dev"
```

## 1. Continuous integration

GitHub Actions did not start jobs while this version was built, because the account had reached its spending limit. The code was tested on Windows only.

- [ ] Get CI to run, and wait for a green run on Linux and Windows before releasing

## 2. Make the repository public

`release.yml` publishes with provenance, which npm generates only for public repositories.

- [ ] Check the history for anything that should not be public
- [ ] Settings > General > Change visibility
- [ ] Enable private vulnerability reporting (SECURITY.md points to it)

## 3. npm

- [ ] `npm view lastcopy` still returns "not found"
- [ ] GitHub: create the environment `npm`
- [ ] First release: create a short-lived npm token that may publish and add it as the secret `NPM_TOKEN`. npm offers trusted publishing only for a package that exists (verify)
- [ ] After the first release: configure the trusted publisher on npmjs.com (owner `UjwalAKrishna`, repository `lastcopy`, workflow `release.yml`, environment `npm`), then delete the secret and revoke the token

## 4. Release v1.0.0

- [ ] Date the changelog entry, open a pull request from `develop` into `main` and merge it when CI is green
- [ ] Tag `main`: `git tag v1.0.0 && git push origin v1.0.0`
- [ ] Watch `release.yml`: it publishes to npm and creates the GitHub Release
- [ ] In a repository with a worktree, run `npx lastcopy --version` and `npx lastcopy`

## 5. Website

- [ ] `npx wrangler pages project create lastcopy --production-branch main`
- [ ] `npx wrangler pages deploy website --project-name lastcopy`
- [ ] If Cloudflare assigns another address, replace `lastcopy.pages.dev` in `website/`, `package.json` and `scripts/demo/capture.mjs`

## 6. Announce

Use `launch-pack.md` after steps 1 to 5, so that every command and link works. One channel at a time, and stay around to answer.
