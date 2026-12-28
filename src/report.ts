import { stripVTControlCharacters } from "node:util";
import type { Finding, TargetReport } from "./types.ts";

export interface RenderOptions {
  color: boolean;
  /** List everything instead of the first items of each kind. */
  full: boolean;
}

const SHOWN_PER_KIND = 10;
const SHOWN_COMMITS = 5;
const PATH_WIDTH = 44;

type Paint = (text: string) => string;

function palette(color: boolean) {
  const paint =
    (open: number, close: number): Paint =>
    (text) =>
      color ? `\x1b[${open}m${text}\x1b[${close}m` : text;
  return {
    bold: paint(1, 22),
    dim: paint(2, 22),
    red: paint(31, 39),
    green: paint(32, 39),
    yellow: paint(33, 39),
  };
}

/** File names and commit subjects are not trusted to be printable. */
export function printable(text: string): string {
  return stripVTControlCharacters(text).replace(
    /[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu,
    (character) =>
      `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ["kB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = "";
  for (const next of units) {
    if (value < 999.95) break;
    value /= 1000;
    unit = next;
  }
  return `${value.toFixed(1)} ${unit}`;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** Name and detail columns of a finding. */
function columns(finding: Finding, kept: boolean): [string, string] {
  switch (finding.kind) {
    case "uncommitted":
      return [finding.path, finding.state];
    case "untracked":
    case "ignored": {
      const size = `${plural(finding.files, "file")}, ${formatBytes(finding.bytes)}`;
      return [
        finding.path,
        [
          size,
          finding.complete ? "" : "at least; not all of it could be read",
          finding.repository ? "holds a git repository" : "",
        ]
          .filter(Boolean)
          .join(", "),
      ];
    }
    case "commits":
      return [
        finding.source,
        `${plural(finding.count, "commit")} ${kept ? "on no remote" : "held by nothing else"}${finding.contentIn ? `, final content is in ${finding.contentIn}` : ""}`,
      ];
    case "stash":
      return [finding.name, `${finding.id.slice(0, 10)} ${finding.subject}`];
    case "linked-worktree":
      return [finding.path, "linked worktree, breaks without this repository"];
    case "submodule":
      return [finding.name, "submodule repository that is not checked out"];
  }
}

function renderFindings(
  findings: readonly Finding[],
  options: RenderOptions,
  kept: boolean,
): string[] {
  const { dim } = palette(options.color);
  const output: string[] = [];
  const kinds = [...new Set(findings.map((finding) => finding.kind))];
  const width = Math.min(
    PATH_WIDTH,
    Math.max(...findings.map((f) => printable(columns(f, kept)[0]).length)),
  );
  for (const kind of kinds) {
    const group = findings.filter((finding) => finding.kind === kind);
    const shown = options.full ? group : group.slice(0, SHOWN_PER_KIND);
    for (const finding of shown) {
      const [name, detail] = columns(finding, kept);
      const suffix =
        finding.submodule && !("path" in finding)
          ? ` (submodule ${finding.submodule})`
          : "";
      output.push(
        `    ${kind.padEnd(15)}  ${printable(name).padEnd(width)}  ${dim(printable(detail + suffix))}`,
      );
      if (finding.kind !== "commits") continue;
      const commits = options.full
        ? finding.commits
        : finding.commits.slice(0, SHOWN_COMMITS);
      for (const { id, subject } of commits) {
        output.push(
          `    ${" ".repeat(15)}  ${dim(`${id.slice(0, 10)} ${printable(subject)}`)}`,
        );
      }
      const older = finding.count - commits.length;
      if (older > 0) {
        output.push(`    ${" ".repeat(15)}  ${dim(`and ${older} older`)}`);
      }
    }
    if (group.length > shown.length) {
      output.push(
        `    ${kind.padEnd(15)}  ${dim(`and ${group.length - shown.length} more, list them with --full`)}`,
      );
    }
  }
  return output;
}

function title(report: TargetReport): string {
  if (report.type === "branch") return `branch ${report.branch}`;
  const state = report.branch ? `branch ${report.branch}` : "detached HEAD";
  const kind = report.type === "worktree" ? "worktree" : "whole repository";
  return `${kind} ${report.path} (${state}${report.locked ? ", locked" : ""})`;
}

export function renderReport(
  report: TargetReport,
  options: RenderOptions,
): string {
  const { bold, green, red, yellow, dim } = palette(options.color);
  const output = [bold(printable(title(report)))];
  const section = (
    heading: string,
    findings: readonly Finding[],
    kept = false,
  ) => {
    if (findings.length === 0) return;
    output.push("", `  ${heading}`, ...renderFindings(findings, options, kept));
  };
  section(red("would be lost"), report.lost);
  section(
    yellow("stays in this repository, but is on no remote"),
    report.kept,
    true,
  );
  section(dim("would be lost, allowed by --allow"), report.allowed);
  output.push(
    "",
    report.lost.length === 0
      ? green(
          report.allowed.length === 0
            ? "Nothing would be lost."
            : "Nothing else would be lost.",
        )
      : red(`${plural(report.lost.length, "item")} would be lost.`),
  );
  return `${output.join("\n")}\n`;
}

export function isSafe(report: TargetReport, strict: boolean): boolean {
  return report.lost.length === 0 && (!strict || report.kept.length === 0);
}

export function renderJson(
  reports: readonly TargetReport[],
  strict: boolean,
  removed?: boolean,
): string {
  const report = {
    version: 1,
    safe: reports.every((target) => isSafe(target, strict)),
    ...(removed === undefined ? {} : { removed }),
    targets: reports,
  };
  return `${JSON.stringify(report, null, 2)}\n`;
}
