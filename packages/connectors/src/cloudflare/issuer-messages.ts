import type { IssuerCheck, Secret } from "@keypin/core";
import { type Reply, returned } from "./api";
import { tokenKind } from "./token-record";

export const USER_TOKENS = "https://dash.cloudflare.com/profile/api-tokens";
export const ACCOUNT_TOKENS = "https://dash.cloudflare.com/?to=/:account/api-tokens";
const CREATE_DOCS = "https://developers.cloudflare.com/fundamentals/api/how-to/create-via-api/";

type Refusal = { reason: string; fix: string };

export function adminFix(account: string | null): string {
  return account === null
    ? `put a token made with the "Create additional tokens" template in the admin item; create one at ${USER_TOKENS}`
    : `put a token with Account API Tokens Edit on account ${account} in the admin item; create one at ${ACCOUNT_TOKENS}`;
}

export function adminRefused(admin: Secret, account: string | null): IssuerCheck | null {
  const kind = tokenKind(admin);
  if (kind !== "Global API Key" && kind !== "wrangler login token") return null;
  return {
    ok: false,
    facts: `the admin item holds a ${kind}`,
    reason: `keypin creates tokens with an API token, not a ${kind}`,
    fix: adminFix(account),
  };
}

export function sameAsAdmin(facts: string): IssuerCheck {
  return {
    ok: false,
    facts,
    reason:
      "the admin token is the token keypin would rotate, and deleting the old token would leave the admin item with a token that no longer works",
    fix: `put a separate token that can create tokens in the admin item; see ${CREATE_DOCS}`,
  };
}

export function refusesValue(current: Secret, account: string | null): Refusal | null {
  const kind = tokenKind(current);
  if (kind === "Global API Key")
    return {
      reason: "keypin rotates API tokens, not the Global API Key",
      fix: `move your apps to an API token from ${USER_TOKENS}, put it in the vault, then run this again`,
    };
  if (kind === "wrangler login token")
    return {
      reason: "wrangler refreshes its login token itself; keypin rotates API tokens",
      fix: `use an API token from ${USER_TOKENS} instead`,
    };
  if (kind === "account API token" && account === null)
    return {
      reason: "the vault holds an account API token (cfat_), and the issuer has no account_id",
      fix: "add account_id, the account the token belongs to, to the issuer in secretspec.toml",
    };
  if (kind === "user API token" && account !== null)
    return {
      reason: `the vault holds a user API token (cfut_), and the issuer's account_id makes keypin look for an account API token`,
      fix: "remove account_id from the issuer in secretspec.toml",
    };
  return null;
}

export function unverified(reply: Reply, account: string | null, base: string): Refusal {
  if ([200, 400, 401, 403].includes(reply.status))
    return {
      reason:
        account === null
          ? "Cloudflare doesn't accept the vault's token as a user API token: it was deleted or expired, it's an account API token, or the item holds another value"
          : `Cloudflare doesn't accept the vault's token as an account API token of account ${account}: it was deleted or expired, it's a user API token or from another account, or the item holds another value`,
      fix:
        account === null
          ? "put the token your apps use in the vault; for an account API token, add account_id to the issuer"
          : "check account_id in secretspec.toml, and put the token your apps use in the vault",
    };
  throw new Error(returned("GET", `${base}/verify with the vault's token`, reply));
}

export function refusedRead(
  reply: Reply,
  id: string,
  account: string | null,
  base: string,
  r2: boolean,
): IssuerCheck {
  const facts = `Cloudflare answered HTTP ${reply.status}`;
  if (reply.status === 400 || reply.status === 401)
    return {
      ok: false,
      facts,
      reason:
        "Cloudflare doesn't accept the admin token: it was deleted or expired, or the item holds another value",
      fix: adminFix(account),
    };
  if (reply.status === 403)
    return {
      ok: false,
      facts,
      reason: `the admin token can't read ${account === null ? "its user's" : `account ${account}'s`} API tokens`,
      fix: adminFix(account),
    };
  if (reply.status === 404) return { ok: false, facts, ...missing(id, account, r2) };
  throw new Error(returned("GET", `${base}/<id>`, reply));
}

function missing(id: string, account: string | null, r2: boolean): Refusal {
  if (account === null)
    return {
      reason: `the admin token's user has no token ${id}: the vault's token belongs to another Cloudflare user`,
      fix: "put a token that can create tokens for the same user in the admin item",
    };
  if (r2)
    return {
      reason: `account ${account} has no account API token ${id} the admin token can see: the R2 credentials come from a user API token, a token of another account, or a deleted token, or the admin token's creator isn't a Super Administrator`,
      fix: "keypin rotates R2 credentials of account API tokens; check account_id and the access key ID in the vault, or have a Super Administrator make the admin token",
    };
  return {
    reason: `the admin token can't see token ${id} in account ${account}: the token is from another account, or the admin token's creator isn't a Super Administrator and didn't make it`,
    fix: "check account_id in secretspec.toml, or have a Super Administrator make the admin token",
  };
}
