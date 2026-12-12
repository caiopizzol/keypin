import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";
import { type Fetch, parseObject, withoutSignIn } from "@keypin/core";
import { CREDENTIALS_VARIABLE, type GoogleLogin, type Refusal, type Token } from "./auth";

interface Ran {
  ok: boolean;
  missing: boolean;
  timedOut: boolean;
  stdout: string;
  stderr: string;
}

export type RunGcloud = (args: readonly string[], timeoutMs: number) => Promise<Ran>;

export interface GcloudRefusal extends Refusal {
  status: "not installed" | "not logged in" | "sign-in failed";
}

const PRINT = "gcloud auth print-access-token";
const TIMEOUT = 30_000;
const TOKEN_INFO = "https://oauth2.googleapis.com/tokeninfo";
const UNKNOWN_LIFETIME = 300_000;
const EARLY = 60_000;
const VIA = `keypin signs in to Google Cloud with gcloud when ${CREDENTIALS_VARIABLE} isn't set`;
const OR_KEY = `or set ${CREDENTIALS_VARIABLE} to the path of a service account's JSON key file`;
const NO_LOGIN = /active account|gcloud auth login/i;

export function gcloudRunner(
  env: Readonly<Record<string, string | undefined>>,
  signIn: readonly string[],
): RunGcloud {
  const kept: Record<string, string> = {
    ...withoutSignIn(env, signIn),
    CLOUDSDK_CORE_DISABLE_PROMPTS: "1",
  };
  return (args, timeout) => {
    const found = findGcloud(kept.PATH ?? "");
    if (!found)
      return Promise.resolve({ ok: false, missing: true, timedOut: false, stdout: "", stderr: "" });
    return new Promise((resolve) => {
      const child = execFile(
        found,
        [...args],
        { env: kept, timeout, killSignal: "SIGKILL", maxBuffer: 1024 * 1024 },
        (error, stdout, stderr) => {
          resolve({
            ok: !error,
            missing: false,
            timedOut: Boolean(error?.killed),
            stdout: String(stdout),
            stderr: String(stderr),
          });
        },
      );
      child.stdin?.end();
    });
  };
}

function findGcloud(path: string): string | null {
  for (const dir of path.split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, "gcloud");
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

export async function gcloudToken(
  run: RunGcloud,
  platform: string = process.platform,
): Promise<string | GcloudRefusal> {
  const refuse = (status: GcloudRefusal["status"], facts: string, fix: string) => ({
    status,
    facts,
    reason: VIA,
    fix,
  });
  if (platform === "win32")
    return refuse(
      "sign-in failed",
      "keypin can't run gcloud on Windows yet",
      `set ${CREDENTIALS_VARIABLE} to the path of a service account's JSON key file`,
    );
  const asked = await run(["auth", "print-access-token"], TIMEOUT);
  if (asked.missing)
    return refuse(
      "not installed",
      "keypin can't find gcloud on PATH",
      `install the Google Cloud CLI and run gcloud auth login, ${OR_KEY}`,
    );
  if (asked.timedOut)
    return refuse(
      "sign-in failed",
      `${PRINT} didn't answer in ${TIMEOUT / 1000} seconds`,
      `run ${PRINT} to see why`,
    );
  if (!asked.ok && NO_LOGIN.test(asked.stderr))
    return refuse(
      "not logged in",
      "gcloud has no login keypin can use",
      `run gcloud auth login; in GitHub Actions, run google-github-actions/auth before keypin; ${OR_KEY}`,
    );
  const token = asked.stdout.trim();
  if (!asked.ok || !token || /\s/.test(token))
    return refuse(
      "sign-in failed",
      `${PRINT} gave keypin no token`,
      `run ${PRINT} to see why, or gcloud auth login to sign in again`,
    );
  return token;
}

interface GcloudOptions {
  run: RunGcloud;
  fetch: Fetch;
  now: () => Date;
  platform?: string;
}

export function gcloudLogin(options: GcloudOptions): GoogleLogin {
  return {
    who: null,
    token: async () => {
      const token = await gcloudToken(options.run, options.platform);
      return typeof token === "string" ? identify(options, token) : token;
    },
  };
}

async function identify(options: GcloudOptions, token: string): Promise<Token> {
  const info = await tokenInfo(options.fetch, token);
  const who = info.email ?? (await account(options.run)) ?? "the gcloud login";
  const lasts = info.seconds === null ? UNKNOWN_LIFETIME : info.seconds * 1000 - EARLY;
  return { token, who, until: options.now().getTime() + Math.max(lasts, 0) };
}

async function tokenInfo(
  fetch: Fetch,
  token: string,
): Promise<{ email: string | null; seconds: number | null }> {
  const response = await fetch(TOKEN_INFO, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
  }).catch(() => null);
  if (response?.status !== 200) return { email: null, seconds: null };
  const body = parseObject(await response.text());
  const seconds = Number(body.expires_in);
  return {
    email: typeof body.email === "string" && body.email ? body.email : null,
    seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : null,
  };
}

async function account(run: RunGcloud): Promise<string | null> {
  const asked = await run(["config", "get-value", "account"], TIMEOUT);
  const value = asked.stdout.trim();
  return asked.ok && /^[^\s@]+@[^\s@]+$/.test(value) ? value : null;
}
