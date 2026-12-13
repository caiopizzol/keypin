import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert, describe, expect, test } from "vite-plus/test";
import { type Fetch, readSecretspec, Secret } from "@keypin/core";
import { expectNoneOf } from "@keypin/core/testing";
import {
  CREDENTIALS_VARIABLE,
  gcloudRunner,
  googleCredentials,
  googleSecretManager,
  SecretManagerDestination,
} from "../../src/google/index";
import {
  type FakeGcloud,
  fakeGcloud,
  fakePrivateKey,
  type FakeSecretManager,
  secretManagerFetch,
  serviceAccountJson,
} from "../../src/google/testing";
import { onePasswordVault } from "../../src/onepassword/index";

const EMAIL = "keypin-publisher@acme-prod.iam.gserviceaccount.com";
const PRIVATE_KEY = fakePrivateKey();
const KEY_FILE = serviceAccountJson(EMAIL, PRIVATE_KEY);
const VALUE = "sk_live_value-sentinel-7f3a";
const GCLOUD_TOKEN = "ya29.gcloud-token-sentinel-41c9";
const DEPLOYER = "deployer@acme-prod.iam.gserviceaccount.com";
const NOW = () => new Date("2026-12-12T12:00:00Z");

const GCLOUD: FakeGcloud = {
  login: "signed in",
  token: GCLOUD_TOKEN,
  email: DEPLOYER,
  account: DEPLOYER,
};

function setup({
  credentials = KEY_FILE,
  files = {},
  secret = "stripe-key",
  gcloud = {},
  ...over
}: Partial<Omit<FakeSecretManager, "gcloud">> & {
  credentials?: string | null;
  files?: Record<string, string>;
  secret?: string;
  gcloud?: Partial<FakeGcloud>;
} = {}) {
  const fake: FakeSecretManager = {
    serviceAccount: EMAIL,
    privateKey: PRIVATE_KEY,
    gcloud: { ...GCLOUD, ...gcloud },
    projects: { "acme-prod": { number: "481537286014", secrets: { "stripe-key": ["old"] } } },
    ...over,
  };
  const google = secretManagerFetch(fake);
  const run = fakeGcloud({ ...GCLOUD, ...gcloud });
  const requests: { method: string; url: string; body: string; auth: string }[] = [];
  const fetch: Fetch = async (url, init) => {
    requests.push({
      method: init.method,
      url,
      body: init.body ?? "",
      auth: init.headers.Authorization ?? "",
    });
    return google.fetch(url, init);
  };
  const env = credentials === null ? {} : { [CREDENTIALS_VARIABLE]: credentials };
  const login = googleCredentials({
    env,
    fetch,
    now: NOW,
    run,
    read: (path) => files[path] ?? null,
  });
  const destination = new SecretManagerDestination({
    project: "acme-prod",
    secret,
    login: () => login,
    fetch,
  });
  return { fake, google, requests, destination, run };
}

async function caught(promise: Promise<unknown>): Promise<Error> {
  const outcome = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  assert(outcome instanceof Error, "expected a rejection");
  return outcome;
}

describe("writing", () => {
  test("adds a version to an existing secret with a service account key", async () => {
    const { destination, google, requests } = setup({
      files: { "/keys/sa.json": KEY_FILE },
      credentials: "/keys/sa.json",
    });
    expect(await destination.checkAccount()).toEqual({
      ok: true,
      publisher: EMAIL,
      expected: "acme-prod",
      destinationAccount: "acme-prod",
    });
    const evidence = await destination.write("STRIPE_KEY", new Secret(VALUE));
    expect(google.latest("acme-prod", "stripe-key")).toBe(VALUE);
    expect(evidence).toMatchObject({
      secret: "STRIPE_KEY",
      secretId: "stripe-key",
      action: "added a version",
      version: "2",
    });
    expect(String(evidence.note)).toContain("new revision");
    expect(google.effects).toEqual(["google add version acme-prod/stripe-key"]);
    const add = requests.find((r) => r.url.endsWith(":addVersion"));
    expect(add?.url).toBe(
      "https://secretmanager.googleapis.com/v1/projects/acme-prod/secrets/stripe-key:addVersion",
    );
    expect(JSON.parse(add?.body ?? "{}")).toEqual({
      payload: { data: Buffer.from(VALUE).toString("base64") },
    });
    expect(requests.filter((r) => r.url.includes("oauth2"))).toHaveLength(1);
    expectNoneOf([VALUE, PRIVATE_KEY], evidence, google.effects, destination.describe());
  });

  test("creates a missing secret with automatic replication, then adds its first version", async () => {
    const { destination, google, requests } = setup({ secret: "resend-key" });
    expect((await destination.checkAccount()).ok).toBe(true);
    const evidence = await destination.write("RESEND_API_KEY", new Secret(VALUE));
    expect(evidence).toMatchObject({ action: "created", version: "1" });
    expect(google.effects).toEqual([
      "google create acme-prod/resend-key",
      "google add version acme-prod/resend-key",
    ]);
    const create = requests.find((r) => r.url.includes("?secretId="));
    expect(JSON.parse(create?.body ?? "{}")).toEqual({ replication: { automatic: {} } });
  });

  test("a secret created since the check gets a version, not an error", async () => {
    const { destination, fake, google } = setup({ secret: "resend-key" });
    await destination.checkAccount();
    const project = fake.projects["acme-prod"];
    assert(project);
    project.secrets["resend-key"] = [];
    expect(await destination.write("RESEND_API_KEY", new Secret(VALUE))).toMatchObject({
      action: "added a version",
      version: "1",
    });
    expect(google.effects).toEqual(["google add version acme-prod/resend-key"]);
  });
});

describe("gcloud", () => {
  test("without KEYPIN_GOOGLE_CREDENTIALS, publishes with the gcloud login as the account its token belongs to", async () => {
    const { destination, google, requests, run } = setup({ credentials: null });
    expect(await destination.checkAccount()).toMatchObject({ ok: true, publisher: DEPLOYER });
    await destination.write("STRIPE_KEY", new Secret(VALUE));
    expect(google.latest("acme-prod", "stripe-key")).toBe(VALUE);
    expect(run.calls).toEqual(["auth print-access-token"]);
    const [info, ...rest] = requests;
    expect(info).toMatchObject({
      method: "POST",
      url: "https://oauth2.googleapis.com/tokeninfo",
      body: "",
      auth: `Bearer ${GCLOUD_TOKEN}`,
    });
    expect(rest.map((r) => r.auth)).toEqual([`Bearer ${GCLOUD_TOKEN}`, `Bearer ${GCLOUD_TOKEN}`]);
  });

  test.each([
    ["signed in", true],
    ["hangs", false],
  ] as const)("one login serves every destination, so gcloud %s once", async (login, ok) => {
    const google = secretManagerFetch({
      serviceAccount: EMAIL,
      privateKey: PRIVATE_KEY,
      gcloud: GCLOUD,
      projects: { "acme-prod": { number: "1", secrets: { a: [], b: [] } } },
    });
    const run = fakeGcloud({ ...GCLOUD, login });
    const shared = googleCredentials({ env: {}, fetch: google.fetch, now: NOW, run });
    const each = ["a", "b"].map(
      (secret) =>
        new SecretManagerDestination({
          project: "acme-prod",
          secret,
          login: () => shared,
          fetch: google.fetch,
        }),
    );
    const checks = await Promise.all(each.map((d) => d.checkAccount()));
    expect(checks.map((c) => c.ok)).toEqual([ok, ok]);
    expect(run.calls).toEqual(["auth print-access-token"]);
  });

  test("a token tokeninfo can't name falls back to the gcloud account", async () => {
    const { destination, run } = setup({ credentials: null, gcloud: { email: null } });
    expect(await destination.checkAccount()).toMatchObject({ ok: true, publisher: DEPLOYER });
    expect(run.calls).toEqual(["auth print-access-token", "config get-value account"]);
  });

  test("with no name anywhere, says it signed in with the gcloud login", async () => {
    const { destination } = setup({ credentials: null, gcloud: { email: null, account: null } });
    expect(await destination.checkAccount()).toMatchObject({
      ok: true,
      publisher: "the gcloud login",
    });
  });

  test.each([
    ["missing", "keypin can't find gcloud on PATH", "install the Google Cloud CLI"],
    ["not logged in", "gcloud has no login keypin can use", "google-github-actions/auth"],
    ["hangs", "didn't answer in 30 seconds", "run gcloud auth print-access-token to see why"],
    ["broken", "gave keypin no token", "run gcloud auth print-access-token to see why"],
  ] as const)("gcloud %s fails the check and says what to do", async (login, reason, fix) => {
    const { destination, requests } = setup({ credentials: null, gcloud: { login } });
    const check = await destination.checkAccount();
    assert(!check.ok);
    expect(check.publisher).toBe("unknown");
    expect(check.reason).toContain(reason);
    expect(check.reason).toContain("keypin signs in to Google Cloud with gcloud");
    expect(check.fix).toContain(fix);
    expect(requests).toEqual([]);
  });

  test("on Windows, says to use a key file", async () => {
    const run = fakeGcloud(GCLOUD);
    const login = googleCredentials({
      env: {},
      fetch: async () => new Response(),
      now: NOW,
      run,
      platform: "win32",
    });
    assert(!("facts" in login));
    const made = await login.token();
    assert("facts" in made);
    expect(made.facts).toBe("keypin can't run gcloud on Windows yet");
    expect(run.calls).toEqual([]);
  });

  test("a refused write never shows the gcloud token", async () => {
    const { destination } = setup({ credentials: null, failWrites: true });
    await destination.checkAccount();
    const failed = await caught(destination.write("STRIPE_KEY", new Secret(VALUE)));
    expectNoneOf([GCLOUD_TOKEN, VALUE], failed);
  });
});

describe("running gcloud", () => {
  const bin = mkdtempSync(join(tmpdir(), "keypin-gcloud-"));
  const script = (body: string) => {
    const folder = mkdtempSync(join(bin, "bin-"));
    writeFileSync(join(folder, "gcloud"), `#!/bin/sh\n${body}\n`);
    chmodSync(join(folder, "gcloud"), 0o755);
    return folder;
  };

  test("finds gcloud on PATH, without keypin's sign-in variables and with prompts off", async () => {
    const folder = script('echo "$*|$KEYPIN_GOOGLE_CREDENTIALS|$CLOUDSDK_CORE_DISABLE_PROMPTS"');
    const run = gcloudRunner(
      { PATH: `${folder}:/usr/bin:/bin`, [CREDENTIALS_VARIABLE]: "/keys/sa.json" },
      [CREDENTIALS_VARIABLE],
    );
    expect(await run(["auth", "print-access-token"], 5000)).toMatchObject({
      ok: true,
      stdout: "auth print-access-token||1\n",
    });
  });

  test("tells a missing gcloud from one that hangs", async () => {
    const missing = gcloudRunner({ PATH: mkdtempSync(join(bin, "empty-")) }, []);
    expect(await missing(["auth", "print-access-token"], 5000)).toMatchObject({
      ok: false,
      missing: true,
    });
    const hangs = gcloudRunner({ PATH: `${script("sleep 5")}:/usr/bin:/bin` }, []);
    expect(await hangs(["auth", "print-access-token"], 200)).toMatchObject({
      ok: false,
      missing: false,
      timedOut: true,
    });
  });
});

describe("sign-in refusals", () => {
  test.each([
    [
      JSON.stringify({ type: "authorized_user", refresh_token: "r" }),
      "a gcloud user login (authorized_user)",
    ],
    [
      JSON.stringify({ type: "external_account", audience: "//iam.googleapis.com/x" }),
      "a workload identity federation config (external_account)",
    ],
    [JSON.stringify({ type: "impersonated_service_account" }), "an impersonation config"],
    [JSON.stringify({ type: "external_account_authorized_user" }), "a workforce identity login"],
  ])("sends other logins to gcloud: %s", async (credentials, holds) => {
    const { destination, requests, run } = setup({ credentials });
    const check = await destination.checkAccount();
    assert(!check.ok);
    expect(check.reason).toContain(`${CREDENTIALS_VARIABLE} holds ${holds}`);
    expect(check.fix).toBe(
      `unset ${CREDENTIALS_VARIABLE} so keypin signs in with gcloud, such as after gcloud auth login or google-github-actions/auth`,
    );
    expect(requests).toEqual([]);
    expect(run.calls).toEqual([]);
  });

  test.each([
    ["", `${CREDENTIALS_VARIABLE} is set but empty`],
    ['{"not": "credentials"}', "holds no service account key"],
  ])("refuses %j without falling back to gcloud", async (credentials, reason) => {
    const { destination, run } = setup({ credentials });
    const check = await destination.checkAccount();
    assert(!check.ok);
    expect(check.reason).toContain(reason);
    expect(run.calls).toEqual([]);
  });

  test("a value keypin can't read as a file fails the check without showing it", async () => {
    const encoded = Buffer.from(KEY_FILE).toString("base64");
    const { destination } = setup({ credentials: encoded });
    const check = await destination.checkAccount();
    assert(!check.ok);
    expect(check.reason).toContain(`keypin can't read the file ${CREDENTIALS_VARIABLE} names`);
    expectNoneOf([encoded], check);
  });

  test("a key Google refuses says to make a new one, without showing it", async () => {
    const { destination } = setup({ credentials: serviceAccountJson(EMAIL, fakePrivateKey()) });
    const check = await destination.checkAccount();
    assert(!check.ok);
    expect(check.publisher).toBe(EMAIL);
    expect(check.fix).toContain(`create a new JSON key for ${EMAIL}`);
    expectNoneOf([PRIVATE_KEY], check);
  });
});

describe("Secret Manager refusals", () => {
  test("an account that can add versions but not read the secret publishes", async () => {
    const { destination, google } = setup({ canRead: false });
    expect((await destination.checkAccount()).ok).toBe(true);
    await destination.write("STRIPE_KEY", new Secret(VALUE));
    expect(google.latest("acme-prod", "stripe-key")).toBe(VALUE);
  });

  test("an account that can read the secret but not add versions fails the check", async () => {
    const { destination, google } = setup({ canAdd: false });
    const check = await destination.checkAccount();
    assert(!check.ok);
    expect(check.reason).toBe(
      `${EMAIL} can't add versions to the secret stripe-key in project acme-prod`,
    );
    expect(check.fix).toContain(
      "Secret Manager Secret Version Adder role (roles/secretmanager.secretVersionAdder)",
    );
    expect(google.effects).toEqual([]);
  });

  test("an account that can't read the secret fails the check with the role to grant", async () => {
    const { destination } = setup({ canRead: false, canAdd: false });
    const check = await destination.checkAccount();
    assert(!check.ok);
    expect(check.reason).toBe(
      `${EMAIL} can't read the secret stripe-key in project acme-prod, or the project doesn't exist`,
    );
    expect(check.fix).toContain("Secret Manager Editor role (roles/secretmanager.editor)");
  });

  test("a project without the Secret Manager API says where to turn it on", async () => {
    const { destination } = setup({ apiDisabled: true });
    const check = await destination.checkAccount();
    assert(!check.ok);
    expect(check.reason).toBe("the Secret Manager API is turned off in project 481537286014");
    expect(check.fix).toContain("apis/library/secretmanager.googleapis.com?project=481537286014");
  });

  test("an organization policy that stops automatic replication says to create the secret by hand", async () => {
    const { destination, google } = setup({
      secret: "resend-key",
      policy: "constraints/gcp.resourceLocations",
    });
    await destination.checkAccount();
    const failed = await caught(destination.write("RESEND_API_KEY", new Secret(VALUE)));
    expect(failed.message).toContain(
      "the organization policy constraints/gcp.resourceLocations stops keypin",
    );
    expect(failed.message).toContain("create it in project acme-prod");
    expect(google.effects).toEqual([]);
  });

  test("an account that can't create secrets says to create it or grant the role", async () => {
    const { destination } = setup({ secret: "resend-key", canCreate: false });
    await destination.checkAccount();
    const failed = await caught(destination.write("RESEND_API_KEY", new Secret(VALUE)));
    expect(failed.message).toContain(`${EMAIL} can't create secrets in project acme-prod`);
    expect(failed.message).toContain("or create the secret resend-key yourself");
  });

  test("an account that loses add access after the check says which role to grant", async () => {
    const { destination, fake } = setup();
    await destination.checkAccount();
    fake.canAdd = false;
    const failed = await caught(destination.write("STRIPE_KEY", new Secret(VALUE)));
    expect(failed.message).toContain(
      `${EMAIL} can't add versions to the secret in project acme-prod`,
    );
  });

  test("a refused write never shows the value, plain or base64", async () => {
    const { destination } = setup({ failWrites: true });
    await destination.checkAccount();
    const failed = await caught(destination.write("STRIPE_KEY", new Secret(VALUE)));
    expect(failed.message).toContain("returned HTTP 400 INVALID_ARGUMENT");
    expectNoneOf([VALUE, Buffer.from(VALUE).toString("base64")], failed);
  });
});

describe("the kind", () => {
  const target = {
    to: "google-secret-manager",
    account: "acme-prod",
    project: "acme-prod",
    secret: "stripe-key",
  } as const;

  const host = (login: FakeGcloud["login"], env: Record<string, string> = {}) => {
    const gcloud = fakeGcloud({ ...GCLOUD, login });
    return { env, destinations: [], vaults: [], gcloud };
  };
  const project = { folder: "/p", used: false };
  const steps = async (made: ReturnType<typeof host>, targets = [target]) =>
    (await googleSecretManager.prerequisites?.({ ...project, targets }, made)) ?? [];

  test.each([
    ["missing", "not installed", "Install gcloud and sign in to Google Cloud", "gcloud auth login"],
    ["not logged in", "not logged in", "Sign in to Google Cloud", "google-github-actions/auth"],
    ["hangs", "sign-in failed", "Sign in to Google Cloud", "didn't answer in 30 seconds"],
  ] as const)("check says how to sign in when gcloud is %s", async (login, status, title, says) => {
    const [step, ...rest] = await steps(host(login));
    expect(rest).toEqual([]);
    expect(step).toMatchObject({ name: "Google Cloud", status, title, coversFailures: true });
    expect(step?.body.join("\n")).toContain(says);
  });

  test("check asks gcloud only when a key publishes to Secret Manager without a key file", async () => {
    const signedIn = host("signed in");
    expect(await steps(signedIn)).toEqual([]);
    expect(signedIn.gcloud.calls).toEqual(["auth print-access-token"]);
    const none = host("missing");
    expect(await steps(none, [])).toEqual([]);
    const keyed = host("missing", { [CREDENTIALS_VARIABLE]: "/keys/sa.json" });
    expect(await steps(keyed)).toEqual([]);
    expect([...none.gcloud.calls, ...keyed.gcloud.calls]).toEqual([]);
  });

  test("publishers in one run share the gcloud sign-in", async () => {
    const run = host("hangs");
    for (const secret of ["stripe-key", "resend-key"]) {
      const made = await googleSecretManager.publisher?.(run, "/p");
      const fields = { signInEnv: {}, signInVariables: [], ...made?.fields };
      expect(
        (await googleSecretManager.connect({ ...target, secret }, fields).checkAccount()).ok,
      ).toBe(false);
    }
    expect(run.gcloud.calls).toEqual(["auth print-access-token"]);
  });

  test("plans name the login keypin publishes with", () => {
    const publisher = (env: Record<string, string>) => ({ signInEnv: env, signInVariables: [] });
    expect(googleSecretManager.login(target, publisher({}))).toBe("the gcloud login");
    expect(
      googleSecretManager.login(target, publisher({ [CREDENTIALS_VARIABLE]: "/keys/sa.json" })),
    ).toBe(`the service account key in ${CREDENTIALS_VARIABLE}`);
  });

  const map = (fields: string, more = "") =>
    readSecretspec(
      `[project]\nname = "web"\nrevision = "1.0"\n\n[profiles.prod]\nSTRIPE_KEY = { description = "a key", providers = ["onepassword://my.1password.com@Private"], ref = { item = "web", field = "credential" } }\nOTHER_KEY = { description = "a key", providers = ["onepassword://my.1password.com@Private"], ref = { item = "other", field = "credential" } }\n\n[[tool.keypin.prod.STRIPE_KEY.publish]]\nto = "google-secret-manager"\n${fields}\n${more}`,
      "secretspec.toml",
      [googleSecretManager],
      [],
      [onePasswordVault],
    );
  const errors = (parsed: ReturnType<typeof map>) => (parsed.ok ? "" : parsed.errors.join("\n"));

  test("takes the project and secret, and pins the project", () => {
    const parsed = map(`project = "acme-prod"\nsecret = "stripe-key"`);
    assert(parsed.ok);
    expect(
      parsed.map.keys.find((k) => k.name === "STRIPE_KEY")?.environments.prod?.publish,
    ).toEqual([target]);
  });

  test("refuses a missing field, a name Google can't hold, and other fields", () => {
    expect(errors(map(`project = "acme-prod"`))).toContain(`missing field "secret"`);
    for (const project of ["Acme Prod", "acme", "acme-prod-", "9acme-prod"])
      expect(errors(map(`project = "${project}"\nsecret = "stripe-key"`))).toContain(
        `field "project" must be a Google Cloud project ID: 6 to 30 lowercase letters, digits and hyphens, starting with a letter and not ending with a hyphen`,
      );
    expect(errors(map(`project = "acme-prod"\nsecret = "stripe/key"`))).toContain(
      `field "secret" must be a secret name`,
    );
    expect(errors(map(`project = "acme-prod"\nsecret = "s"\nlocation = "us-east1"`))).toContain(
      `unknown field "location"`,
    );
  });

  test("refuses a project number and says how to find the project's ID", () => {
    expect(errors(map(`project = "481537286014"\nsecret = "stripe-key"`))).toContain(
      `field "project" must be the project's ID, not its number: find it with gcloud projects describe 481537286014 --format='value(projectId)'`,
    );
  });

  test("two keys can't publish to the same secret", () => {
    const other = `[[tool.keypin.prod.OTHER_KEY.publish]]\nto = "google-secret-manager"\nproject = "acme-prod"\nsecret = "stripe-key"\n`;
    expect(errors(map(`project = "acme-prod"\nsecret = "stripe-key"`, other))).toContain(
      "writes the same destination secret",
    );
  });

  test("ids round-trip, and a project number isn't one", () => {
    expect(googleSecretManager.fromId(googleSecretManager.id(target), "acme-prod")).toEqual(target);
    expect(googleSecretManager.fromId("481537286014/stripe-key", "x")).toBeUndefined();
    expect(googleSecretManager.fromId("acme-prod/a/b", "acme-prod")).toBeUndefined();
  });
});
