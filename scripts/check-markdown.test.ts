import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";

const SCRIPT = resolve(import.meta.dirname, "check-markdown.sh");

let root = "";
const write = (file: string, text: string) => writeFileSync(join(root, file), text);
const run = () => {
  const result = Bun.spawnSync(["sh", SCRIPT], { cwd: root });
  return { exitCode: result.exitCode, problems: result.stderr.toString().split("\n").slice(0, -2) };
};
const releasePlease = (skip: boolean) =>
  write(
    "release-please-config.json",
    JSON.stringify({ "skip-changelog": skip, packages: { ".": {} } }),
  );

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "keypin-markdown-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  write("README.md", "# keypin\n\nline\n");
  write("my notes.md", "one\n");
  write("markdown-limits.txt", "3 README.md\n1 my notes.md\n");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("passes when every Markdown file is listed and within its limit", () => {
  expect(run()).toEqual({ exitCode: 0, problems: [] });
});

test("fails on an unlisted file, a file past its limit and a listed file that's gone", () => {
  write("PLAN.md", "plan\n");
  write("README.md", "# keypin\n\nline\nline\n");
  rmSync(join(root, "my notes.md"));
  expect(run()).toEqual({
    exitCode: 1,
    problems: [
      "PLAN.md is not in markdown-limits.txt.",
      "README.md has 4 lines; the limit is 3.",
      "my notes.md is in markdown-limits.txt but doesn't exist. Remove it from the list.",
    ],
  });
});

test("exempts the changelog only when release-please writes one", () => {
  write("CHANGELOG.md", "## 1.0.0\n");
  releasePlease(false);
  expect(run().exitCode).toBe(0);
  releasePlease(true);
  expect(run()).toEqual({ exitCode: 1, problems: ["CHANGELOG.md is not in markdown-limits.txt."] });
});
