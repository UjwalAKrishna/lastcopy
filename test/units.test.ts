import assert from "node:assert/strict";
import { test } from "node:test";
import { createAllowMatcher } from "../src/allow.ts";
import { formatBytes, printable } from "../src/report.ts";

test("allow patterns", () => {
  const cases: [string, string, boolean][] = [
    ["node_modules", "node_modules/", true],
    ["node_modules/", "packages/a/node_modules/", true],
    ["node_modules", "node_modules_backup/", false],
    ["*.log", "logs/debug.log", true],
    ["*.log", "logs/", false],
    ["dist", "dist/index.js", true],
    ["build/cache", "build/cache/x", true],
    ["build/cache", "build/", false],
    ["build/cache", "other/build/cache/", false],
    ["/dist", "dist/", true],
    ["/dist", "packages/dist/", false],
    ["a?c", "abc", true],
    ["a.c", "abc", false],
  ];
  for (const [pattern, path, expected] of cases) {
    assert.equal(
      createAllowMatcher([pattern])(path),
      expected,
      `${pattern} on ${path}`,
    );
  }
  assert.equal(createAllowMatcher([])("node_modules/"), false);
  for (const pattern of ["", "/", "a\\b", "a//b", "../x", "**"]) {
    assert.throws(() => createAllowMatcher([pattern]), /does not support/);
  }
});

test("byte sizes", () => {
  assert.deepEqual([0, 999, 1000, 999_949, 999_950, 2.9e9].map(formatBytes), [
    "0 B",
    "999 B",
    "1.0 kB",
    "999.9 kB",
    "1.0 MB",
    "2.9 GB",
  ]);
});

test("printable escapes what a terminal would act on", () => {
  assert.equal(printable("a\x1b[31mb\nc\u202ed"), "ab\\u000ac\\u202ed");
});
