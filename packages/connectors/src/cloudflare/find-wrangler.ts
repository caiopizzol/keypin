import { access, constants, readdir, readFile } from "node:fs/promises";
import { delimiter, dirname, join, relative, resolve, sep } from "node:path";
import { isRecord, shellWord } from "@keypin/core";
import { WRANGLER_FILES } from "./wrangler";

export interface InstallAdvice {
  readonly install: string;
  readonly login: string;
}

interface Manager {
  readonly add: string;
  readonly install: string;
  readonly run: string;
}

const NPM: Manager = { add: "npm i -D wrangler", install: "npm install", run: "npx wrangler" };
const PNPM: Manager = {
  add: "pnpm add -D wrangler",
  install: "pnpm install",
  run: "pnpm exec wrangler",
};
const BUN: Manager = { add: "bun add -d wrangler", install: "bun install", run: "bunx wrangler" };
const YARN: Manager = {
  add: "yarn add -D wrangler",
  install: "yarn install",
  run: "yarn wrangler",
};

export const INSTALL_IN_PROJECT: InstallAdvice = {
  install: `install wrangler in the project (${NPM.add})`,
  login: `${NPM.run} login`,
};

const LOCKFILES: readonly (readonly [string, Manager])[] = [
  ["pnpm-lock.yaml", PNPM],
  ["yarn.lock", YARN],
  ["bun.lock", BUN],
  ["bun.lockb", BUN],
  ["package-lock.json", NPM],
];

export async function configFolders(folder: string): Promise<string[]> {
  const found: string[] = [];
  const visit = async (dir: string) => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    if (entries.some((entry) => entry.isFile() && WRANGLER_FILES.includes(entry.name)))
      found.push(dir);
    for (const name of await folders(dir)) await visit(join(dir, name));
  };
  await visit(folder);
  return found;
}

export async function wranglers(
  folder: string,
  path: string,
  configs: readonly string[],
): Promise<string[]> {
  const candidates = [
    ...configs.flatMap((config) => upward(config, folder)),
    ...upward(folder, null),
    ...path
      .split(delimiter)
      .filter(Boolean)
      .map((dir) => resolve(dir, "wrangler")),
    ...(await workspaces(folder)).map((dir) => join(dir, "node_modules", ".bin", "wrangler")),
  ];
  const found: string[] = [];
  for (const candidate of new Set(candidates))
    if (await executable(candidate)) found.push(candidate);
  return found;
}

export async function findWrangler(folder: string, path: string): Promise<string | null> {
  return (await wranglers(folder, path, await configFolders(folder)))[0] ?? null;
}

export async function installAdvice(
  folder: string,
  configs: readonly string[],
): Promise<InstallAdvice> {
  let at = shared(configs) ?? folder;
  while (at !== folder && !(await exists(join(at, "package.json")))) at = dirname(at);
  const declaring = await listingWrangler([
    ...configs.flatMap((config) => upTo(config, folder)),
    ...upTo(at, folder),
  ]);
  if (declaring !== null) {
    const { manager, dir } = await lockfileManager(declaring);
    const root = dir !== null && (dir === declaring || (await isWorkspace(dir))) ? dir : declaring;
    const run = root === folder ? manager.install : `cd ${shellWord(root)} && ${manager.install}`;
    return {
      install: `install the project's dependencies (${run})`,
      login: `cd ${shellWord(declaring)} && ${manager.run} login`,
    };
  }
  const { manager } = await lockfileManager(at);
  const login = `cd ${shellWord(at)} && ${manager.run} login`;
  const workspace = manager === PNPM && (await exists(join(at, "pnpm-workspace.yaml")));
  const where = at === folder ? null : relative(folder, at);
  return {
    install: `install wrangler in ${where ?? "the project"} (${workspace ? "pnpm add -D -w wrangler" : manager.add})`,
    login,
  };
}

async function lockfileManager(from: string): Promise<{ manager: Manager; dir: string | null }> {
  for (let dir = from; ; dir = dirname(dir)) {
    for (const [lockfile, manager] of LOCKFILES)
      if (await exists(join(dir, lockfile))) return { manager, dir };
    if (dirname(dir) === dir) return { manager: NPM, dir: null };
  }
}

async function isWorkspace(dir: string): Promise<boolean> {
  if (await exists(join(dir, "pnpm-workspace.yaml"))) return true;
  const parsed = await readPackage(dir);
  return isRecord(parsed) && "workspaces" in parsed;
}

async function readPackage(dir: string): Promise<unknown> {
  return readFile(join(dir, "package.json"), "utf8")
    .then((text): unknown => JSON.parse(text))
    .catch(() => null);
}

async function listingWrangler(dirs: readonly string[]): Promise<string | null> {
  for (const dir of new Set(dirs)) {
    const parsed = await readPackage(dir);
    if (!isRecord(parsed)) continue;
    const { dependencies, devDependencies } = parsed;
    if ([dependencies, devDependencies].some((deps) => isRecord(deps) && "wrangler" in deps))
      return dir;
  }
  return null;
}

function upTo(from: string, to: string): string[] {
  const found: string[] = [];
  for (let dir = from; ; dir = dirname(dir)) {
    found.push(dir);
    if (dir === to || dirname(dir) === dir) return found;
  }
}

async function workspaces(folder: string): Promise<string[]> {
  const found: string[] = [];
  for (const group of await folders(folder)) {
    found.push(join(folder, group));
    for (const member of await folders(join(folder, group)))
      found.push(join(folder, group, member));
  }
  return found;
}

async function folders(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((e) => e.isDirectory() && e.name !== "node_modules" && !e.name.startsWith("."))
    .map((e) => e.name)
    .sort();
}

function upward(from: string, to: string | null): string[] {
  const found: string[] = [];
  for (let dir = from; ; dir = dirname(dir)) {
    found.push(join(dir, "node_modules", ".bin", "wrangler"));
    if (dir === to || dirname(dir) === dir) return found;
  }
}

function shared(folders: readonly string[]): string | null {
  const [first, ...rest] = folders.map((folder) => folder.split(sep));
  if (!first) return null;
  let length = first.length;
  for (const parts of rest) {
    let same = 0;
    while (same < length && parts[same] === first[same]) same++;
    length = same;
  }
  return first.slice(0, length).join(sep) || sep;
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

async function executable(path: string): Promise<boolean> {
  return access(path, constants.X_OK).then(
    () => true,
    () => false,
  );
}
