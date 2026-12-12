import { readFileSync } from "node:fs";
import { type Fetch, parseObject, Secret } from "@keypin/core";
import {
  accessToken,
  CREDENTIALS_VARIABLE,
  type GoogleLogin,
  OTHER_LOGINS,
  type Refusal,
  SERVICE_ACCOUNTS,
  serviceAccount,
  type Token,
} from "./auth";
import { gcloudLogin, type RunGcloud } from "./gcloud";

const CLOUD_PLATFORM = "https://www.googleapis.com/auth/cloud-platform";
const KEY_FIX = `set ${CREDENTIALS_VARIABLE} to the path of a service account's JSON key file, or unset it to sign in with gcloud`;

export interface GoogleCredentialsOptions {
  env: Readonly<Record<string, string | undefined>>;
  fetch: Fetch;
  now: () => Date;
  run: RunGcloud;
  platform?: string;
  read?: (path: string) => string | null;
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

export function googleCredentials(options: GoogleCredentialsOptions): GoogleLogin | Refusal {
  const given = options.env[CREDENTIALS_VARIABLE];
  const login = given === undefined ? gcloudLogin(options) : keyLogin(given.trim(), options);
  return "facts" in login ? login : { who: login.who, token: held(login, options.now) };
}

function keyLogin(given: string, options: GoogleCredentialsOptions): GoogleLogin | Refusal {
  if (!given)
    return {
      facts: `${CREDENTIALS_VARIABLE} is set but empty`,
      reason: "keypin signs in to Google Cloud with the service account key it names",
      fix: KEY_FIX,
    };
  const inline = given.startsWith("{");
  const holder = inline ? CREDENTIALS_VARIABLE : `the file in ${CREDENTIALS_VARIABLE}`;
  const text = inline ? given : (options.read ?? readText)(given);
  if (text === null)
    return {
      facts: `keypin can't read the file ${CREDENTIALS_VARIABLE} names`,
      reason: "keypin reads the service account key from that file",
      fix: KEY_FIX,
    };
  const type = parseObject(text).type;
  const other = typeof type === "string" ? OTHER_LOGINS[type] : undefined;
  if (other)
    return {
      facts: `${holder} holds ${other}`,
      reason: `${CREDENTIALS_VARIABLE} takes only a service account key; keypin uses other logins through gcloud`,
      fix: `unset ${CREDENTIALS_VARIABLE} so keypin signs in with gcloud, such as after gcloud auth login or google-github-actions/auth`,
    };
  const account = serviceAccount(new Secret(text), KEY_FIX, holder);
  if ("facts" in account) return account;
  return {
    who: account.email,
    token: async () => {
      const made = await accessToken(options.fetch, account, CLOUD_PLATFORM, options.now());
      if ("facts" in made)
        return {
          ...made,
          fix: `create a new JSON key for ${account.email} at ${SERVICE_ACCOUNTS} and point ${CREDENTIALS_VARIABLE} at it`,
        };
      return { ...made, who: account.email };
    },
  };
}

function held(login: GoogleLogin, now: () => Date): () => Promise<Token | Refusal> {
  let last: Promise<Token | Refusal> | null = null;
  return () => {
    const before = last;
    last = (async () => {
      const kept = before ? await before.catch(() => null) : null;
      if (kept && !("facts" in kept) && kept.until > now().getTime()) return kept;
      return login.token();
    })();
    return last;
  };
}
