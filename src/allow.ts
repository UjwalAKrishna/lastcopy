/** Matches ignored paths against --allow patterns. */
export type AllowMatcher = (path: string) => boolean;

function segmentPattern(segment: string): RegExp {
  const source = segment
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replaceAll("*", ".*")
    .replaceAll("?", ".");
  return new RegExp(`^${source}$`, "su");
}

export function createAllowMatcher(patterns: readonly string[]): AllowMatcher {
  const matchers = patterns.map((pattern): AllowMatcher => {
    const trimmed = pattern.replace(/^\.\//, "").replace(/\/+$/, "");
    const anchored = trimmed.includes("/");
    const parts = trimmed.replace(/^\//, "").split("/");
    if (
      pattern.includes("\\") ||
      parts.some((part) => part === "" || part === ".." || part.includes("**"))
    ) {
      throw new Error(
        `--allow does not support the pattern "${pattern}". Use a name such as node_modules or a path such as build/cache, with * and ? inside a segment`,
      );
    }
    const tests = parts.map(segmentPattern);
    return (path) => {
      const segments = path.replace(/\/$/, "").split("/");
      if (anchored) {
        return tests.every((test, i) => {
          const segment = segments[i];
          return segment !== undefined && test.test(segment);
        });
      }
      return segments.some((segment) => tests[0]?.test(segment));
    };
  });
  return (path) => matchers.some((matches) => matches(path));
}
