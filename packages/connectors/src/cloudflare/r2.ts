import { type Fetch, type Secret, sha256Hex, signing } from "@keypin/core";
import type { Policy } from "./token-record";

const TOKEN_ID = /^[0-9a-f]{32}$/;
const SECRET_ACCESS_KEY = /^[0-9a-f]{64}$/;
const BUCKET = /^com\.cloudflare\.edge\.r2\.bucket\.([0-9a-f]{32})_([a-z]+)_([a-z0-9-]+)$/;
const EMPTY_BODY = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const R2_TOKENS = "https://dash.cloudflare.com/?to=/:account/r2/api-tokens";

export const R2_PERMISSION = /\bR2\b/;

export type Signed = { ok: true } | { ok: false; status: number; code: string | null };

export function r2Secret(value: string): Promise<string> {
  return sha256Hex(value);
}

export function refusesPair(
  id: string | null,
  secret: Secret,
): { facts: string; reason: string; fix: string } | null {
  if (id === null)
    return {
      facts: "keypin doesn't know the vault's R2 access key ID",
      reason: "R2 needs the access key ID with its secret access key",
      fix: "name the key that holds the access key ID with key_id in the issuer table",
    };
  if (!TOKEN_ID.test(id))
    return {
      facts: "the vault's R2 access key ID isn't a Cloudflare API token ID",
      reason: "an R2 access key ID is the ID of the API token it comes from, 32 hex characters",
      fix: `put the Access Key ID Cloudflare showed for the token in the key named by key_id; the token's ID is on ${R2_TOKENS}`,
    };
  if (!SECRET_ACCESS_KEY.test(secret.reveal()))
    return {
      facts: "the vault doesn't hold an R2 secret access key",
      reason:
        "an R2 secret access key is the SHA-256 of the API token's value, 64 hex characters; the vault may hold the token itself",
      fix: "put the Secret Access Key Cloudflare showed when it made the token in the vault, not the token",
    };
  return null;
}

export function probeUrl(account: string, policies: readonly Policy[]): string {
  for (const policy of policies) {
    if (policy.effect !== "allow") continue;
    for (const resource of Object.keys(policy.resources)) {
      const [, owner, jurisdiction, bucket] = BUCKET.exec(resource) ?? [];
      if (owner !== account || !jurisdiction || !bucket) continue;
      const host = jurisdiction === "default" ? account : `${account}.${jurisdiction}`;
      return `https://${host}.r2.cloudflarestorage.com/${bucket}?list-type=2&max-keys=0`;
    }
  }
  return `https://${account}.r2.cloudflarestorage.com/`;
}

export async function signsIn(
  fetch: Fetch,
  url: string,
  id: string,
  secret: Secret,
  now: Date,
): Promise<Signed> {
  const { headers } = await signing(
    { method: "GET", url, headers: { "x-amz-content-sha256": EMPTY_BODY }, body: "" },
    { id, secret: secret.reveal() },
    { region: "auto", service: "s3" },
    now,
  );
  const response = await fetch(url, { method: "GET", headers, redirect: "error" });
  if (response.status === 200) return { ok: true };
  const code = /<Code>([^<]+)<\/Code>/.exec(await response.text())?.[1] ?? null;
  if (response.status === 403 && code === "AccessDenied") return { ok: true };
  if (response.status === 401 || response.status === 403)
    return { ok: false, status: response.status, code };
  const { host, pathname } = new URL(url);
  throw new Error(
    `R2 GET ${host}${pathname} returned HTTP ${response.status}${code ? ` ${code}` : ""}`,
  );
}
