import { beforeAll, expect, test } from "vite-plus/test";
import { lintFiles } from "./lint";

const HEADER = 'import { expect } from "vite-plus/test";\n';
const source = (code: string) => `${HEADER}${code}\nexport {};\n`;
const COPIED = 'expect("x").toBe("one\\ntwo\\nthree\\nfour\\n");';

const allowed: Record<string, string> = {
  "one-line.ts": 'expect("x").toBe("one line");',
  "three-lines.ts": 'expect("x").toContain("first\\nsecond\\nthird\\n");',
  "three-joined.ts": 'expect("x").toBe(["a", "b", "c"].join("\\n"));',
  "trailing-empty-entry.ts": 'expect("x").toBe(["one", "two", "three", ""].join("\\n"));',
  "interpolated-separator.ts":
    'const indent = "  ";\nexpect("x").toBe(["one", "two", "three"].join(`\\n${indent}\\n`));',
  "dynamic-entry.ts":
    'declare const middle: string;\nexpect("x").toBe(["one", middle, "three", ""].join("\\n"));',
  "empty-spread.ts":
    'declare const rows: string[];\nexpect("x").toBe(["one", "two\\nthree", ...rows].join("\\n- "));',
  "not-an-assertion.ts":
    'declare const fixture: { toContain(text: string): void };\nfixture.toContain("one\\ntwo\\nthree\\nfour\\n");',
  "array-value.ts": 'expect(["a", "b", "c", "d"]).toEqual(["a", "b", "c", "d"]);',
  "number.ts": "expect(1).toBe(1);",
  "null-entry.ts": 'expect("x").toBe(["one", null, "three", "four"].join("\\n"));',
  "template-value-line.ts":
    'declare const middle: string;\nexpect("x").toBe(`one\\n${middle}\\nthree\\nfour`);',
  "joined-value-line.ts":
    'declare const middle: string;\nexpect("x").toBe(["one", middle, "three", "four"].join("\\n"));',
  "only-values.ts":
    "declare const a: string, b: string, c: string, d: string;\nexpect(a).toBe(`${a}\\n${b}\\n${c}\\n${d}`);",
  "implicit-separator.ts":
    'declare const first: string, last: string;\nexpect("x").toBe(["Names:", [first, last].join(), "Status:", "Ready"].join("\\n"));',
};

const rejected: Record<string, string> = {
  "string.ts": COPIED,
  "joined.ts": 'expect("x").toContain(["a", "b", "c", "d"].join("\\n"));',
  "joined-with-newlines.ts": 'expect("x").toBe(["one\\ntwo", "three\\nfour"].join("\\n"));',
  "template.ts": 'expect("x").toEqual(`one\ntwo\nthree\nfour`);',
  "negated.ts": 'expect("x").not.toBe("one\\ntwo\\nthree\\nfour\\n");',
  "soft.ts": 'expect.soft("x").toEqual("one\\ntwo\\nthree\\nfour\\n");',
  "interpolated-entry.ts":
    'declare const name: string;\nexpect("x").toBe([`one\\ntwo ${name}`, "three", "four"].join("\\n"));',
  "joined-with-spread.ts":
    'declare const rest: string[];\nexpect("x").toBe(["one", "two", "three", "four", ...rest].join("\\n"));',
  "template-with-value.ts": 'expect("x").toStrictEqual(`one\n${"two"}\nthree\nfour`);',
  "concatenated.ts": 'expect("x").toBe("one\\n" + "two\\n" + "three\\n" + "four\\n");',
  "number-in-template.ts": 'expect("x").toBe(`one\\n${42}\\nthree\\nfour`);',
  "nul-line.ts": 'expect("x").toBe("one\\ntwo\\nthree\\n\\0");',
};

const TESTS = "apps/cli/tests";
const elsewhere = [
  "apps/cli/src/copied.ts",
  "packages/core/src/copied.test.ts",
  "scripts/copied.test.ts",
];
const EXEMPT = "packages/core/tests/sigv4.test.ts";

let flagged = new Map<string, number>();

beforeAll(async () => {
  const files: Record<string, string> = {};
  for (const [name, code] of Object.entries({ ...allowed, ...rejected }))
    files[`${TESTS}/${name}`] = source(code);
  for (const path of [...elsewhere, EXEMPT]) files[path] = source(COPIED);
  flagged = new Map();
  for (const { file, code } of await lintFiles(files))
    if (code === "keypin(no-hand-copied-output)") flagged.set(file, (flagged.get(file) ?? 0) + 1);
}, 30_000);

test.each(Object.entries(allowed))("a test may write %s: %s", (name) => {
  expect(flagged.get(`${TESTS}/${name}`)).toBeUndefined();
});

test.each(Object.entries(rejected))("a test may not write %s: %s", (name) => {
  expect(flagged.get(`${TESTS}/${name}`)).toBe(1);
});

test.each(elsewhere)("%s is checked too", (path) => {
  expect(flagged.get(path)).toBe(1);
});

test(`${EXEMPT} may write out AWS's published signatures`, () => {
  expect(flagged.get(EXEMPT)).toBeUndefined();
});
