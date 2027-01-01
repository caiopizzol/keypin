import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";

const SCRIPT = resolve(import.meta.dirname, "check-typescript-only.sh");

let root = "";
const write = (file: string) => writeFileSync(join(root, file), "export {};\n");
const run = () => {
  const result = Bun.spawnSync(["sh", SCRIPT], { cwd: root });
  return { exitCode: result.exitCode, files: result.stderr.toString().split("\n").slice(1, -1) };
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "keypin-typescript-only-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  mkdirSync(join(root, "src"));
  write("src/main.ts");
  write("src/types.d.ts");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("passes when every source file is .ts", () => {
  write("data.json");
  expect(run()).toEqual({ exitCode: 0, files: [] });
});

test.each(["js", "mjs", "cjs", "jsx", "tsx", "mts", "cts", "d.mts", "TS", "TSX", "JS"])(
  "fails on a .%s file",
  (extension) => {
    write(`src/other.${extension}`);
    expect(run()).toEqual({ exitCode: 1, files: [`src/other.${extension}`] });
  },
);
