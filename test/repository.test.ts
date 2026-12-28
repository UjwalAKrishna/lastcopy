import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { brief, check, commit, fixture, git, put, report } from "./helpers.ts";

test("a whole clone loses unpushed branches, tags and stashes", async () => {
  const { clone, worktree } = await fixture();
  git(clone, "worktree", "remove", worktree);
  assert.equal((await check(clone, [], 0)).type, "repository");

  git(clone, "switch", "-q", "-c", "idea");
  await commit(clone, "idea.txt");
  git(clone, "switch", "-q", "--detach", "main");
  await commit(clone, "tagged.txt");
  git(clone, "tag", "keep");
  git(clone, "switch", "-q", "main");
  await put(clone, "app.txt", "wip\n");
  git(clone, "stash", "push", "-q", "-m", "later");
  const { lost, kept } = await check(clone, [], 1);
  assert.deepEqual(kept, []);
  assert.deepEqual(brief(lost), [
    "commits branch idea: idea.txt",
    "commits tag keep: tagged.txt",
    "stash stash@{0}: On main: later",
  ]);
});

test("linked worktrees and their detached commits depend on the clone", async () => {
  const { clone, worktree } = await fixture();
  git(worktree, "switch", "-q", "--detach");
  await commit(worktree, "a.txt");
  const { lost } = await check(clone, [], 1);
  assert.equal(lost.length, 2);
  assert.match(brief(lost)[0] ?? "", /^commits detached HEAD in .*: a\.txt$/);
  assert.equal(brief(lost)[1], "linked-worktree");
});

test("without a remote every commit is the last copy", async () => {
  const { base } = await fixture();
  git(base, "init", "-q", "solo");
  const solo = join(base, "solo");
  assert.equal((await check(solo, [], 0)).head, null);
  await commit(solo, "a.txt");
  assert.deepEqual(brief((await check(solo, [], 1)).lost), [
    "commits branch main: a.txt",
  ]);
});

test("long histories list 50 commits and count all", async () => {
  const { clone } = await fixture();
  git(clone, "switch", "-q", "-c", "long");
  for (let i = 0; i < 53; i++) {
    git(clone, "commit", "-q", "--allow-empty", "-m", `c${i}`);
  }
  git(clone, "switch", "-q", "main");
  const [finding] = (await check(clone, ["--branch", "long"], 1)).lost;
  assert.ok(finding?.kind === "commits");
  assert.equal(finding.count, 53);
  assert.equal(finding.commits.length, 50);
  assert.equal(finding.commits[0]?.subject, "c52");
});

test("a branch loses only commits that nothing else holds", async () => {
  const { clone } = await fixture();
  git(clone, "switch", "-q", "-c", "one");
  await commit(clone, "a.txt");
  git(clone, "switch", "-q", "-c", "two");
  await commit(clone, "b.txt");
  git(clone, "switch", "-q", "main");
  const one = await check(clone, ["--branch", "one"], 0);
  assert.equal(one.type, "branch");
  assert.deepEqual(brief(one.kept), ["commits branch one: a.txt"]);
  const two = await check(clone, ["--branch", "two"], 1);
  assert.deepEqual(brief(two.lost), ["commits branch two: b.txt"]);
  assert.deepEqual(brief(two.kept), ["commits branch two: a.txt"]);
});

test("branches deleted together do not vouch for each other", async () => {
  const { clone } = await fixture();
  git(clone, "switch", "-q", "-c", "one");
  await commit(clone, "a.txt");
  git(clone, "branch", "two");
  git(clone, "switch", "-q", "main");
  await check(clone, ["--branch", "one"], 0);
  const { targets } = await report(
    clone,
    ["--branch", "one", "--branch", "two"],
    1,
  );
  assert.deepEqual(
    targets.map((target) => brief(target.lost)),
    [["commits branch one: a.txt"], ["commits branch two: a.txt"]],
  );
});

test("a worktree and its branch can be checked together", async () => {
  const { clone, worktree } = await fixture();
  await commit(worktree, "a.txt");
  await check(clone, [worktree], 0);
  const { targets } = await report(clone, [worktree, "--branch", "feature"], 1);
  assert.deepEqual(
    targets.map((target) => target.type),
    ["worktree", "branch"],
  );
});

test("a squash-merged branch is still listed, with a note", async () => {
  const { clone } = await fixture();
  git(clone, "switch", "-q", "-c", "topic");
  await commit(clone, "a.txt");
  await commit(clone, "b.txt");
  git(clone, "switch", "-q", "main");
  await commit(clone, "unrelated.txt");
  git(clone, "push", "-q");
  const contentIn = async () => {
    const [finding] = (await check(clone, ["--branch", "topic"], 1)).lost;
    assert.ok(finding?.kind === "commits");
    assert.equal(finding.count, 2);
    return finding.contentIn;
  };
  assert.equal(await contentIn(), undefined);
  git(clone, "merge", "-q", "--squash", "topic");
  git(clone, "commit", "-q", "-m", "topic (squashed)");
  git(clone, "push", "-q");
  assert.equal(await contentIn(), "origin/main");
});
