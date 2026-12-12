import { type Fetch, hideSecrets, isRecord, objectField, parseObject } from "@keypin/core";
import type { Refusal } from "./auth";

export const CLOUD_PLATFORM = "https://www.googleapis.com/auth/cloud-platform";
const STS_HOST = /^sts(\.[a-z0-9-]+\.rep)?\.googleapis\.com$/;
const PROVIDER =
  /^\/\/iam\.googleapis\.com\/projects\/\d+\/locations\/global\/workloadIdentityPools\/([^/]+)\/providers\/([^/]+)$/;
const IMPERSONATE =
  /^https:\/\/iamcredentials\.googleapis\.com\/v1\/projects\/-\/serviceAccounts\/([\w.-]+(?:(?:@|%40)[\w.-]+)?):generateAccessToken$/;
const GUIDE =
  "https://cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines";
const LIFETIME = 3600;
const EARLY = 60_000;

export type Token = { token: string; until: number };

export interface Federation {
  who: string;
  token(): Promise<Token | Refusal>;
}

interface Context {
  fetch: Fetch;
  read: (path: string) => string | null;
  now: () => Date;
  holder: string;
  fix: string;
}

type Source = { file: string } | { url: string; headers: Record<string, string> };

export function federation(json: Record<string, unknown>, context: Context): Federation | Refusal {
  const { holder, fix } = context;
  const refuse = (reason: string, fixed = fix): Refusal => ({
    facts: `${holder} holds a workload identity federation config`,
    reason,
    fix: fixed,
  });
  const audience = typeof json.audience === "string" ? json.audience : "";
  if (audience.includes("/workforcePools/"))
    return refuse(
      "it's for a workforce pool, which signs in people; keypin signs in with a workload identity pool",
    );
  const provider = PROVIDER.exec(audience);
  const subjectType = json.subject_token_type;
  const tokenUrl = url(json.token_url);
  if (!provider || typeof subjectType !== "string" || !tokenUrl)
    return refuse("it has no audience, subject_token_type or token_url keypin can use");
  const universe = json.universe_domain;
  if (
    (universe !== undefined && universe !== "googleapis.com") ||
    tokenUrl.protocol !== "https:" ||
    tokenUrl.username !== "" ||
    tokenUrl.password !== "" ||
    tokenUrl.port !== "" ||
    !STS_HOST.test(tokenUrl.hostname)
  )
    return refuse("its token_url isn't Google's STS at sts.googleapis.com");
  const impersonation = json.service_account_impersonation_url;
  const email =
    typeof impersonation === "string"
      ? IMPERSONATE.exec(impersonation)?.[1]?.replace("%40", "@")
      : null;
  if (impersonation !== undefined && !email)
    return refuse(
      "its service_account_impersonation_url isn't Google's generateAccessToken at iamcredentials.googleapis.com",
    );
  const source = sourceOf(json.credential_source);
  if (typeof source === "string") return refuse(source);
  const field = subjectField(json.credential_source);
  if (field === undefined)
    return refuse("its credential_source format is json without a subject_token_field_name");

  const [, pool, providerId] = provider;
  const who = email ? email : `workload identity pool ${pool ?? ""} (provider ${providerId ?? ""})`;
  const exchange = {
    ...context,
    audience,
    subjectType,
    tokenUrl: tokenUrl.href,
    source,
    field,
    pool: pool ?? "",
  };
  return {
    who,
    token: async () => {
      const subject = await subjectToken(exchange);
      if (typeof subject !== "string") return subject;
      const federated = await stsToken(exchange, subject);
      if ("facts" in federated || !email) return federated;
      return impersonate(exchange, federated.token, email);
    },
  };
}

function url(value: unknown): URL | null {
  return typeof value === "string" && URL.canParse(value) ? new URL(value) : null;
}

function sourceOf(given: unknown): Source | string {
  if (!isRecord(given)) return "it has no credential_source";
  if (given.environment_id !== undefined)
    return "its credential_source reads AWS credentials, and keypin reads a token from a file or a URL";
  if (given.executable !== undefined)
    return "its credential_source runs a program, and keypin reads a token from a file or a URL";
  if (given.certificate !== undefined)
    return "its credential_source is an X.509 certificate, and keypin reads a token from a file or a URL";
  if (typeof given.file === "string" && given.file) return { file: given.file };
  const at = url(given.url);
  if (!at) return "its credential_source has no file or url";
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(objectField(given, "headers")))
    if (typeof value === "string") headers[name] = value;
  return { url: at.href, headers };
}

function subjectField(source: unknown): string | null | undefined {
  const format = isRecord(source) ? objectField(source, "format") : {};
  if (format.type !== "json") return null;
  const name = format.subject_token_field_name;
  return typeof name === "string" && name ? name : undefined;
}

interface Exchange extends Context {
  audience: string;
  subjectType: string;
  tokenUrl: string;
  source: Source;
  field: string | null;
  pool: string;
}

async function subjectToken(exchange: Exchange): Promise<string | Refusal> {
  const { source, field } = exchange;
  const where = "file" in source ? `the file ${source.file}` : "the URL in credential_source";
  const failed = (facts: string, reason: string): Refusal => ({
    facts,
    reason,
    fix: `run keypin where that token is available, such as the CI job that wrote ${exchange.holder}, or create the config again`,
  });
  let text: string;
  if ("file" in source) {
    const read = exchange.read(source.file);
    if (read === null)
      return failed(
        `keypin can't read ${where}`,
        "the workload identity federation config reads its token from that file",
      );
    text = read;
  } else {
    const response = await exchange.fetch(source.url, {
      method: "GET",
      headers: source.headers,
      redirect: "error",
    });
    text = await response.text();
    if (response.status !== 200)
      return failed(
        `${where} returned HTTP ${response.status}`,
        "keypin couldn't get the token your identity provider issues",
      );
  }
  const value = field === null ? text.trim() : parseObject(text)[field];
  if (typeof value === "string" && value) return value;
  return failed(`${where} holds no token`, "keypin needs the identity provider's token to sign in");
}

async function stsToken(exchange: Exchange, subject: string): Promise<Token | Refusal> {
  const { fetch, now } = exchange;
  const response = await fetch(exchange.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      audience: exchange.audience,
      scope: CLOUD_PLATFORM,
      requested_token_type: "urn:ietf:params:oauth:token-type:access_token",
      subject_token: subject,
      subject_token_type: exchange.subjectType,
    }).toString(),
  });
  const body = parseObject(await response.text());
  const token = body.access_token;
  if (response.status === 200 && typeof token === "string" && token) {
    const seconds = typeof body.expires_in === "number" ? body.expires_in : LIFETIME;
    return { token, until: now().getTime() + seconds * 1000 - EARLY };
  }
  if (response.status !== 400 && response.status !== 401 && response.status !== 403)
    throw new Error(`Google POST ${exchange.tokenUrl} returned HTTP ${response.status}`);
  const error = typeof body.error === "string" && /^[a-z_]+$/.test(body.error) ? body.error : "";
  const said =
    typeof body.error_description === "string"
      ? `: ${hideSecrets(body.error_description, [subject])}`
      : "";
  return {
    facts: `Google STS answered HTTP ${response.status}${error ? ` ${error}` : ""}`,
    reason: `Google didn't accept the identity provider's token for workload identity pool ${exchange.pool}${said}`,
    fix: `check the provider's audience, attribute mapping and attribute condition against the token this job gets (${GUIDE})`,
  };
}

async function impersonate(
  exchange: Exchange,
  federated: string,
  email: string,
): Promise<Token | Refusal> {
  const { fetch, now } = exchange;
  const at = `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(email)}:generateAccessToken`;
  const response = await fetch(at, {
    method: "POST",
    headers: { Authorization: `Bearer ${federated}`, "Content-Type": "application/json" },
    body: JSON.stringify({ scope: [CLOUD_PLATFORM], lifetime: `${LIFETIME}s` }),
  });
  const body = parseObject(await response.text());
  const token = body.accessToken;
  const expires = typeof body.expireTime === "string" ? Date.parse(body.expireTime) : NaN;
  if (response.status === 200 && typeof token === "string" && token)
    return {
      token,
      until: (Number.isFinite(expires) ? expires : now().getTime() + LIFETIME * 1000) - EARLY,
    };
  if (response.status === 403 || response.status === 401)
    return {
      facts: `Google answered HTTP ${response.status} to generateAccessToken for ${email}`,
      reason: `workload identity pool ${exchange.pool} can't act as the service account ${email}`,
      fix: `give the pool's principal for this job the Workload Identity User role (roles/iam.workloadIdentityUser) on ${email}`,
    };
  const status = objectField(body, "error").status;
  const named = typeof status === "string" && /^[A-Z_]+$/.test(status) ? ` ${status}` : "";
  throw new Error(
    `Google POST generateAccessToken for ${email} returned HTTP ${response.status}${named}`,
  );
}
