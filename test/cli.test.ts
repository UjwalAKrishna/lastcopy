import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { check, commit, fixture, git, lastcopy, put } from "./helpers.ts";

test("prints a readable report", async () => {
  const { clone, worktree } = await fixture();
  await commit(worktree, "a.txt", "add parser");
  await put(worktree, "runs/model.bin", "x".repeat(2048));
  const { code, stdout } = await lastcopy(clone, [worktree]);
  assert.equal(code, 1);
  const lines = stdout.split("\n");
  assert.match(lines[0] ?? "", /^worktree .*work \(branch feature\)$/);
  assert.deepEqual(lines.slice(1, 6), [
    "",
    "  would be lost",
    "    ignored          runs/  1 file, 2.0 kB",
    "",
    "  stays in this repository, but is on no remote",
  ]);
  assert.equal(
    lines[6],
    "    commits          branch feature  1 commit on no remote",
  );
  assert.match(lines[7] ?? "", /^ {21}[0-9a-f]{10} add parser$/);
  assert.equal(lines[9], "1 item would be lost.");
  assert.match(lines[10] ?? "", /--allow node_modules/);
});

test("colour is off in a pipe, and follows FORCE_COLOR and NO_COLOR", async () => {
  const { clone, worktree } = await fixture();
  const coloured = async (args: string[], env: NodeJS.ProcessEnv) =>
    (await lastcopy(clone, [worktree, ...args], { env })).stdout.includes(
      "\x1b[",
    );
  assert.equal(await coloured([], {}), false);
  assert.equal(await coloured([], { FORCE_COLOR: "1" }), true);
  assert.equal(await coloured(["--no-color"], { FORCE_COLOR: "1" }), false);
  assert.equal(await coloured([], { FORCE_COLOR: "1", NO_COLOR: "1" }), false);
});

test("control characters in commit subjects are not printed", async () => {
  const { clone, worktree } = await fixture();
  await commit(worktree, "a.txt", "evil \x1b[2J\x07 subject");
  const { stdout } = await lastcopy(clone, [worktree]);
  assert.ok(!stdout.includes("\x1b") && !stdout.includes("\x07"));
  assert.match(stdout, /evil .*subject/);
});

test("allow patterns can be stored in git config", async () => {
  const { clone, worktree } = await fixture();
  await put(worktree, "node_modules/x/index.js");
  await check(clone, [worktree], 1);
  git(clone, "config", "--add", "lastcopy.allow", "node_modules/");
  const report = await check(clone, [worktree], 0);
  assert.equal(report.allowed.length, 1);
});

test("--allow never covers untracked files", async () => {
  const { clone, worktree } = await fixture();
  await put(worktree, "notes.md");
  await check(clone, [worktree, "--allow", "notes.md", "--allow", "*"], 1);
});

test("git variables from a hook do not redirect the check", async () => {
  const { clone, worktree } = await fixture();
  await put(worktree, "notes.md");
  const { code, stdout } = await lastcopy(clone, [worktree], {
    env: { GIT_DIR: join(clone, ".git"), GIT_WORK_TREE: clone },
  });
  assert.equal(code, 1);
  assert.match(stdout, /notes\.md/);
});

test("mistakes and failures exit with 2 and never with 0", async () => {
  const { base, clone, worktree } = await fixture();
  const cases: [string, string[], RegExp][] = [
    [clone, ["--nope"], /--nope/],
    [clone, [worktree, "--force"], /only applies to lastcopy rm/],
    [clone, ["rm"], /exactly one worktree/],
    [clone, ["rm", worktree, worktree], /exactly one worktree/],
    [clone, ["rm", worktree, "--branch", "feature"], /--branch cannot/],
    [clone, ["--branch", "missing"], /no local branch named "missing"/],
    [clone, ["missing"], /missing is not a directory/],
    [clone, [worktree, "--allow", "a/**"], /does not support/],
    [base, [], /not a git repository/],
  ];
  for (const [cwd, args, message] of cases) {
    const result = await lastcopy(cwd, args);
    assert.equal(result.code, 2, args.join(" "));
    assert.match(result.stderr, message);
    assert.equal(result.stdout, "");
  }
});

test("a damaged repository is an error, not a clean result", async () => {
  const { clone, worktree } = await fixture();
  const gitDir = git(worktree, "rev-parse", "--absolute-git-dir");
  await put(gitDir, "index", "not an index");
  const result = await lastcopy(clone, ["rm", worktree]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /index file/);
});

test("a missing git command is explained", async () => {
  const { clone } = await fixture();
  const result = await lastcopy(clone, ["."], {
    env: { PATH: clone, Path: clone },
  });
  assert.equal(result.code, 2);
  assert.match(result.stderr, /Is it installed and on PATH/);
});

test("--help and --version", async () => {
  const { clone } = await fixture();
  const help = await lastcopy(clone, ["--help"]);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /^Usage: lastcopy/);
  const manifest = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  const version = await lastcopy(clone, ["--version"]);
  assert.equal(version.stdout, `${manifest.version}\n`);
});
