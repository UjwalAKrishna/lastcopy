import assert from "node:assert/strict";
import { rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { brief, check, commit, fixture, git, put, report } from "./helpers.ts";

test("a pushed, clean worktree loses nothing", async () => {
  const { clone, worktree } = await fixture();
  const report = await check(clone, [worktree], 0);
  assert.equal(report.type, "worktree");
  assert.equal(report.branch, "feature");
  assert.deepEqual([report.lost, report.kept, report.allowed], [[], [], []]);
});

test("ignored files are reported with count and size", async () => {
  const { clone, worktree } = await fixture();
  await put(worktree, "runs/a/model.bin", "x".repeat(1500));
  await put(worktree, "runs/b.bin", "y".repeat(500));
  await put(worktree, "debug.log", "z");
  assert.equal(git(worktree, "status", "--porcelain"), "");
  const report = await check(clone, [worktree], 1);
  assert.deepEqual(brief(report.lost), [
    "ignored debug.log: 1 files, 1 bytes",
    "ignored runs/: 2 files, 2000 bytes",
  ]);
});

test("the current directory is the default target, also from a subdirectory", async () => {
  const { worktree } = await fixture();
  await put(worktree, "sub/notes.md", "abc");
  const report = await check(join(worktree, "sub"), [], 1);
  assert.deepEqual(brief(report.lost), [
    "untracked sub/notes.md: 1 files, 3 bytes",
  ]);
});

test("uncommitted changes of every sort are reported", async () => {
  const { clone, worktree } = await fixture();
  for (const name of ["gone.txt", "old name.txt", "both.txt"]) {
    await commit(worktree, name);
  }
  git(worktree, "push", "-q");
  await put(worktree, "app.txt", "two\n");
  await put(worktree, "new.txt");
  git(worktree, "add", "new.txt");
  git(worktree, "mv", "old name.txt", "new name.txt");
  await rm(join(worktree, "gone.txt"));
  await put(worktree, "both.txt", "staged\n");
  git(worktree, "add", "both.txt");
  await put(worktree, "both.txt", "then changed\n");
  const report = await check(clone, [worktree], 1);
  assert.deepEqual(brief(report.lost).sort(), [
    "uncommitted app.txt: modified",
    "uncommitted both.txt: modified, staged; then modified",
    "uncommitted gone.txt: deleted",
    "uncommitted new name.txt: renamed, staged",
    "uncommitted new.txt: new, staged",
  ]);
});

test("merge conflicts are reported", async () => {
  const { clone, worktree } = await fixture();
  await commit(clone, "app.txt", "from main");
  await commit(worktree, "app.txt", "from feature");
  git(worktree, "push", "-q");
  assert.throws(() => git(worktree, "merge", "main"));
  const report = await check(clone, [worktree], 1);
  assert.deepEqual(brief(report.lost), ["uncommitted app.txt: merge conflict"]);
});

test("changes hidden from git status are found", async () => {
  const { clone, worktree } = await fixture();
  await commit(worktree, "local.cfg");
  await commit(worktree, "same.cfg");
  git(worktree, "push", "-q");
  git(worktree, "update-index", "--assume-unchanged", "app.txt", "same.cfg");
  git(worktree, "update-index", "--skip-worktree", "local.cfg");
  assert.equal((await check(clone, [worktree], 0)).lost.length, 0);
  await put(worktree, "app.txt", "edited\n");
  await put(worktree, "local.cfg", "edited\n");
  assert.equal(git(worktree, "status", "--porcelain"), "");
  const report = await check(clone, [worktree], 1);
  assert.deepEqual(brief(report.lost), [
    "uncommitted app.txt: changed, hidden by assume-unchanged",
    "uncommitted local.cfg: changed, hidden by skip-worktree",
  ]);
});

test("files outside a sparse checkout are not reported", async () => {
  const { clone, worktree } = await fixture();
  await commit(worktree, "big/data.txt");
  git(worktree, "push", "-q");
  git(worktree, "sparse-checkout", "set", "src");
  assert.equal((await check(clone, [worktree], 0)).lost.length, 0);
});

test("settings that hide untracked files do not hide them here", async () => {
  const { clone, worktree } = await fixture();
  git(clone, "config", "status.showUntrackedFiles", "no");
  await put(worktree, "draft.txt", "1234");
  const report = await check(clone, [worktree], 1);
  assert.deepEqual(brief(report.lost), [
    "untracked draft.txt: 1 files, 4 bytes",
  ]);
});

test("unpushed commits of a branch are kept, and count with --strict", async () => {
  const { clone, worktree } = await fixture();
  await commit(worktree, "a.txt");
  await commit(worktree, "b.txt");
  const report = await check(clone, [worktree], 0);
  assert.deepEqual(report.lost, []);
  assert.deepEqual(brief(report.kept), [
    "commits branch feature: b.txt, a.txt",
  ]);
  await check(clone, [worktree, "--strict"], 1);
});

test("commits on a detached HEAD are lost unless another ref holds them", async () => {
  const { clone, worktree } = await fixture();
  git(worktree, "switch", "-q", "--detach");
  const id = await commit(worktree, "a.txt");
  const report = await check(clone, [worktree], 1);
  assert.deepEqual(brief(report.lost), ["commits detached HEAD: a.txt"]);
  git(clone, "branch", "rescue", id);
  const rescued = await check(clone, [worktree], 0);
  assert.deepEqual(brief(rescued.kept), ["commits detached HEAD: a.txt"]);
});

test("a detached HEAD held by another worktree is not lost, unless both go", async () => {
  const { base, clone, worktree } = await fixture();
  git(worktree, "switch", "-q", "--detach");
  await commit(worktree, "a.txt");
  const twin = join(base, "twin");
  git(worktree, "worktree", "add", "-q", "--detach", twin, "HEAD");
  assert.equal((await check(clone, [worktree], 0)).lost.length, 0);
  const { targets } = await report(clone, [worktree, twin], 1);
  assert.deepEqual(
    targets.map((target) => brief(target.lost)),
    [["commits detached HEAD: a.txt"], ["commits detached HEAD: a.txt"]],
  );
});

test("commits left behind on a detached HEAD are found in the reflog", async () => {
  const { clone, worktree } = await fixture();
  git(worktree, "switch", "-q", "--detach");
  await commit(worktree, "a.txt");
  git(worktree, "switch", "-q", "feature");
  const report = await check(clone, [worktree], 1);
  assert.deepEqual(brief(report.lost), [
    "commits HEAD reflog of this worktree: a.txt",
  ]);
});

test("the reflog is read while HEAD is unborn", async () => {
  const { clone, worktree } = await fixture();
  git(worktree, "switch", "-q", "--detach");
  await commit(worktree, "a.txt");
  git(worktree, "switch", "-q", "--orphan", "empty");
  const report = await check(clone, [worktree], 1);
  assert.equal(report.head, null);
  assert.deepEqual(brief(report.lost), [
    "commits HEAD reflog of this worktree: a.txt",
  ]);
});

test("amended and rebased commits of a branch are not lost with the worktree", async () => {
  const { clone, worktree } = await fixture();
  await commit(clone, "main.txt");
  await commit(worktree, "a.txt");
  git(worktree, "commit", "-q", "--amend", "-m", "amended");
  await commit(worktree, "b.txt", "fixup! amended");
  git(worktree, "rebase", "-q", "-i", "--autosquash", "main");
  const report = await check(clone, [worktree], 0);
  assert.deepEqual(brief(report.kept), [
    "commits branch feature: amended, main.txt",
  ]);
});

test("the autostash of an unfinished rebase is lost", async () => {
  const { clone, worktree } = await fixture();
  await commit(clone, "new.txt", "from main");
  await commit(worktree, "new.txt", "from feature");
  await put(worktree, "app.txt", "dirty\n");
  assert.throws(() => git(worktree, "rebase", "--autostash", "main"));
  const report = await check(clone, [worktree], 1);
  assert.ok(
    brief(report.lost).includes(
      "stash autostash: changes set aside by the unfinished rebase or merge",
    ),
  );
});

test("stashes made on the branch are listed as kept", async () => {
  const { clone, worktree } = await fixture();
  await put(clone, "app.txt", "main work\n");
  git(clone, "stash", "push", "-q", "-m", "not this one");
  await put(worktree, "app.txt", "feature work\n");
  git(worktree, "stash", "push", "-q", "-m", "half done");
  const report = await check(clone, [worktree], 0);
  assert.deepEqual(brief(report.kept), [
    "stash stash@{0}: On feature: half done",
  ]);
});

test("unusual names survive", async () => {
  const { clone, worktree } = await fixture("wörk tree");
  await put(worktree, "nötes und mehr.txt", "12");
  await put(worktree, "runs/日本.bin", "123");
  const report = await check(clone, [worktree], 1);
  assert.deepEqual(brief(report.lost), [
    "untracked nötes und mehr.txt: 1 files, 2 bytes",
    "ignored runs/: 1 files, 3 bytes",
  ]);
});

test("links are counted but not followed", async () => {
  const { base, clone, worktree } = await fixture();
  await put(base, "outside/large.bin", "x".repeat(5000));
  await put(worktree, "runs/small.bin", "1");
  await symlink(
    join(base, "outside"),
    join(worktree, "runs", "link"),
    "junction",
  );
  const report = await check(clone, [worktree], 1);
  assert.deepEqual(brief(report.lost), ["ignored runs/: 2 files, 1 bytes"]);
});

test("a nested repository is marked", async () => {
  const { clone, worktree } = await fixture();
  git(worktree, "init", "-q", "nested");
  await commit(join(worktree, "nested"), "inner.txt");
  const report = await check(clone, [worktree], 1);
  const [finding] = report.lost;
  assert.ok(finding?.kind === "untracked" && finding.repository);
  assert.equal(finding.path, "nested/");
});

test("everything local in a submodule is lost with the worktree", async () => {
  const { clone, worktree } = await fixture();
  const library = await fixture("library work");
  git(
    worktree,
    "submodule",
    "--quiet",
    "add",
    library.remote.replaceAll("\\", "/"),
    "lib",
  );
  git(worktree, "commit", "-q", "-m", "add lib");
  git(worktree, "push", "-q");
  assert.equal((await check(clone, [worktree], 0)).lost.length, 0);

  const lib = join(worktree, "lib");
  await put(lib, "app.txt", "stashed\n");
  git(lib, "stash", "push", "-q");
  git(lib, "switch", "-q", "-c", "side");
  await commit(lib, "side.txt");
  git(lib, "switch", "-q", "main");
  await put(lib, "runs/out.bin", "123");
  await put(lib, "app.txt", "edited\n");
  const report = await check(clone, [worktree], 1);
  assert.deepEqual(brief(report.lost).slice(0, 3), [
    "uncommitted lib/app.txt: modified",
    "ignored lib/runs/: 1 files, 3 bytes",
    "commits branch side: side.txt",
  ]);
  assert.match(brief(report.lost)[3] ?? "", /^stash stash@\{0\}: WIP on main/);
  assert.ok(report.lost.every((finding) => finding.submodule === "lib"));

  git(worktree, "submodule", "--quiet", "deinit", "--force", "lib");
  const hidden = await check(clone, [worktree], 1);
  assert.deepEqual(brief(hidden.lost), ["submodule lib"]);
});
