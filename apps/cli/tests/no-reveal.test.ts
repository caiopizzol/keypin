import { beforeAll, expect, test } from "vite-plus/test";
import { lintFiles } from "./lint";
import { repoPath } from "../../../lint-plugin";

const SECRET = "type Secret = { reveal(): string };\ndeclare const secret: Secret;\n";
const REVEALS = "export const value = secret.reveal();";

const leaks: Record<string, string> = {
  "leak-dot.ts": "export const value = secret.reveal();",
  "leak-optional.ts": "export const value = secret?.reveal();",
  "leak-bracket.ts": 'export const value = secret["reveal"]();',
  "leak-template.ts": "export const value = secret[`reveal`]();",
  "leak-method-as-value.ts": "export const show = secret.reveal;",
  "leak-destructure.ts": "const { reveal } = secret;\nexport const value = reveal();",
  "leak-destructure-computed.ts":
    'const { ["reveal"]: show } = secret;\nexport const value = show();',
  "leak-destructure-quoted.ts":
    'const { "\\u0072eveal": show } = secret;\nexport const value = show.call(secret);',
};

const allowed = [
  "packages/connectors/src/onepassword/backend.ts",
  "packages/connectors/src/github/github.ts",
  "packages/connectors/src/cloudflare/cloudflare.ts",
  "packages/connectors/src/resend/resend.ts",
  "packages/core/src/secret.ts",
  "apps/cli/tests/fakes.ts",
  "packages/core/tests/secret.test.ts",
];

const forbidden = [
  "apps/cli/src/commands/publish.ts",
  "packages/provider-cloudflare/src/tokens.ts",
  "apps/cli/src/publishing.ts",
  "packages/core/src/plan.ts",
  "packages/connectors/scripts/resend/dump.ts",
  "packages/connectors/src/dump.ts",
  "apps/cli/src/tests/helper.ts",
];

const COMMANDS = "apps/cli/src/commands";
const COMPARES = `${COMMANDS}/compare.ts`;
const OTHER_METHODS =
  "type Secret = { equals(o: Secret): boolean; isEmpty(): boolean; includes(t: string): boolean };\ndeclare const a: Secret;\ndeclare const b: Secret;\nexport const ok = a.equals(b) || a.isEmpty() || a.includes('$');";

let flagged = new Map<string, number>();

beforeAll(async () => {
  const files: Record<string, string> = { [COMPARES]: SECRET + OTHER_METHODS + "\n" };
  for (const [name, code] of Object.entries(leaks))
    files[`${COMMANDS}/${name}`] = SECRET + code + "\n";
  for (const path of [...allowed, ...forbidden]) files[path] = SECRET + REVEALS + "\n";
  flagged = new Map();
  for (const { file, code } of await lintFiles(files, "tests/packages/apps/keypin"))
    if (code === "keypin(no-reveal)") flagged.set(file, (flagged.get(file) ?? 0) + 1);
}, 30_000);

test.each(Object.keys(leaks))("a command can't reach the value through %s", (name) => {
  expect(flagged.get(`${COMMANDS}/${name}`)).toBe(1);
});

test.each(allowed)("%s may reveal", (path) => {
  expect(flagged.get(path)).toBeUndefined();
});

test.each(forbidden)("%s may not reveal", (path) => {
  expect(flagged.get(path)).toBe(1);
});

test("Secret's own comparisons pass", () => {
  expect(flagged.get(COMPARES)).toBeUndefined();
});

test("a Windows path is taken from the same repo root", () => {
  const plugin = "file:///C:/work/my%20keys/keypin/lint-plugin.ts";
  expect(repoPath("C:\\work\\my keys\\keypin\\apps\\cli\\tests\\fakes.ts", plugin)).toBe(
    "apps/cli/tests/fakes.ts",
  );
  expect(repoPath("C:\\tests\\keypin\\apps\\cli\\src\\main.ts", plugin)).toBe(
    "C:/tests/keypin/apps/cli/src/main.ts",
  );
});
