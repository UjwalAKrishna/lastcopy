import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { commit, fixture, git, lastcopy, put, report } from "./helpers.ts";

const registered = (clone: string) =>
  git(clone, "worktree", "list", "--porcelain").split("worktree ").length - 1;

test("rm removes a worktree that loses nothing and keeps the branch", async () => {
  const { clone, worktree } = await fixture();
  const id = await commit(worktree, "a.txt");
  const result = await lastcopy(clone, ["rm", worktree]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Nothing would be lost\.\nRemoved /);
  assert.equal(existsSync(worktree), false);
  assert.equal(registered(clone), 1);
  assert.equal(git(clone, "rev-parse", "feature"), id);
});

const losses: [string, (worktree: string) => Promise<unknown>][] = [
  ["ignored files", (w) => put(w, "runs/model.bin")],
  ["untracked files", (w) => put(w, "notes.md")],
  ["uncommitted changes", (w) => put(w, "app.txt", "edited\n")],
  [
    "hidden changes",
    (w) => {
      git(w, "update-index", "--skip-worktree", "app.txt");
      return put(w, "app.txt", "edited\n");
    },
  ],
  [
    "detached commits",
    (w) => {
      git(w, "switch", "-q", "--detach");
      return commit(w, "a.txt");
    },
  ],
];

for (const [name, prepare] of losses) {
  test(`rm refuses because of ${name}, and --force lists them first`, async () => {
    const { clone, worktree } = await fixture();
    await prepare(worktree);
    const refused = await lastcopy(clone, ["rm", worktree]);
    assert.equal(refused.code, 1, refused.stderr);
    assert.match(refused.stdout, /1 item would be lost\.\nRefused, nothing/);
    assert.ok(existsSync(join(worktree, "app.txt")));
    assert.equal(registered(clone), 2);

    const forced = await lastcopy(clone, ["rm", worktree, "--force"]);
    assert.equal(forced.code, 0, forced.stderr);
    assert.match(
      forced.stdout,
      /would be lost\n(?:.*\n)*1 item would be lost\.\nRemoved /,
    );
    assert.equal(existsSync(worktree), false);
    assert.equal(registered(clone), 1);
  });
}

test("--force names every item, however many there are", async () => {
  const { clone, worktree } = await fixture();
  const names = Array.from({ length: 25 }, (_, i) => `file-${i}.md`);
  for (const name of names) await put(worktree, name);
  const refused = await lastcopy(clone, ["rm", worktree]);
  assert.match(refused.stdout, /and 15 more, list them with --full/);
  const forced = await lastcopy(clone, ["rm", worktree, "--force"]);
  assert.equal(forced.code, 0, forced.stderr);
  for (const name of names) assert.ok(forced.stdout.includes(` ${name} `));
});

test("--force deletes nothing when the list cannot be written", async () => {
  const { clone, worktree } = await fixture();
  await put(worktree, "runs/model.bin", "precious");
  const result = await lastcopy(clone, ["rm", worktree, "--force"], {
    closeStdout: true,
  });
  assert.equal(result.code, 2);
  assert.equal(
    await readFile(join(worktree, "runs/model.bin"), "utf8"),
    "precious",
  );
  assert.equal(registered(clone), 2);
});

test("rm --strict refuses unpushed commits", async () => {
  const { clone, worktree } = await fixture();
  await commit(worktree, "a.txt");
  const refused = await lastcopy(clone, ["rm", worktree, "--strict"]);
  assert.equal(refused.code, 1, refused.stderr);
  assert.ok(existsSync(worktree));
  git(worktree, "push", "-q");
  const removed = await lastcopy(clone, ["rm", worktree, "--strict"]);
  assert.equal(removed.code, 0, removed.stderr);
});

test("rm accepts allowed ignored files and still names them", async () => {
  const { clone, worktree } = await fixture();
  await put(worktree, "node_modules/x/index.js");
  await put(worktree, "runs/model.bin");
  const args = ["rm", worktree, "--allow", "node_modules"];
  assert.equal((await lastcopy(clone, args)).code, 1);
  assert.ok(existsSync(join(worktree, "node_modules/x/index.js")));
  const result = await lastcopy(clone, [...args, "--allow", "runs"]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /allowed by --allow\n.*node_modules\//);
  assert.match(result.stdout, /Nothing else would be lost\./);
  assert.equal(existsSync(worktree), false);
});

test("rm never takes the main worktree, a subdirectory or a wrong path", async () => {
  const { base, clone, worktree } = await fixture();
  await put(worktree, "sub/keep.txt");
  const attempts: [string, RegExp][] = [
    [clone, /not a linked worktree/],
    [join(worktree, "sub"), /not the root of a worktree/],
    [join(base, "missing"), /is not a directory/],
    [base, /not a git repository/],
  ];
  for (const [path, message] of attempts) {
    const result = await lastcopy(base, ["rm", path, "--force"]);
    assert.equal(result.code, 2, path);
    assert.match(result.stderr, message);
  }
  assert.ok(existsSync(join(clone, "app.txt")));
  assert.ok(existsSync(join(worktree, "sub/keep.txt")));
});

test("rm never takes a locked worktree or the one it runs in", async () => {
  const { clone, worktree } = await fixture();
  for (const cwd of [worktree, join(worktree, "sub")]) {
    await put(worktree, "sub/keep.txt");
    const inside = await lastcopy(cwd, ["rm", worktree, "--force"]);
    assert.equal(inside.code, 2);
    assert.match(inside.stderr, /current directory is inside/);
  }
  git(clone, "worktree", "lock", worktree);
  const locked = await lastcopy(clone, ["rm", worktree, "--force"]);
  assert.equal(locked.code, 2);
  assert.match(locked.stderr, /is locked/);
  assert.ok(existsSync(join(worktree, "sub/keep.txt")));
});

test("rm leaves the decision about submodules to git unless forced", async () => {
  const { clone, worktree } = await fixture();
  const library = await fixture();
  const url = library.remote.replaceAll("\\", "/");
  git(worktree, "submodule", "--quiet", "add", url, "lib");
  git(worktree, "commit", "-q", "-m", "add lib");
  const refused = await lastcopy(clone, ["rm", worktree]);
  assert.equal(refused.code, 2);
  assert.match(refused.stderr, /containing submodules cannot be/);
  assert.ok(existsSync(join(worktree, "lib/app.txt")));
  const forced = await lastcopy(clone, ["rm", worktree, "--force"]);
  assert.equal(forced.code, 0, forced.stderr);
  assert.equal(existsSync(worktree), false);
});

test("rm --json reports the outcome, and lists a forced loss on stderr", async () => {
  const { clone, worktree } = await fixture();
  await put(worktree, "runs/model.bin");
  const refused = await report(clone, ["rm", worktree], 1);
  assert.deepEqual([refused.safe, refused.removed], [false, false]);
  const result = await lastcopy(clone, ["rm", worktree, "--force", "--json"]);
  assert.equal(result.code, 0);
  assert.match(result.stderr, /would be lost\n.*runs\//);
  assert.equal(JSON.parse(result.stdout).removed, true);
  assert.equal(existsSync(worktree), false);
});

test("rm does not delete through a link", async () => {
  const { base, clone, worktree } = await fixture();
  await put(base, "outside/keep.txt", "precious");
  await symlink(
    join(base, "outside"),
    join(worktree, "node_modules"),
    "junction",
  );
  const result = await lastcopy(clone, ["rm", worktree, "--force"]);
  assert.equal(
    await readFile(join(base, "outside/keep.txt"), "utf8"),
    "precious",
  );
  // git on Windows leaves the junction behind. That must not look like success.
  assert.equal(result.code, existsSync(worktree) ? 2 : 0, result.stderr);
  if (result.code === 2) assert.match(result.stderr, /left files behind/);
});
