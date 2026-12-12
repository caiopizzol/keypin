import { readFileSync } from "node:fs";
import { type Fetch, parseObject, Secret } from "@keypin/core";
import { accessToken, OTHER_LOGINS, type Refusal, SERVICE_ACCOUNTS, serviceAccount } from "./auth";
import { CLOUD_PLATFORM, type Federation, federation } from "./federation";

export const CREDENTIALS_VARIABLE = "KEYPIN_GOOGLE_CREDENTIALS";
const AMBIENT = "GOOGLE_APPLICATION_CREDENTIALS";

type Env = Readonly<Record<string, string | undefined>>;

export interface GoogleCredentialsOptions {
  env: Env;
  fetch: Fetch;
  now: () => Date;
  read?: (path: string) => string | null;
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

export function signInProblem(env: Env): string {
  const set = env[CREDENTIALS_VARIABLE] === undefined ? "isn't set" : "is set but empty";
  const ambient = env[AMBIENT]
    ? `; ${AMBIENT} is set, but keypin doesn't sign in with it, so it stays a key secretspec.toml can declare`
    : "";
  return `keypin signs in to Google Cloud with ${CREDENTIALS_VARIABLE}, which ${set}${ambient}. Set it to the path of a service account's JSON key file or of a workload identity federation config, such as the one google-github-actions/auth writes; keypin doesn't read the gcloud login`;
}

export function googleCredentials(
  options: GoogleCredentialsOptions,
  fix: string,
): Federation | Refusal {
  const given = options.env[CREDENTIALS_VARIABLE]?.trim() ?? "";
  if (!given)
    return {
      facts: "",
      reason: signInProblem(options.env),
      fix: `set ${CREDENTIALS_VARIABLE}`,
    };
  const inline = given.startsWith("{");
  const holder = inline ? CREDENTIALS_VARIABLE : `the file in ${CREDENTIALS_VARIABLE}`;
  const text = inline ? given : (options.read ?? readText)(given);
  if (text === null)
    return {
      facts: `keypin can't read ${given}, the file in ${CREDENTIALS_VARIABLE}`,
      reason: "keypin reads the Google Cloud credentials from that file",
      fix: `set ${CREDENTIALS_VARIABLE} to the path of the credentials file`,
    };
  const json = parseObject(text);
  const type = json.type;
  if (type === "external_account")
    return federation(json, { ...options, read: options.read ?? readText, holder, fix });
  const other = typeof type === "string" ? OTHER_LOGINS[type] : undefined;
  if (type !== "service_account")
    return {
      facts: `${holder} holds ${other ?? "no Google Cloud credentials"}`,
      reason:
        "keypin signs in to Google Cloud with a service account's JSON key or a workload identity federation config",
      fix,
    };
  const account = serviceAccount(new Secret(text), fix, holder);
  if ("facts" in account) return account;
  return {
    who: account.email,
    token: () =>
      accessToken(options.fetch, account, CLOUD_PLATFORM, options.now()).then((made) =>
        "facts" in made
          ? {
              ...made,
              fix: `create a new JSON key for ${account.email} at ${SERVICE_ACCOUNTS} and point ${CREDENTIALS_VARIABLE} at it`,
            }
          : made,
      ),
  };
}
