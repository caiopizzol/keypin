import { execFile } from "node:child_process";
import { accessSync, constants, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { isRecord, SignInFailed, withoutSignIn } from "@keypin/core";
import type { Connect } from "./sdk";

const NO_DEFAULT =
  "secretspec.toml's onepassword:// provider names no account, and the 1Password CLI has signed in to none; run op signin once, set OP_ACCOUNT, or write onepassword://<sign-in address>@<vault>";

type Read = (path: string) => string | null;
type Env = Readonly<Record<string, string | undefined>>;
export type ListAccounts = () => Promise<string | null>;

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

export async function defaultAccount(
  env: Env = process.env,
  read: Read = readText,
  home: string = homedir(),
  list: ListAccounts = opAccountList(env),
): Promise<string | null> {
  const set = env.OP_ACCOUNT?.trim();
  if (set) return set;
  const folders = env.OP_CONFIG_DIR
    ? [env.OP_CONFIG_DIR]
    : [join(home, ".config/op"), join(home, ".op")];
  for (const folder of folders) {
    const path = join(folder, "config");
    const text = read(path);
    if (text === null) continue;
    const config = parse(text);
    if (!isRecord(config)) return null;
    const accounts = records(config.accounts);
    const user = config.system_auth_latest_signin;
    if (typeof user !== "string" || !user.trim())
      return accountId(accounts.find((each) => each.shorthand === config.latest_signin));
    const found =
      accountId(accounts.find((each) => each.userUUID === user.trim())) ??
      listedAccount(await list(), user.trim());
    if (found) return found;
    throw new SignInFailed(
      `secretspec.toml's onepassword:// provider names no account, and the 1Password app last signed the CLI in as user ${user.trim()}, which neither ${path} nor op account list maps to an account; set OP_ACCOUNT, or write onepassword://<sign-in address>@<vault>`,
      { kind: "unknown-account" },
    );
  }
  return null;
}

function parse(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function listedAccount(text: string | null, user: string): string | null {
  const id = records(parse(text)).find((each) => each.user_uuid === user)?.account_uuid;
  return typeof id === "string" && id.trim() ? id.trim() : null;
}

function accountId(account: Record<string, unknown> | undefined): string | null {
  const id = account?.accountUUID ?? account?.url;
  return typeof id === "string" && id.trim() ? id.trim() : null;
}

export function withDefaultAccount(
  connect: Connect,
  find: () => Promise<string | null> = defaultAccount,
): Connect {
  return async (account) => {
    if (account) return connect(account);
    const found = await find();
    if (found === null) throw new SignInFailed(NO_DEFAULT, { kind: "unknown-account" });
    return connect(found);
  };
}

function opAccountList(env: Env): ListAccounts {
  const kept = withoutSignIn(env, ["OP_SERVICE_ACCOUNT_TOKEN"]);
  return () => {
    const found = findOp(kept.PATH ?? "");
    if (!found) return Promise.resolve(null);
    return new Promise((resolve) => {
      const child = execFile(
        found,
        ["account", "list", "--format", "json"],
        { env: kept, timeout: 30_000, killSignal: "SIGKILL", maxBuffer: 1024 * 1024 },
        (error, stdout) => resolve(error ? null : String(stdout)),
      );
      child.stdin?.end();
    });
  };
}

function findOp(path: string): string | null {
  for (const dir of path.split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, "op");
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  return null;
}
