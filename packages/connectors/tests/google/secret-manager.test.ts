import { assert, describe, expect, test } from "vite-plus/test";
import { type Fetch, readSecretspec, Secret } from "@keypin/core";
import { expectNoneOf } from "@keypin/core/testing";
import {
  CREDENTIALS_VARIABLE,
  googleCredentials,
  googleSecretManager,
  SecretManagerDestination,
} from "../../src/google/index";
import {
  FAKE_OIDC_URL,
  type FakeFederation,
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
const SUBJECT = "eyJ-subject-token-sentinel-41c9";
const REQUEST_TOKEN = "request-token-sentinel-0d6e";
const PROVIDER =
  "//iam.googleapis.com/projects/481537286014/locations/global/workloadIdentityPools/github/providers/acme";
const DEPLOYER = "deployer@acme-prod.iam.gserviceaccount.com";
const NOW = () => new Date("2026-12-12T12:00:00Z");

function federationConfig(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: "external_account",
    audience: PROVIDER,
    subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
    token_url: "https://sts.googleapis.com/v1/token",
    service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${DEPLOYER}:generateAccessToken`,
    credential_source: {
      url: `${FAKE_OIDC_URL}?audience=${encodeURIComponent(`https:${PROVIDER}`)}`,
      headers: { Authorization: `Bearer ${REQUEST_TOKEN}` },
      format: { type: "json", subject_token_field_name: "value" },
    },
    ...over,
  });
}

const FEDERATION: FakeFederation = {
  audience: PROVIDER,
  subjectToken: SUBJECT,
  requestToken: REQUEST_TOKEN,
  impersonate: DEPLOYER,
};

function setup({
  credentials = KEY_FILE,
  files = {},
  secret = "stripe-key",
  ...over
}: Partial<FakeSecretManager> & {
  credentials?: string | undefined;
  files?: Record<string, string>;
  secret?: string;
} = {}) {
  const fake: FakeSecretManager = {
    serviceAccount: EMAIL,
    privateKey: PRIVATE_KEY,
    federation: FEDERATION,
    projects: { "acme-prod": { number: "481537286014", secrets: { "stripe-key": ["old"] } } },
    ...over,
  };
  const google = secretManagerFetch(fake);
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
  const env = credentials === undefined ? {} : { [CREDENTIALS_VARIABLE]: credentials };
  const destination = new SecretManagerDestination({
    project: "acme-prod",
    secret,
    login: () =>
      googleCredentials({ env, fetch, now: NOW, read: (path) => files[path] ?? null }, "fix it"),
    fetch,
    now: NOW,
  });
  return { fake, google, requests, destination };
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

describe("workload identity federation", () => {
  test("signs in with the config google-github-actions/auth writes, as the service account it impersonates", async () => {
    const { destination, google, requests } = setup({ credentials: federationConfig() });
    expect(await destination.checkAccount()).toMatchObject({ ok: true, publisher: DEPLOYER });
    await destination.write("STRIPE_KEY", new Secret(VALUE));
    expect(google.latest("acme-prod", "stripe-key")).toBe(VALUE);
    const [oidc, sts, impersonation] = requests;
    expect(oidc?.auth).toBe(`Bearer ${REQUEST_TOKEN}`);
    const form = new URLSearchParams(sts?.body);
    expect(Object.fromEntries(form)).toEqual({
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      audience: PROVIDER,
      scope: "https://www.googleapis.com/auth/cloud-platform",
      requested_token_type: "urn:ietf:params:oauth:token-type:access_token",
      subject_token: SUBJECT,
      subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
    });
    expect(impersonation?.url).toContain(`${encodeURIComponent(DEPLOYER)}:generateAccessToken`);
    expect(requests.filter((r) => r.url.includes("secretmanager")).map((r) => r.auth)).toEqual([
      "Bearer ya29.impersonated-1",
      "Bearer ya29.impersonated-1",
    ]);
  });

  test("reads the token from a file, and signs in as the pool without impersonation", async () => {
    const config = federationConfig({
      service_account_impersonation_url: undefined,
      credential_source: { file: "/run/token" },
    });
    const { destination, google } = setup({
      credentials: config,
      files: { "/run/token": `${SUBJECT}\n` },
      federation: { ...FEDERATION, impersonate: null },
    });
    expect(await destination.checkAccount()).toMatchObject({
      ok: true,
      publisher: "workload identity pool github (provider acme)",
    });
    await destination.write("STRIPE_KEY", new Secret(VALUE));
    expect(google.latest("acme-prod", "stripe-key")).toBe(VALUE);
  });

  test("a token STS refuses fails the check without showing the token", async () => {
    const { destination } = setup({
      credentials: federationConfig(),
      federation: { ...FEDERATION, audience: "//iam.googleapis.com/elsewhere" },
    });
    const check = await destination.checkAccount();
    assert(!check.ok);
    expect(check.reason).toContain("Google STS answered HTTP 400 invalid_grant");
    expect(check.reason).toContain("workload identity pool github");
    expect(check.fix).toContain("attribute condition");
    expectNoneOf([SUBJECT, REQUEST_TOKEN], check);
  });

  test("a pool that can't act as the service account says which role to grant", async () => {
    const { destination } = setup({
      credentials: federationConfig(),
      federation: { ...FEDERATION, canImpersonate: false },
    });
    const check = await destination.checkAccount();
    assert(!check.ok);
    expect(check.publisher).toBe(DEPLOYER);
    expect(check.fix).toBe(
      `give the pool's principal for this job the Workload Identity User role (roles/iam.workloadIdentityUser) on ${DEPLOYER}`,
    );
  });

  test("a token URL that answers with an error says where to run keypin", async () => {
    const { destination } = setup({
      credentials: federationConfig({
        credential_source: { url: FAKE_OIDC_URL, headers: { Authorization: "Bearer expired" } },
      }),
    });
    const check = await destination.checkAccount();
    assert(!check.ok);
    expect(check.reason).toContain("the URL in credential_source returned HTTP 401");
    expect(check.fix).toContain("the CI job that wrote");
  });

  test.each([
    [
      { credential_source: { environment_id: "aws1", regional_cred_verification_url: "x" } },
      "reads AWS credentials",
    ],
    [{ credential_source: { executable: { command: "/bin/token" } } }, "runs a program"],
    [
      { audience: "//iam.googleapis.com/locations/global/workforcePools/staff/providers/okta" },
      "workforce pool",
    ],
    [{ token_url: "https://sts.acme.test/v1/token" }, "isn't Google's STS"],
    [{ token_url: "https://sts.googleapis.com@acme.test/v1/token" }, "isn't Google's STS"],
    [{ token_url: "https://sts.googleapis.com./v1/token" }, "isn't Google's STS"],
    [{ token_url: "https://sts.googleapis.com.acme.test/v1/token" }, "isn't Google's STS"],
    [{ token_url: "https://acme.test@sts.googleapis.com/v1/token" }, "isn't Google's STS"],
    [{ token_url: "https://sts.googleapis.com:8443/v1/token" }, "isn't Google's STS"],
    [{ token_url: "http://sts.googleapis.com/v1/token" }, "isn't Google's STS"],
    [{ universe_domain: "acme.test" }, "isn't Google's STS"],
    [
      { service_account_impersonation_url: "https://acme.test/impersonate" },
      "isn't Google's generateAccessToken",
    ],
    [
      {
        service_account_impersonation_url:
          "https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/%E0%A4%A:generateAccessToken",
      },
      "isn't Google's generateAccessToken",
    ],
    [
      { credential_source: { url: FAKE_OIDC_URL, format: { type: "json" } } },
      "subject_token_field_name",
    ],
  ])("refuses a config keypin can't use before any request: %j", async (over, reason) => {
    const { destination, requests } = setup({ credentials: federationConfig(over) });
    const check = await destination.checkAccount();
    assert(!check.ok);
    expect(check.reason).toContain(reason);
    expect(check.publisher).toBe("unknown");
    expect(requests).toEqual([]);
  });
});

describe("sign-in refusals", () => {
  test("without KEYPIN_GOOGLE_CREDENTIALS, says how to sign in and that GOOGLE_APPLICATION_CREDENTIALS isn't used", async () => {
    const google = secretManagerFetch({
      serviceAccount: EMAIL,
      privateKey: PRIVATE_KEY,
      projects: {},
    });
    const destination = new SecretManagerDestination({
      project: "acme-prod",
      secret: "stripe-key",
      login: () =>
        googleCredentials(
          {
            env: { GOOGLE_APPLICATION_CREDENTIALS: "/keys/app.json" },
            fetch: google.fetch,
            now: NOW,
          },
          "fix it",
        ),
      fetch: google.fetch,
    });
    const check = await destination.checkAccount();
    assert(!check.ok);
    expect(check.reason).toContain(`${CREDENTIALS_VARIABLE}, which isn't set`);
    expect(check.reason).toContain(
      "GOOGLE_APPLICATION_CREDENTIALS is set, but keypin doesn't sign in with it",
    );
  });

  test.each([
    [
      JSON.stringify({ type: "authorized_user", refresh_token: "r" }),
      "a gcloud user login (authorized_user)",
    ],
    [JSON.stringify({ type: "impersonated_service_account" }), "an impersonation config"],
    [JSON.stringify({ type: "external_account_authorized_user" }), "a workforce identity login"],
    ['{"not": "credentials"}', "no Google Cloud credentials"],
  ])("refuses other credentials: %s", async (credentials, holds) => {
    const { destination, requests } = setup({ credentials });
    const check = await destination.checkAccount();
    assert(!check.ok);
    expect(check.reason).toContain(`${CREDENTIALS_VARIABLE} holds ${holds}`);
    expect(check.reason).toContain(
      "a service account's JSON key or a workload identity federation config",
    );
    expect(requests).toEqual([]);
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
  test("an account that can't read the secret fails the check with the role to grant", async () => {
    const { destination } = setup({ canRead: false });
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

  test("an account that can't add versions says which role to grant", async () => {
    const { destination } = setup({ canAdd: false });
    await destination.checkAccount();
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

  test("check lists the sign-in step only when a key publishes to Secret Manager", async () => {
    const project = { folder: "/p", used: false };
    const missing = await googleSecretManager.prerequisites?.(
      { ...project, targets: [target] },
      { env: {} },
    );
    expect(missing?.map((p) => p.title)).toEqual(["Sign in to Google Cloud"]);
    expect(
      await googleSecretManager.prerequisites?.({ ...project, targets: [] }, { env: {} }),
    ).toEqual([]);
    const set = { env: { [CREDENTIALS_VARIABLE]: "/keys/sa.json" } };
    expect(
      await googleSecretManager.prerequisites?.({ ...project, targets: [target] }, set),
    ).toEqual([]);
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
    expect(errors(map(`project = "Acme Prod"\nsecret = "stripe-key"`))).toContain(
      `field "project" must be a Google Cloud project ID or number`,
    );
    expect(errors(map(`project = "acme-prod"\nsecret = "stripe/key"`))).toContain(
      `field "secret" must be a secret name`,
    );
    expect(errors(map(`project = "acme-prod"\nsecret = "s"\nlocation = "us-east1"`))).toContain(
      `unknown field "location"`,
    );
  });

  test("two keys can't publish to the same secret", () => {
    const other = `[[tool.keypin.prod.OTHER_KEY.publish]]\nto = "google-secret-manager"\nproject = "acme-prod"\nsecret = "stripe-key"\n`;
    expect(errors(map(`project = "acme-prod"\nsecret = "stripe-key"`, other))).toContain(
      "writes the same destination secret",
    );
  });

  test("ids round-trip, with a project number too", () => {
    expect(googleSecretManager.fromId(googleSecretManager.id(target), "acme-prod")).toEqual(target);
    const numbered = { ...target, account: "481537286014", project: "481537286014" };
    expect(googleSecretManager.fromId(googleSecretManager.id(numbered), "x")).toEqual(numbered);
    expect(googleSecretManager.fromId("acme-prod/a/b", "acme-prod")).toBeUndefined();
  });
});
