import {
  type Expiry,
  type Fetch,
  type IssuedKey,
  type Issuer,
  type IssuerCheck,
  NothingChanged,
  objectField,
  RevokeRefused,
  Secret,
} from "@keypin/core";
import { call, type Reply, returned } from "./api";
import {
  ACCOUNT_TOKENS,
  adminFix,
  adminRefused,
  refusedRead,
  refusesValue,
  sameAsAdmin,
  unverified,
  USER_TOKENS,
} from "./issuer-messages";
import { probeUrl, R2_PERMISSION, r2Secret, refusesPair, signsIn } from "./r2";
import {
  type Copy,
  copies,
  DAY,
  fitName,
  parseToken,
  plural,
  timestamp,
  tokenKind,
} from "./token-record";

const ACCOUNT_ID = /^[0-9a-f]{32}$/;
const BROAD = /\badmin\b|API Tokens (?:Write|Edit)/i;

type Token = NonNullable<ReturnType<typeof parseToken>>;

export interface CloudflareIssuerOptions {
  admin: () => Promise<Secret>;
  accountId?: string;
  r2?: boolean;
  fetch?: Fetch;
  now?: () => Date;
}

export class CloudflareIssuer implements Issuer {
  readonly #admin: () => Promise<Secret>;
  readonly #account: string | null;
  readonly #r2: boolean;
  readonly #fetch: Fetch;
  readonly #now: () => Date;
  #key: Promise<Secret> | undefined;
  #copy: Copy | null = null;
  readonly #names = new Map<string, string>();
  readonly #pairs: { id: string; secret: Secret }[] = [];

  constructor(options: CloudflareIssuerOptions) {
    if (options.accountId !== undefined && !ACCOUNT_ID.test(options.accountId))
      throw new Error(`"${options.accountId}" isn't a Cloudflare account ID`);
    if (options.r2 && options.accountId === undefined)
      throw new Error("R2 credentials need the Cloudflare account ID their buckets belong to");
    this.#admin = options.admin;
    this.#account = options.accountId ?? null;
    this.#r2 = options.r2 === true;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#now = options.now ?? (() => new Date());
  }

  describe(): string {
    return "Cloudflare";
  }

  dashboard(): string {
    return this.#account === null ? USER_TOKENS : ACCOUNT_TOKENS;
  }

  async checkAccount(currentId: string | null, current: Secret): Promise<IssuerCheck> {
    this.#copy = null;
    if (this.#r2) return this.#checkPair(currentId, current);
    const kind = this.#account === null ? "user API token" : "account API token";
    const held = tokenKind(current) ?? kind;
    const facts = `the vault holds ${/^[aeiouAEIOU]/.test(held) ? "an" : "a"} ${held}`;
    const refused = refusesValue(current, this.#account);
    if (refused) return { ok: false, facts, ...refused };
    const admin = await this.#adminKey();
    const adminProblem = adminRefused(admin, this.#account);
    if (adminProblem) return adminProblem;
    if (admin.equals(current))
      return sameAsAdmin("the admin item and the key's item hold the same token");

    const verified = await this.#request("GET", "/verify", undefined, current);
    const id = objectField(verified.body, "result").id;
    if (verified.status !== 200 || typeof id !== "string")
      return { ok: false, facts, ...unverified(verified, this.#account, this.#base()) };
    if (currentId !== null && currentId !== id)
      return {
        ok: false,
        facts,
        reason: `token ${currentId}, the one keypin recorded for the vault's value, is another token`,
        fix: `check .keypin/rotation.json for a change you didn't make`,
      };

    const token = await this.#read(id);
    if ("ok" in token) return token;
    const which = `${currentId === null ? "the vault holds" : "keypin issued"} ${kind} ${this.label(token.id)}`;
    const problem = this.#uncopyable(token, which);
    if (problem) return problem;
    return {
      ...this.#copied(token, which),
      ...(currentId === null ? { currentId: token.id } : {}),
    };
  }

  async #checkPair(currentId: string | null, current: Secret): Promise<IssuerCheck> {
    const refused = refusesPair(currentId, current);
    if (refused) return { ok: false, ...refused };
    const id = currentId ?? "";
    const admin = await this.#adminKey();
    const adminProblem = adminRefused(admin, this.#account);
    if (adminProblem) return adminProblem;
    if ((await this.#adminId()) === id)
      return sameAsAdmin(
        `the admin item holds token ${id}, the one the vault's R2 credentials come from`,
      );

    const token = await this.#read(id);
    if ("ok" in token) return token;
    const which = `the vault holds R2 credentials of account API token ${this.label(token.id)}`;
    const problem = this.#uncopyable(token, which);
    if (problem) return problem;
    const expired =
      token.expiresOn !== null && Date.parse(token.expiresOn) <= this.#now().getTime();
    if (token.status === "expired" || expired)
      return {
        ok: false,
        facts: `${which}, expired`,
        reason: `token ${this.label(token.id)} expired at Cloudflare, so its R2 credentials no longer work`,
        fix: `replace it by hand at ${this.dashboard()}`,
      };
    if (!token.permissions.some((name) => R2_PERMISSION.test(name)))
      return {
        ok: false,
        facts: `${which}, with ${token.permissions.join(", ")}`,
        reason: `token ${this.label(token.id)} has no R2 permission, so its credentials can't sign in to R2`,
        fix: `rotate the token itself with kind = "cloudflare", or put the credentials of a token with R2 permissions in the vault`,
      };
    const url = probeUrl(this.#account ?? "", token.policies);
    const signed = await signsIn(this.#fetch, url, token.id, current, this.#now());
    if (!signed.ok)
      return {
        ok: false,
        facts: `${which}; R2 answered HTTP ${signed.status}${signed.code ? ` ${signed.code}` : ""}`,
        reason: `R2 doesn't accept the vault's secret access key for token ${this.label(token.id)}: it isn't the SHA-256 of that token's value, or this computer's clock is off`,
        fix: "put the Access Key ID and Secret Access Key of the same token in the vault",
      };
    this.#pairs.push({ id: token.id, secret: current });
    return { ...this.#copied(token, which), currentId: token.id };
  }

  async #read(id: string): Promise<Token | IssuerCheck> {
    const read = await this.#request("GET", `/${encodeURIComponent(id)}`);
    if (read.status !== 200) return refusedRead(read, id, this.#account, this.#base(), this.#r2);
    const token = parseToken(read.body, id);
    if (!token)
      throw new Error(
        `Cloudflare's GET ${this.#base()}/<id> response has no policies keypin can read`,
      );
    this.#names.set(token.id, token.name);
    return token;
  }

  #uncopyable(token: Token, which: string): IssuerCheck | null {
    if (token.status === "disabled")
      return {
        ok: false,
        facts: `${which}, disabled`,
        reason: `token ${this.label(token.id)} is disabled at Cloudflare, and keypin won't make an active copy of it`,
        fix: `turn it back on at ${this.dashboard()}, or replace it by hand`,
      };
    const lifetime = this.#lifetime(token);
    const unreadable = token.notBefore !== null && Number.isNaN(Date.parse(token.notBefore));
    if (unreadable || (token.expiresOn !== null && (lifetime === null || !(lifetime > 0))))
      return {
        ok: false,
        facts: which,
        reason: `keypin can't tell how long token ${this.label(token.id)} lasts, so it can't give the new token the same lifetime`,
        fix: `replace it by hand at ${this.dashboard()}`,
      };
    return null;
  }

  #lifetime(token: Token): number | null {
    const start = token.notBefore ?? token.issuedOn;
    return token.expiresOn === null || start === null
      ? null
      : Date.parse(token.expiresOn) - Date.parse(start);
  }

  #copied(token: Token, which: string): Extract<IssuerCheck, { ok: true }> {
    const lifetime = this.#lifetime(token);
    const ahead = token.notBefore !== null && Date.parse(token.notBefore) > this.#now().getTime();
    this.#copy = {
      policies: token.policies,
      permissions: token.permissions,
      condition: token.condition,
      notBefore: ahead ? token.notBefore : null,
      lifetime,
    };
    const broad = token.permissions.filter((name) => BROAD.test(name));
    return {
      ok: true,
      facts: `${which}, with ${plural(token.policies.length, "policy", "policies")}`,
      notes: { create: copies(this.#copy) },
      ...(lifetime === null ? {} : { lifetimeDays: lifetime / DAY }),
      ...(broad.length
        ? {
            warnings: [
              `the new token copies ${broad.join(", ")} from token ${this.label(token.id)}. If it doesn't need ${broad.length === 1 ? "that" : "those"}, make a narrower token at ${this.dashboard()}, publish it, check what uses it still works, then delete the old one.`,
            ],
          }
        : {}),
    };
  }

  async checkAdmin(): Promise<Expiry | null> {
    const verified = await this.#request("GET", "/verify");
    const result = objectField(verified.body, "result");
    if (verified.status !== 200 || typeof result.id !== "string")
      throw new Error(
        `Cloudflare doesn't accept the admin token (${returned("GET", `${this.#base()}/verify`, verified)}): ${adminFix(this.#account)}`,
      );
    if (typeof result.status === "string" && result.status !== "active")
      throw new Error(
        `the admin token is ${result.status} at Cloudflare: ${adminFix(this.#account)}`,
      );
    if (typeof result.expires_on !== "string" || !result.expires_on) return null;
    return {
      credential: "the Cloudflare admin token",
      at: result.expires_on,
      renew: `give it a later expiry at ${this.dashboard()}, or ${adminFix(this.#account)}`,
    };
  }

  async create(name: string): Promise<IssuedKey> {
    const copy = this.#copy;
    if (!copy)
      throw new NothingChanged("refusing to create a Cloudflare token: checkAccount hasn't passed");
    const now = this.#now().getTime();
    const start = copy.notBefore === null ? now : Date.parse(copy.notBefore);
    const body = {
      name: fitName(name),
      policies: copy.policies,
      ...(copy.condition === null ? {} : { condition: copy.condition }),
      ...(copy.notBefore === null ? {} : { not_before: copy.notBefore }),
      ...(copy.lifetime === null ? {} : { expires_on: timestamp(start + copy.lifetime) }),
    };
    const created = await this.#request("POST", "", body);
    if (created.status === 401 || created.status === 403)
      throw new NothingChanged(
        `the admin token can't create Cloudflare tokens with these permissions (${returned("POST", this.#base(), created)}): ${adminFix(this.#account)}`,
      );
    if (created.status !== 200) {
      const hidden = [(await this.#adminKey()).reveal()];
      const where = returned("POST", this.#base(), created, hidden);
      throw created.status >= 400 && created.status < 500
        ? new NothingChanged(where)
        : new Error(where);
    }
    const { id, value } = objectField(created.body, "result");
    if (typeof id !== "string" || !id || typeof value !== "string" || !value)
      throw new Error(`Cloudflare's POST ${this.#base()} response has no token id and value`);
    if (!this.#r2) return { id, secret: new Secret(value) };
    const secret = new Secret(await r2Secret(value));
    this.#pairs.push({ id, secret });
    return { id, secret };
  }

  label(id: string): string {
    const name = this.#names.get(id);
    return name ? `"${name}"` : id;
  }

  lostCreate(name: string): string {
    return `Cloudflare may have made the token before the reply was lost. Only this run uses the name "${fitName(name)}": delete a token with that name at ${this.dashboard()} before you run this again, or the rerun leaves it live.`;
  }

  async has(id: string): Promise<boolean> {
    const read = await this.#request("GET", `/${encodeURIComponent(id)}`);
    if (read.status === 404) return false;
    if (read.status !== 200) throw new Error(returned("GET", `${this.#base()}/<id>`, read));
    return true;
  }

  async revoke(id: string, current: Secret): Promise<"revoked" | "already gone"> {
    if (!this.#copy)
      throw new Error("refusing to delete a Cloudflare token: checkAccount hasn't passed");
    if (!(await this.has(id))) return "already gone";
    const held = await this.#heldId(current);
    if (held === null)
      throw new RevokeRefused(
        this.#r2
          ? "keypin can't tell which token the vault's R2 credentials come from"
          : "Cloudflare doesn't accept the vault's token, so keypin can't tell which token it is",
      );
    if (held === id) throw new RevokeRefused("it's the token the vault holds");
    if ((await this.#adminId()) === id)
      throw new RevokeRefused("it's the admin token keypin signs in with");
    const deleted = await this.#request("DELETE", `/${encodeURIComponent(id)}`);
    if (deleted.status === 404) return "already gone";
    if (deleted.status === 401 || deleted.status === 403)
      throw new Error(
        `the admin token can't delete token ${this.label(id)}: ${adminFix(this.#account)}, or delete it at ${this.dashboard()}`,
      );
    if (deleted.status !== 200)
      throw new Error(returned("DELETE", `${this.#base()}/<id>`, deleted));
    return "revoked";
  }

  async #heldId(current: Secret): Promise<string | null> {
    if (this.#r2) return this.#pairs.find((pair) => pair.secret.equals(current))?.id ?? null;
    const verified = await this.#request("GET", "/verify", undefined, current);
    const held = objectField(verified.body, "result").id;
    return verified.status === 200 && typeof held === "string" ? held : null;
  }

  async #adminId(): Promise<string | null> {
    const admin = await this.#request("GET", "/verify");
    const id = objectField(admin.body, "result").id;
    return admin.status === 200 && typeof id === "string" ? id : null;
  }

  #base(): string {
    return this.#account === null ? "/user/tokens" : `/accounts/${this.#account}/tokens`;
  }

  #adminKey(): Promise<Secret> {
    this.#key ??= this.#admin();
    return this.#key;
  }

  async #request(method: string, rest: string, body?: unknown, as?: Secret): Promise<Reply> {
    const key = as ?? (await this.#adminKey());
    return call(this.#fetch, key.reveal(), method, `${this.#base()}${rest}`, body);
  }
}
