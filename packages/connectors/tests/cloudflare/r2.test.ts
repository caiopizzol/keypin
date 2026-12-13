import { createHash } from "node:crypto";
import { assert, describe, expect, test } from "vite-plus/test";
import { NothingChanged, readSecretspec, RevokeRefused, Secret } from "@keypin/core";
import { onePasswordVault } from "@keypin/connectors/onepassword";
import { CloudflareIssuer, cloudflareR2Issuer } from "../../src/cloudflare/index";
import {
  type FakeToken,
  type FakeTokens,
  memoryTokens,
  tokensFetch,
} from "../../src/cloudflare/testing";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const ADMIN = "cfat_adminsentineladminsentinel00000000_5c1f";
const ADMIN_ID = "ad".repeat(16);
const PREFIX = "cfat_issuedsentinel_";
const VALUE = "cfat_vaultsentinelvaultsentinel000000000_2f4b";
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const SECRET = sha256(VALUE);
const OLD_ID = "a".repeat(32);
const NOW = new Date("2026-11-17T12:00:00Z");
const ITEM_WRITE = {
  id: "2efd5506f9c8494dacb1fa10a3e7d5b6",
  name: "Workers R2 Storage Bucket Item Write",
};
const bucketPolicy = (bucket: string, jurisdiction = "default") => ({
  id: "f267e341f3dd4697bd3b9f71dd96247f",
  effect: "allow",
  resources: { [`com.cloudflare.edge.r2.bucket.${ACCOUNT}_${jurisdiction}_${bucket}`]: "*" },
  permission_groups: [ITEM_WRITE],
});
const OLD: FakeToken = {
  id: OLD_ID,
  name: "ci images",
  value: VALUE,
  policies: [bucketPolicy("ci-images")],
};
const API = `/client/v4/accounts/${ACCOUNT}/tokens`;
const HOST = `${ACCOUNT}.r2.cloudflarestorage.com`;

function r2(tokens: FakeToken[] = [OLD], options: Partial<FakeTokens> = {}, bucket?: string) {
  const effects: string[] = [];
  const requests: string[] = [];
  const s3: string[] = [];
  const storage: NonNullable<FakeTokens["r2"]> = { requests: s3, ...options.r2 };
  const world = memoryTokens([
    ...tokens,
    { id: ADMIN_ID, name: "keypin admin", value: ADMIN, policies: [bucketPolicy("ci-images")] },
  ]);
  const served = tokensFetch({
    admin: ADMIN,
    account: ACCOUNT,
    valuePrefix: PREFIX,
    world,
    effect: (line) => void effects.push(line),
    ...options,
    r2: storage,
  });
  const outage = { verify: false };
  const issuer = new CloudflareIssuer({
    admin: async () => new Secret(ADMIN),
    accountId: ACCOUNT,
    r2: true,
    ...(bucket === undefined ? {} : { bucket }),
    now: () => NOW,
    sleep: async () => {},
    fetch: async (url, init) => {
      const at = new URL(url);
      if (at.host.endsWith("cloudflarestorage.com")) requests.push(`${init.method} R2`);
      else requests.push(`${init.method} ${at.pathname} as ${init.headers.Authorization}`);
      if (outage.verify && at.pathname.endsWith("/verify"))
        return new Response(JSON.stringify({ success: false, errors: [], result: null }), {
          status: 503,
        });
      return served(url, init);
    },
  });
  return { issuer, effects, requests, s3, world, storage, outage };
}

function expectNoSecret(...seen: unknown[]) {
  const text = JSON.stringify(
    seen.map((s) => (s instanceof Error ? `${s.message} ${s.stack}` : s)),
  );
  for (const secret of [ADMIN, PREFIX, VALUE, SECRET]) expect(text).not.toContain(secret);
}

describe("checkAccount for R2 credentials", () => {
  test("reads the token by its ID with the admin token, then signs in to R2 with the pair", async () => {
    const { issuer, requests, s3 } = r2();
    const check = await issuer.checkAccount(OLD_ID, new Secret(SECRET));
    assert(check.ok);
    expect(check.currentId).toBe(OLD_ID);
    expect(check.facts).toBe(
      'the vault holds R2 credentials of account API token "ci images", with 1 policy',
    );
    expect(check.notes?.create).toBe(
      "with the old token's 1 policy (Workers R2 Storage Bucket Item Write); no expiry",
    );
    expect(requests).toEqual([
      `GET ${API}/verify as Bearer ${ADMIN}`,
      `GET ${API}/${OLD_ID} as Bearer ${ADMIN}`,
      "GET R2",
    ]);
    expect(s3).toEqual([`GET ${HOST}/ci-images?list-type=2&max-keys=1`]);
    expectNoSecret(check);
  });

  test("a token for every bucket lists the buckets, and a jurisdiction's bucket uses its endpoint", async () => {
    const everyBucket = {
      ...bucketPolicy("x"),
      resources: {
        [`com.cloudflare.api.account.${ACCOUNT}`]: { "com.cloudflare.edge.r2.bucket.*": "*" },
      },
      permission_groups: [
        { id: "bf7481a1826f439697cb59a20b22293e", name: "Workers R2 Storage Write" },
      ],
    };
    const all = r2([{ ...OLD, policies: [everyBucket] }]);
    assert((await all.issuer.checkAccount(OLD_ID, new Secret(SECRET))).ok);
    expect(all.s3).toEqual([`GET ${HOST}/`]);
    const eu = r2([{ ...OLD, policies: [bucketPolicy("eu-images", "eu")] }]);
    assert((await eu.issuer.checkAccount(OLD_ID, new Secret(SECRET))).ok);
    expect(eu.s3).toEqual([
      `GET ${ACCOUNT}.eu.r2.cloudflarestorage.com/eu-images?list-type=2&max-keys=1`,
    ]);
  });

  test("an object token on every bucket can't list the buckets, so it needs a bucket named for the proof", async () => {
    const objects = {
      ...bucketPolicy("x"),
      resources: {
        [`com.cloudflare.api.account.${ACCOUNT}`]: { "com.cloudflare.edge.r2.bucket.*": "*" },
      },
    };
    const token = { ...OLD, policies: [objects] };
    const unnamed = r2([token]);
    const check = await unnamed.issuer.checkAccount(OLD_ID, new Secret(SECRET));
    assert(!check.ok);
    expect(unnamed.s3).toEqual([`GET ${HOST}/`]);
    expect(check.facts).toContain("R2 answered HTTP 403 AccessDenied");
    expect(check.fix).toBe(
      `name a bucket token "ci images" can list with bucket in the issuer table, or let it list the account's buckets at https://dash.cloudflare.com/?to=/:account/api-tokens`,
    );

    const named = r2([token], {}, "images");
    assert((await named.issuer.checkAccount(OLD_ID, new Secret(SECRET))).ok);
    const created = await named.issuer.create("ci-images-a1b2c3");
    expect(await named.issuer.revoke(OLD_ID, created.secret)).toBe("revoked");
    expect(named.s3).toEqual(Array(3).fill(`GET ${HOST}/images?list-type=2&max-keys=1`));

    const eu = r2([token], {}, "eu/images");
    assert((await eu.issuer.checkAccount(OLD_ID, new Secret(SECRET))).ok);
    expect(eu.s3).toEqual([
      `GET ${ACCOUNT}.eu.r2.cloudflarestorage.com/images?list-type=2&max-keys=1`,
    ]);
  });

  test("R2's AccessDenied doesn't prove the pair, and names the request keypin signs", async () => {
    const { issuer } = r2([OLD], { r2: { denies: true } });
    const check = await issuer.checkAccount(OLD_ID, new Secret(SECRET));
    assert(!check.ok);
    expect(check.facts).toBe(
      'the vault holds R2 credentials of account API token "ci images"; R2 answered HTTP 403 AccessDenied',
    );
    expect(check.reason).toBe(
      "keypin signs a request to list bucket ci-images with the pair to prove it works, and R2 denied it",
    );
    expect(check.fix).toBe(
      `let token "ci images" list bucket ci-images at https://dash.cloudflare.com/?to=/:account/api-tokens, or rotate the pair by hand`,
    );
  });

  test.each([
    [null, SECRET, "keypin doesn't know the vault's R2 access key ID", "key_id"],
    [
      "AKIAIOSFODNN7EXAMPLE",
      SECRET,
      "the vault's R2 access key ID isn't a Cloudflare API token ID",
      "Access Key ID",
    ],
    [OLD_ID, VALUE, "the vault doesn't hold an R2 secret access key", "not the token"],
    [
      OLD_ID,
      SECRET.toUpperCase(),
      "the vault doesn't hold an R2 secret access key",
      "Secret Access Key",
    ],
  ])("refuses id %s before any request", async (id, secret, facts, fix) => {
    const { issuer, requests } = r2();
    const check = await issuer.checkAccount(id, new Secret(secret));
    assert(!check.ok);
    expect(check.facts).toBe(facts);
    expect(check.fix).toContain(fix);
    expect(requests).toEqual([]);
    expectNoSecret(check);
  });

  test("a secret that isn't the SHA-256 of the token's value is refused, and nothing is copied", async () => {
    const { issuer, effects } = r2();
    const wrong = sha256("cfat_someothertoken");
    const check = await issuer.checkAccount(OLD_ID, new Secret(wrong));
    assert(!check.ok);
    expect(check.facts).toBe(
      'the vault holds R2 credentials of account API token "ci images"; R2 answered HTTP 403 SignatureDoesNotMatch',
    );
    expect(check.reason).toBe(
      `R2 doesn't accept the vault's secret access key for token "ci images": it isn't the SHA-256 of that token's value, or this computer's clock is off`,
    );
    expect(check.fix).toBe(
      "put the Access Key ID and Secret Access Key of the same token in the vault",
    );
    await expect(issuer.create("ci-images")).rejects.toThrow("checkAccount");
    expect(effects).toEqual([]);
    expect(JSON.stringify(check)).not.toContain(wrong);
  });

  test("a token without an R2 permission is refused before R2 is asked", async () => {
    const workers = {
      ...bucketPolicy("x"),
      permission_groups: [
        { id: "e086da7e2179491d91ee5f35b3ca210a", name: "Workers Scripts Write" },
      ],
    };
    const { issuer, requests } = r2([{ ...OLD, policies: [workers] }]);
    const check = await issuer.checkAccount(OLD_ID, new Secret(SECRET));
    assert(!check.ok);
    expect(check.reason).toBe(
      `token "ci images" has no R2 permission, so its credentials can't sign in to R2`,
    );
    expect(check.fix).toContain(`kind = "cloudflare"`);
    expect(requests).not.toContain("GET R2");
  });

  test("a permission Cloudflare returns without a name is left to the signed request", async () => {
    const unnamed = { ...bucketPolicy("ci-images"), permission_groups: [{ id: ITEM_WRITE.id }] };
    const { issuer, s3 } = r2([{ ...OLD, policies: [unnamed] }]);
    assert((await issuer.checkAccount(OLD_ID, new Secret(SECRET))).ok);
    expect(s3).toEqual([`GET ${HOST}/ci-images?list-type=2&max-keys=1`]);
    const everyBucket = {
      ...bucketPolicy("x"),
      resources: {
        [`com.cloudflare.api.account.${ACCOUNT}`]: { "com.cloudflare.edge.r2.bucket.*": "*" },
      },
      permission_groups: [{ id: "bf7481a1826f439697cb59a20b22293e" }],
    };
    const all = r2([{ ...OLD, policies: [everyBucket] }]);
    assert((await all.issuer.checkAccount(OLD_ID, new Secret(SECRET))).ok);
    expect(all.s3).toEqual([`GET ${HOST}/`]);
  });

  test("an expired or disabled token is refused before R2 is asked", async () => {
    for (const [token, says] of [
      [
        { ...OLD, expires_on: "2026-11-10T00:00:00Z", issued_on: "2026-10-01T00:00:00Z" },
        "expired at Cloudflare",
      ],
      [{ ...OLD, status: "disabled" as const }, "is disabled at Cloudflare"],
    ] as const) {
      const { issuer, requests } = r2([token]);
      const check = await issuer.checkAccount(OLD_ID, new Secret(SECRET));
      assert(!check.ok);
      expect(check.reason).toContain(says);
      expect(requests).not.toContain("GET R2");
    }
  });

  test("a token the admin token can't see says keypin rotates account API tokens' credentials", async () => {
    const { issuer } = r2([]);
    const check = await issuer.checkAccount(OLD_ID, new Secret(SECRET));
    assert(!check.ok);
    expect(check.reason).toContain(
      `account ${ACCOUNT} has no account API token ${OLD_ID} the admin token can see`,
    );
    expect(check.fix).toContain("keypin rotates R2 credentials of account API tokens");
  });

  test("refuses when the admin token is the token the credentials come from", async () => {
    const { issuer, requests } = r2();
    const check = await issuer.checkAccount(ADMIN_ID, new Secret(sha256(ADMIN)));
    assert(!check.ok);
    expect(check.reason).toContain("the admin token is the token keypin would rotate");
    expect(requests).toHaveLength(1);
  });

  test("an R2 error that isn't a refusal stops the check", async () => {
    const { issuer } = r2([OLD], { r2: { fails: 500 } });
    await expect(issuer.checkAccount(OLD_ID, new Secret(SECRET))).rejects.toThrow(
      `R2 GET ${HOST}/ci-images returned HTTP 500 InternalError`,
    );
  });
});

describe("create and revoke for R2 credentials", () => {
  test("create and revoke reject until checkAccount passes", async () => {
    const { issuer, effects } = r2();
    await expect(issuer.create("ci-images")).rejects.toThrow("checkAccount");
    await expect(issuer.revoke(OLD_ID, new Secret(SECRET))).rejects.toThrow("checkAccount");
    expect(effects).toEqual([]);
  });

  test("the new key is the token's ID and the SHA-256 of its value, and it signs in to R2", async () => {
    const { issuer, effects, world } = r2();
    assert((await issuer.checkAccount(OLD_ID, new Secret(SECRET))).ok);
    const created = await issuer.create("ci-images-a1b2c3");
    const made = world.load().tokens.find((t) => t.id === created.id);
    assert(made);
    expect(made.value.startsWith(PREFIX)).toBe(true);
    expect(created.secret.reveal()).toBe(sha256(made.value));
    expect(made.policies).toEqual([
      {
        effect: "allow",
        resources: bucketPolicy("ci-images").resources,
        permission_groups: [ITEM_WRITE],
      },
    ]);
    expect(effects).toHaveLength(1);
    expect(effects[0]).toContain(`cloudflare create token ${created.id}`);
    assert((await issuer.checkAccount(created.id, created.secret)).ok);
    expectNoSecret(created, effects);
  });

  test("revoke deletes the old token once the vault holds the new pair, and refuses the new one", async () => {
    const { issuer, effects } = r2();
    assert((await issuer.checkAccount(OLD_ID, new Secret(SECRET))).ok);
    const created = await issuer.create("ci-images-a1b2c3");
    const held = await issuer.revoke(created.id, created.secret).catch((e: unknown) => e);
    assert(held instanceof RevokeRefused);
    expect(held.message).toBe("it's the token the vault holds");
    expect(await issuer.revoke(OLD_ID, created.secret)).toBe("revoked");
    expect(await issuer.revoke(OLD_ID, created.secret)).toBe("already gone");
    expect(effects.at(-1)).toBe(`cloudflare delete token ${OLD_ID}`);
  });

  test("revoke refuses the token the vault's secret signs for, the admin token, and a value that isn't a secret access key", async () => {
    const { issuer, effects } = r2();
    assert((await issuer.checkAccount(OLD_ID, new Secret(SECRET))).ok);
    const refusal = (id: string, secret: string) =>
      issuer.revoke(id, new Secret(secret)).catch((e: unknown) => e);
    const vault = await refusal(OLD_ID, SECRET);
    assert(vault instanceof RevokeRefused);
    expect(vault.message).toBe("it's the token the vault holds");
    const admin = await refusal(ADMIN_ID, SECRET);
    assert(admin instanceof RevokeRefused);
    expect(admin.message).toBe("it's the admin token keypin signs in with");
    const raw = await refusal(OLD_ID, VALUE);
    assert(raw instanceof RevokeRefused);
    expect(raw.message).toBe(
      "the vault doesn't hold an R2 secret access key, so keypin can't tell which token it comes from",
    );
    expect(effects).toEqual([]);
    expectNoSecret(vault, admin, raw);
  });

  test("revoke deletes nothing when Cloudflare doesn't say which token the admin token is", async () => {
    const { issuer, effects, outage } = r2([
      OLD,
      { id: "b".repeat(32), name: "older", value: "cfat_older", policies: [bucketPolicy("x")] },
    ]);
    assert((await issuer.checkAccount(OLD_ID, new Secret(SECRET))).ok);
    outage.verify = true;
    const failed = await issuer.revoke("b".repeat(32), new Secret(SECRET)).catch((e: unknown) => e);
    assert(failed instanceof Error && !(failed instanceof RevokeRefused));
    expect(failed.message).toBe(
      `keypin can't tell whether token ${"b".repeat(32)} is the admin token: Cloudflare GET ${API.replace("/client/v4", "")}/verify returned HTTP 503`,
    );
    expect(effects).toEqual([]);
    expectNoSecret(failed);
  });

  test("revoke refuses when R2's answer doesn't say whether the vault's secret signs for the token", async () => {
    const { issuer, effects, storage } = r2();
    assert((await issuer.checkAccount(OLD_ID, new Secret(SECRET))).ok);
    storage.denies = true;
    const refused = await issuer.revoke(OLD_ID, new Secret(SECRET)).catch((e: unknown) => e);
    assert(refused instanceof RevokeRefused);
    expect(refused.message).toBe(
      "keypin can't tell whether the vault's R2 credentials come from it: R2 answered HTTP 403 AccessDenied",
    );
    expect(effects).toEqual([]);
  });

  test("revoke refuses a token R2 turns away without checking the signature, such as one disabled since the check", async () => {
    const { issuer, effects, world } = r2();
    assert((await issuer.checkAccount(OLD_ID, new Secret(SECRET))).ok);
    const now = world.load();
    world.save({
      ...now,
      tokens: now.tokens.map((t) => (t.id === OLD_ID ? { ...t, status: "disabled" as const } : t)),
    });
    const refused = await issuer.revoke(OLD_ID, new Secret(SECRET)).catch((e: unknown) => e);
    assert(refused instanceof RevokeRefused);
    expect(refused.message).toBe(
      "keypin can't tell whether the vault's R2 credentials come from it: R2 answered HTTP 401 Unauthorized",
    );
    expect(effects).toEqual([]);
  });

  test("revoke refuses an object token on every bucket with no bucket named, as R2 denies listing the buckets before it checks the signature", async () => {
    const OLDER = "b".repeat(32);
    const objects = {
      ...bucketPolicy("x"),
      resources: {
        [`com.cloudflare.api.account.${ACCOUNT}`]: { "com.cloudflare.edge.r2.bucket.*": "*" },
      },
    };
    const { issuer, effects, s3 } = r2([
      OLD,
      { id: OLDER, name: "older", value: "cfat_older", policies: [objects] },
    ]);
    assert((await issuer.checkAccount(OLD_ID, new Secret(SECRET))).ok);
    const refused = await issuer.revoke(OLDER, new Secret(SECRET)).catch((e: unknown) => e);
    assert(refused instanceof RevokeRefused);
    expect(refused.message).toBe(
      "keypin can't tell whether the vault's R2 credentials come from it: R2 answered HTTP 403 AccessDenied",
    );
    expect(s3.at(-1)).toBe(`GET ${HOST}/`);
    expect(effects).toEqual([]);
  });

  test("revoke refuses an expired token, as R2 denies it before it checks the signature", async () => {
    const OLDER = "b".repeat(32);
    const { issuer, effects } = r2([
      OLD,
      {
        id: OLDER,
        name: "older",
        value: "cfat_older",
        status: "expired",
        policies: [bucketPolicy("ci-images")],
      },
    ]);
    assert((await issuer.checkAccount(OLD_ID, new Secret(SECRET))).ok);
    const refused = await issuer.revoke(OLDER, new Secret(SECRET)).catch((e: unknown) => e);
    assert(refused instanceof RevokeRefused);
    expect(refused.message).toBe(
      "keypin can't tell whether the vault's R2 credentials come from it: R2 answered HTTP 403 AccessDenied",
    );
    expect(effects).toEqual([]);
  });

  test("rollback deletes the new token while the vault still holds the old pair", async () => {
    const { issuer, effects } = r2();
    assert((await issuer.checkAccount(OLD_ID, new Secret(SECRET))).ok);
    const created = await issuer.create("ci-images-a1b2c3");
    expect(await issuer.revoke(created.id, new Secret(SECRET))).toBe("revoked");
    expect(effects.at(-1)).toBe(`cloudflare delete token ${created.id}`);
  });

  test("create waits for R2 to accept the new pair, and deletes the token if it never does", async () => {
    const { issuer, effects, s3, world } = r2([OLD], { r2: { ignoresNew: true } });
    assert((await issuer.checkAccount(OLD_ID, new Secret(SECRET))).ok);
    const failed = await issuer.create("ci-images-a1b2c3").catch((e: unknown) => e);
    assert(failed instanceof NothingChanged);
    expect(failed.message).toBe(
      `R2 didn't accept the new token 0001${"e".repeat(28)}'s credentials within 60 seconds, so keypin deleted it. Run this again`,
    );
    expect(s3).toHaveLength(31);
    expect(effects.at(-1)).toBe(`cloudflare delete token 0001${"e".repeat(28)}`);
    expect(world.load().tokens.map((t) => t.id)).toEqual([OLD_ID, ADMIN_ID]);
  });

  test("an R2 issuer needs the account its buckets belong to", () => {
    expect(() => new CloudflareIssuer({ admin: async () => new Secret(ADMIN), r2: true })).toThrow(
      "R2 credentials need the Cloudflare account ID their buckets belong to",
    );
  });
});

describe("the cloudflare-r2 issuer table", () => {
  const map = (fields: string, idKey = true) => `
[project]
name = "app"
revision = "1.0"

[profiles.prod]
R2_SECRET_ACCESS_KEY = { description = "a key", providers = ["onepassword://my.1password.com@Private"], ref = { item = "r2 secret", field = "credential" } }
${idKey ? `R2_ACCESS_KEY_ID = { description = "its ID", providers = ["onepassword://my.1password.com@Private"], ref = { item = "r2 key id", field = "credential" } }` : ""}

[tool.keypin.prod.R2_SECRET_ACCESS_KEY]
name = "ci-images"
issuer = { kind = "cloudflare-r2", admin = "op://Private/cloudflare token maker/credential"${fields} }
`;
  const parse = (fields: string, idKey = true) =>
    readSecretspec(
      map(fields, idKey),
      "/w/secretspec.toml",
      [],
      [cloudflareR2Issuer],
      [onePasswordVault],
    );

  test("reads account_id and key_id, pairs the two keys and keeps the name", () => {
    const parsed = parse(`, account_id = "${ACCOUNT}", key_id = "R2_ACCESS_KEY_ID"`);
    assert(parsed.ok, parsed.ok ? "" : parsed.errors.join("\n"));
    const entry = parsed.map.keys[0]?.environments.prod;
    expect(entry?.issuer).toMatchObject({
      kind: "cloudflare-r2",
      accountId: ACCOUNT,
      keyId: "R2_ACCESS_KEY_ID",
    });
    expect(entry?.idKey).toBe("R2_ACCESS_KEY_ID");
    expect(entry?.name).toBe("ci-images");
  });

  test("reads an optional bucket for the proof, with its jurisdiction", () => {
    const parsed = parse(
      `, account_id = "${ACCOUNT}", key_id = "R2_ACCESS_KEY_ID", bucket = "eu/images"`,
    );
    assert(parsed.ok, parsed.ok ? "" : parsed.errors.join("\n"));
    expect(parsed.map.keys[0]?.environments.prod?.issuer).toMatchObject({ bucket: "eu/images" });
  });

  test.each([
    [`, key_id = "R2_ACCESS_KEY_ID"`, true, `missing field "account_id"`],
    [`, account_id = "${ACCOUNT}"`, true, `missing field "key_id"`],
    [
      `, account_id = "acme", key_id = "R2_ACCESS_KEY_ID"`,
      true,
      `field "account_id" must be a Cloudflare account ID`,
    ],
    [
      `, account_id = "<account id>", key_id = "R2_ACCESS_KEY_ID"`,
      true,
      `field "account_id" is a <...> placeholder`,
    ],
    [
      `, account_id = "${ACCOUNT}", key_id = "R2_ACCESS_KEY_ID", bucket = "Images"`,
      true,
      `field "bucket" must be an R2 bucket name, or its jurisdiction and name such as "eu/images"`,
    ],
    [
      `, account_id = "${ACCOUNT}", key_id = "R2_ACCESS_KEY_ID", region = "eu"`,
      true,
      `unknown field "region" for cloudflare-r2`,
    ],
    [
      `, account_id = "${ACCOUNT}", key_id = "R2_ACCESS_KEY_ID"`,
      false,
      `field "key_id" names "R2_ACCESS_KEY_ID", which isn't a secret of [profiles.prod]`,
    ],
  ])("refuses %s", (fields, idKey, error) => {
    const parsed = parse(fields, idKey);
    assert(!parsed.ok);
    expect(parsed.errors.join("\n")).toContain(error);
  });
});
