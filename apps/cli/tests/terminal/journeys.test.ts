import { mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { type Drive, drive } from "./drive";
import {
  BITWARDEN_PROD,
  FAKE_TOKEN,
  GCLOUD_ACCOUNT,
  GCLOUD_TOKEN,
  INFISICAL_PROJECT,
  ready,
  scenarios,
  SECRET_MANAGER_PUBLISHER,
  valuesOf,
} from "./scenarios";

const SLOW = 30_000;
const FINISHED = /^[✓✗] /;

function clean(result: Drive): void {
  expect(result.leaks).toEqual([]);
  expect(result.overlong).toEqual([]);
}

describe("the leak check", () => {
  test("knows a .env value the way keypin parses it: quoted, commented or padded", () => {
    const values = valuesOf({
      ...ready,
      files: {
        ".env": [
          'RESEND_API_KEY="review-secret-sentinel" # test fixture',
          "  export SENTRY_DSN = 'single-quoted-sentinel'  ",
          "TOKEN=bare-sentinel-value # note",
          "PORT=3000",
        ].join("\n"),
      },
    });
    expect(values).toEqual(
      expect.arrayContaining([
        "review-secret-sentinel",
        "single-quoted-sentinel",
        "bare-sentinel-value",
      ]),
    );
    expect(values).not.toContain("3000");
  });

  test("knows either Infisical access token", () => {
    const values = valuesOf({
      ...ready,
      env: {
        INFISICAL_UNIVERSAL_AUTH_ACCESS_TOKEN: "universal-access-token-sentinel",
        INFISICAL_TOKEN: "infisical-token-sentinel",
      },
    });
    expect(values).toEqual(
      expect.arrayContaining(["universal-access-token-sentinel", "infisical-token-sentinel"]),
    );
  });

  test("knows the value of a Cloudflare token the vault holds only the R2 hash of", () => {
    const tokens = scenarios["cloudflare-r2"]?.cloudflareTokens?.tokens ?? [];
    expect(tokens).not.toEqual([]);
    expect(valuesOf(scenarios["cloudflare-r2"] ?? ready)).toEqual(
      expect.arrayContaining(tokens.map((token) => token.value)),
    );
  });
});

describe("keypin in a real terminal", () => {
  test(
    "publish shows the plan, asks [y/N], and y writes once",
    async () => {
      const result = await drive({
        scenario: "ready",
        args: ["publish", "STRIPE_KEY"],
        answers: ["y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain("  + GitHub  acme/billing  first write  needs approval");
      expect(result.screen).toContain("Write 1 secret? [y/N] y");
      expect(result.screen).toMatch(/^✓ GitHub {2}acme\/billing {2}wrote STRIPE_KEY {2}\d+\.\ds$/m);
      expect(result.effects).toEqual([
        "destination write github-actions:acme/billing STRIPE_KEY (23 chars)",
      ]);
      expect(result.files[".local/state/keypin/state.json"]).toContain("STRIPE_KEY");
      clean(result);
    },
    SLOW,
  );

  test(
    "check skips a key read from the shell, and doesn't ask to import it from .env",
    async () => {
      const result = await drive({ scenario: "local-env", args: ["check"] });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain("Everything checks out.");
      expect(result.screen).not.toContain("DATABASE_URL");
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "publish to Supabase Edge Function secrets says functions read it with no redeploy",
    async () => {
      const result = await drive({
        scenario: "supabase-functions",
        args: ["publish", "STRIPE_KEY"],
        answers: ["y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "  + Supabase  abcdefghijklmnopqrst  first write  needs approval",
      );
      expect(result.screen).toContain(
        "    Edge Functions read the new value at once, with no redeploy",
      );
      expect(result.effects).toEqual([
        "destination write supabase-functions:abcdefghijklmnopqrst STRIPE_KEY (23 chars)",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "check without KEYPIN_SUPABASE_ACCESS_TOKEN says how to sign in to Supabase",
    async () => {
      const result = await drive({ scenario: "supabase-functions-no-token", args: ["check"] });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain("1 Sign in to Supabase");
      expect(result.screen).toContain("KEYPIN_SUPABASE_ACCESS_TOKEN, which isn't set");
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "publish to Vercel says new values need a new deployment, and triggers none",
    async () => {
      const result = await drive({
        scenario: "vercel",
        args: ["publish", "STRIPE_KEY"],
        answers: ["y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "  + Vercel  billing (production)  first write  needs approval",
      );
      expect(result.screen).toContain(
        "    Vercel uses the new value only in new deployments; redeploy to use it",
      );
      expect(result.effects).toEqual([
        "destination write vercel-project:billing/production STRIPE_KEY (23 chars)",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "check without KEYPIN_VERCEL_TOKEN says how to sign in to Vercel",
    async () => {
      const result = await drive({ scenario: "vercel-no-token", args: ["check"] });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain("1 Sign in to Vercel");
      expect(result.screen).toContain("KEYPIN_VERCEL_TOKEN, which isn't set");
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "publish to Netlify says new values need a new build and deploy, and triggers none",
    async () => {
      const result = await drive({
        scenario: "netlify",
        args: ["publish", "STRIPE_KEY"],
        answers: ["y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "  + Netlify  billing.netlify.app (production)  first write  needs approval",
      );
      expect(result.screen).toContain(
        "    Netlify uses the new value only from the next build and deploy; redeploy to use it",
      );
      expect(result.effects).toEqual([
        "destination write netlify-project:billing.netlify.app/production STRIPE_KEY (23 chars)",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "publish to Railway says the new value waits for the next deploy, and deploys nothing",
    async () => {
      const result = await drive({
        scenario: "railway",
        args: ["publish", "STRIPE_KEY"],
        answers: ["y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain("  + Railway  api (production)  first write  needs approval");
      expect(result.screen).toContain(
        "    Railway uses the new value only from the service's next deploy; deploy it to use it",
      );
      expect(result.effects).toEqual([
        "destination write railway-service:production/api STRIPE_KEY (23 chars)",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "check without KEYPIN_NETLIFY_TOKEN says how to sign in to Netlify",
    async () => {
      const result = await drive({ scenario: "netlify-no-token", args: ["check"] });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain("1 Sign in to Netlify");
      expect(result.screen).toContain("KEYPIN_NETLIFY_TOKEN, which isn't set");
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "publish to Convex says every subscription is invalidated",
    async () => {
      const result = await drive({
        scenario: "convex",
        args: ["publish", "STRIPE_KEY"],
        answers: ["y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain("  + Convex  happy-animal-123  first write  needs approval");
      expect(result.screen).toContain(
        "    Convex invalidates every subscription when a variable changes; cron definitions read it only on the next deploy",
      );
      expect(result.effects).toEqual([
        "destination write convex-deployment:happy-animal-123.convex.cloud STRIPE_KEY (23 chars)",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "check without KEYPIN_CONVEX_DEPLOY_KEY says how to sign in to Convex",
    async () => {
      const result = await drive({ scenario: "convex-no-key", args: ["check"] });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain("1 Sign in to Convex");
      expect(result.screen).toContain("KEYPIN_CONVEX_DEPLOY_KEY, which isn't set");
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "publish to Fly.io says Machines use the value only after fly secrets deploy",
    async () => {
      const result = await drive({
        scenario: "fly",
        args: ["publish", "STRIPE_KEY"],
        answers: ["y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain("  + Fly.io  billing-api  first write  needs approval");
      expect(result.screen).toContain(
        "    Fly.io stages the new value; Machines use it only after fly secrets deploy or the app's next deploy, which keypin doesn't run",
      );
      expect(result.effects).toEqual([
        "destination write fly-app:billing-api STRIPE_KEY (23 chars)",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "publish to GitLab says the next pipeline uses the value",
    async () => {
      const result = await drive({
        scenario: "gitlab",
        args: ["publish", "STRIPE_KEY"],
        answers: ["y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain("  + GitLab  acme/billing  first write  needs approval");
      expect(result.screen).toContain(
        "    GitLab uses the new value from the next pipeline; keypin doesn't start one",
      );
      expect(result.effects).toEqual([
        "destination write gitlab-project:acme/billing STRIPE_KEY (23 chars)",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "check without glab or KEYPIN_GITLAB_TOKEN says how to sign in to GitLab",
    async () => {
      const onlyBun = mkdtempSync(join(tmpdir(), "keypin-no-glab-"));
      symlinkSync(process.execPath, join(onlyBun, "bun"));
      const result = await drive({
        scenario: "gitlab-no-login",
        args: ["check"],
        env: { PATH: onlyBun },
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain("1 Sign in to GitLab");
      expect(result.screen).toContain("glab auth login");
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test.each([
    ["secret-manager", SECRET_MANAGER_PUBLISHER],
    ["secret-manager-gcloud", GCLOUD_ACCOUNT],
  ])(
    "publish to Secret Manager with %s signs in as %s and says Cloud Run needs a new revision",
    async (scenario, account) => {
      const result = await drive({ scenario, args: ["publish", "STRIPE_KEY"], answers: ["y"] });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(`acme-prod/stripe-key  as ${account}, account acme-prod`);
      expect(result.screen).toContain(
        "  + Google Cloud  acme-prod/stripe-key  first write  needs approval",
      );
      expect(result.screen).toContain(
        "    Cloud Run services keep reading the old version until they use the new one; make sure each one does before you revoke the old key",
      );
      expect(result.effects).toEqual(["google add version acme-prod/stripe-key"]);
      expect(result.raw).not.toContain(GCLOUD_TOKEN);
      expect(result.raw).not.toContain("PRIVATE KEY");
      clean(result);
    },
    SLOW,
  );

  test.each([
    ["secret-manager-gcloud-signed-out", "1 Sign in to Google Cloud", "    gcloud auth login"],
    [
      "secret-manager-no-gcloud",
      "1 Install gcloud and sign in to Google Cloud",
      "  Install the Google Cloud CLI, then run:",
    ],
  ])(
    "check with %s says how to sign in to Google Cloud",
    async (scenario, title, line) => {
      const result = await drive({ scenario, args: ["check"] });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(title);
      expect(result.screen).toContain(line);
      expect(result.screen).toContain(
        "  Or set KEYPIN_GOOGLE_CREDENTIALS to the path of a service account's JSON key file.",
      );
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "check with a Secret Manager publisher that can only read the secret names the role to grant",
    async () => {
      const result = await drive({ scenario: "secret-manager-read-only", args: ["check"] });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(
        `  ${SECRET_MANAGER_PUBLISHER} can't add versions to the secret stripe-key in project acme-prod.`,
      );
      expect(result.screen).toContain(
        "Secret Manager Secret Version Adder role (roles/secretmanager.secretVersionAdder) on the secret",
      );
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "check without KEYPIN_FLY_API_TOKEN says how to sign in to Fly.io",
    async () => {
      const result = await drive({ scenario: "fly-no-token", args: ["check"] });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain("1 Sign in to Fly.io");
      expect(result.screen).toContain("KEYPIN_FLY_API_TOKEN, which isn't set");
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "publish answered with anything but y writes nothing and exits 3",
    async () => {
      for (const answer of ["n", "", "yess"]) {
        const result = await drive({
          scenario: "ready",
          args: ["publish", "STRIPE_KEY"],
          answers: [answer],
        });
        expect(result.exit).toBe(3);
        expect(result.screen).toContain("Not confirmed. Nothing was written.");
        expect(result.effects).toEqual([]);
        clean(result);
      }
    },
    SLOW,
  );

  test(
    "each spinner ends as one finished line with a mark and a time",
    async () => {
      const result = await drive({ scenario: "ready", args: ["check"] });
      expect(result.exit).toBe(0);
      const steps = result.screen.split("\n").filter((line) => FINISHED.test(line));
      expect(steps).toEqual([
        expect.stringMatching(
          /^✓ Looked up 2 items in 1Password account my\.1password\.com, not the values {2}\d+\.\ds$/,
        ),
        expect.stringMatching(/^✓ Checked 1 account {2}\d+\.\ds$/),
        "✓ 1 key, 1 destination. Everything checks out.",
      ]);
      expect(result.screen).not.toMatch(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/);
      clean(result);
    },
    SLOW,
  );

  test(
    "a copied workflow's optional keys in ignore leave check green, with one note",
    async () => {
      const result = await drive({ scenario: "ignored-keys", args: ["check"] });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain("✓ 1 key, 1 destination. Everything checks out.");
      expect(result.screen).toContain("Note: secretspec.toml ignores 2 keys");
      expect(result.screen).not.toContain("OPENAI_API_KEY");
      expect(result.screen).not.toContain("ANTHROPIC_API_KEY");
      clean(result);
    },
    SLOW,
  );

  test(
    "in a monorepo, check reads only the files in scan_files and says what it left out",
    async () => {
      const result = await drive({ scenario: "monorepo", args: ["check", "apps/billing"] });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(
        "read 0 env files, 0 wrangler configs, 1 workflow (1 not in scan_files)",
      );
      expect(result.screen).toContain(
        'scan_files "apps/billing/wrangler.toml" matches no wrangler config or workflow; fix or remove it.',
      );
      expect(result.screen).toContain("Note: secretspec.toml ignores 1 key\n");
      expect(result.screen).not.toContain("remove it from ignore");
      clean(result);
    },
    SLOW,
  );

  test(
    "while 1Password is slow, the approval hint shows and no frame wraps at 60 columns",
    async () => {
      const result = await drive({
        scenario: "slow-1password",
        args: ["check"],
        cols: 60,
      });
      expect(result.exit).toBe(0);
      expect(result.frames.some((frame) => frame.includes("1Password may be asking"))).toBe(true);
      clean(result);
    },
    SLOW,
  );

  test(
    "with a service account, check shows no approval hint, notes my.1password.com, and leaks no token",
    async () => {
      const result = await drive({
        scenario: "service-account",
        args: ["check"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toMatch(
        /^✓ Looked up 2 items in 1Password account my\.1password\.com, not the values/m,
      );
      expect(result.frames.some((frame) => frame.includes("Looking up"))).toBe(true);
      expect(result.raw).not.toContain("approve keypin");
      expect(result.screen).toContain(
        "Note: individual 1Password accounts share the sign-in address my.1password.com",
      );
      clean(result);
    },
    SLOW,
  );

  test(
    "with a service account, rotate creates the key, saves it to 1Password, publishes and revokes",
    async () => {
      const result = await drive({
        scenario: "resend-service-account",
        args: ["rotate", "RESEND_API_KEY"],
        answers: ["y", "y"],
      });
      expect(result.exit).toBe(0);
      expect(result.effects).toEqual([
        "resend create re-new-1",
        "1password update my.1password.com/Deploy/mailer resend key (20 chars)",
        "destination write github-actions:acme/mailer RESEND_API_KEY (20 chars)",
        "destination write cloudflare-worker:mailer RESEND_API_KEY (20 chars)",
        "resend revoke re-old",
      ]);
      expect(result.raw).not.toContain("approve keypin");
      clean(result);
    },
    SLOW,
  );

  test(
    "an account 1Password doesn't have: failed steps say so, and check says to fix the map",
    async () => {
      const result = await drive({ scenario: "unknown-account", args: ["check"] });
      expect(result.exit).toBe(1);
      expect(result.screen).toMatch(
        /^✗ Couldn't look up 2 of 2 items in 1Password account no-such-account\.invalid/m,
      );
      expect(result.screen).toMatch(/^✗ 1 of 1 account failed the check/m);
      expect(result.screen).toContain("1 Sign in to GitHub\n");
      expect(result.screen).toContain(
        "2 Sign in to 1Password\n  Set the account in your onepassword:// provider in secretspec.toml",
      );
      expect(result.screen).not.toContain("Fix the login");
      expect(result.screen).not.toContain("Error {");
      clean(result);
    },
    SLOW,
  );

  test(
    "check without the 1Password desktop app says to install it, with no SDK trace",
    async () => {
      const result = await drive({ scenario: "no-1password-app", args: ["check"] });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(
        "1 Sign in to 1Password\n  Install the 1Password desktop app.\n",
      );
      expect(result.screen.match(/sign-in failed/g)).toHaveLength(1);
      expect(result.screen).not.toContain("critical error");
      expect(result.screen).not.toContain("find1PasswordLibPath");
      clean(result);
    },
    SLOW,
  );

  test(
    "on CI with only OP_SERVICE_ACCOUNT_TOKEN set, publish says to set KEYPIN_1PASSWORD",
    async () => {
      const result = await drive({
        scenario: "no-1password-app",
        args: ["publish", "STRIPE_KEY", "--plan"],
        env: { OP_SERVICE_ACCOUNT_TOKEN: FAKE_TOKEN },
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(
        "the 1Password desktop app isn't installed; OP_SERVICE_ACCOUNT_TOKEN is set, so set KEYPIN_1PASSWORD=service-account to use the service account",
      );
      expect(result.screen).not.toContain(FAKE_TOKEN);
      clean(result);
    },
    SLOW,
  );

  test(
    "status names a sign-in failure once and places by name",
    async () => {
      const failed = await drive({ scenario: "unknown-account", args: ["status"] });
      expect(failed.exit).toBe(1);
      expect(failed.screen.match(/sign-in failed/g)).toHaveLength(1);
      const ready = await drive({ scenario: "ready", args: ["status"] });
      expect(ready.screen).toContain(
        "keypin has no record of publishing it to GitHub acme/billing;",
      );
      expect(ready.screen).toContain("· GitHub no receipt");
      expect(ready.screen).not.toContain("not published");
      expect(ready.screen).not.toContain("github-actions:");
      clean(failed);
      clean(ready);
    },
    SLOW,
  );

  test(
    "status asks for no rotated date on a key that never rotates",
    async () => {
      const result = await drive({ scenario: "never-undated", args: ["status"] });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain("STRIPE_KEY  prod  never rotates");
      expect(result.screen).not.toContain("no rotated date");
      clean(result);
    },
    SLOW,
  );

  test(
    "status says a deleted folder no longer exists and names the unregister to run",
    async () => {
      const result = await drive({ scenario: "deleted-folder", args: ["status"] });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(
        "  <sandbox>/1a2b3c4d no longer exists; run keypin unregister <sandbox>/1a2b3c4d\n",
      );
      expect(result.screen).not.toContain("no readable secretspec.toml");
      clean(result);
    },
    SLOW,
  );

  test(
    "status names the approval when a scheduled run's old key waits, and that command revokes it",
    async () => {
      const status = await drive({ scenario: "resend-scheduled-waiting", args: ["status"] });
      const approve = "keypin rotate RESEND_API_KEY --approve-revoke in <sandbox>/billing.";
      expect(status.screen).toContain(`waits for approval. Once nothing uses it, run ${approve}`);
      expect(status.screen).not.toContain("Run keypin rotate");
      expect(status.screen).toContain("✓ GitHub  ✓ Cloudflare");
      expect(status.screen).not.toContain("no record of publishing");
      const revoke = await drive({
        scenario: "resend-scheduled-waiting",
        args: ["rotate", "RESEND_API_KEY", "--approve-revoke"],
        answers: ["y"],
      });
      expect(revoke.exit).toBe(0);
      expect(revoke.effects).toEqual(["resend revoke re-older"]);
      clean(status);
      clean(revoke);
    },
    SLOW,
  );

  test(
    "check in an empty repository says to run secretspec init, and lists nothing",
    async () => {
      const result = await drive({ scenario: "fresh", args: ["check"] });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain("  secretspec init");
      expect(result.screen).not.toContain("1Password");
      expect(result.files[".config/keypin/registry.json"]).toBeUndefined();
      clean(result);
    },
    SLOW,
  );

  test(
    "check in a project keypin hasn't seen lists it in keypin status",
    async () => {
      const result = await drive({ scenario: "unregistered", args: ["check"] });
      expect(result.screen).toContain("✓ keypin status now lists <sandbox>/billing");
      expect(result.files[".config/keypin/registry.json"]).toContain("<sandbox>/billing");
      clean(result);
    },
    SLOW,
  );

  test(
    "a typo gets a suggestion and exit 2",
    async () => {
      const result = await drive({ scenario: "ready", args: ["chek"] });
      expect(result.exit).toBe(2);
      expect(result.screen).toContain('unknown command "chek". Did you mean check?');
    },
    SLOW,
  );

  test(
    "with Infisical, check, status and publish read from the provider's project and leak nothing",
    async () => {
      const where = "Infisical at https://app.infisical.com";
      const check = await drive({ scenario: "infisical", args: ["check"] });
      expect(check.exit).toBe(0);
      expect(check.screen).toContain(`Looked up 2 items in ${where}, not the values`);
      const status = await drive({ scenario: "infisical", args: ["status"] });
      expect(status.screen).toContain(`✓ Read 2 rotated dates from ${where}, not the values`);
      expect(status.screen).toContain("STRIPE_KEY  prod  due in 5 days");
      const publish = await drive({
        scenario: "infisical",
        args: ["publish", "STRIPE_KEY"],
        answers: ["y"],
      });
      expect(publish.exit).toBe(0);
      expect(publish.screen).toContain(
        `from infisical://${INFISICAL_PROJECT}/prod/STRIPE_KEY in ${where}`,
      );
      expect(publish.effects).toEqual([
        "destination write github-actions:acme/billing STRIPE_KEY (23 chars)",
      ]);
      for (const result of [check, status, publish]) {
        expect(result.screen).not.toContain("1Password");
        clean(result);
      }
    },
    SLOW,
  );

  test(
    "with Bitwarden, check, status and publish read from each profile's project and leak nothing",
    async () => {
      const where = "Bitwarden at https://vault.bitwarden.com";
      const check = await drive({ scenario: "bitwarden", args: ["check"] });
      expect(check.exit).toBe(0);
      expect(check.screen).toContain(`Looked up 2 items in ${where}, not the values`);
      const status = await drive({ scenario: "bitwarden", args: ["status"] });
      expect(status.screen).toContain(`✓ Read 2 rotated dates from ${where}, not the values`);
      expect(status.screen).toContain("STRIPE_KEY  prod  due in 5 days");
      const publish = await drive({
        scenario: "bitwarden",
        args: ["publish", "STRIPE_KEY"],
        answers: ["y"],
      });
      expect(publish.exit).toBe(0);
      expect(publish.screen).toContain(`from bitwarden://${BITWARDEN_PROD}/STRIPE_KEY in ${where}`);
      expect(publish.effects).toEqual([
        "destination write github-actions:acme/billing STRIPE_KEY (23 chars)",
      ]);
      for (const result of [check, status, publish]) {
        expect(result.screen).not.toContain("1Password");
        clean(result);
      }
    },
    SLOW,
  );

  test(
    "with Doppler, check and publish read from the provider's config, and the token never leaks",
    async () => {
      const check = await drive({ scenario: "doppler", args: ["check"] });
      expect(check.exit).toBe(0);
      expect(check.screen).toContain("Looked up 2 items in Doppler, not the values");
      const publish = await drive({
        scenario: "doppler",
        args: ["publish", "STRIPE_KEY"],
        answers: ["y"],
      });
      expect(publish.exit).toBe(0);
      expect(publish.screen).toContain("from doppler://billing/prd/STRIPE_KEY in Doppler");
      expect(publish.effects).toEqual([
        "destination write github-actions:acme/billing STRIPE_KEY (23 chars)",
      ]);
      for (const result of [check, publish]) {
        expect(result.screen).not.toContain("1Password");
        clean(result);
      }
    },
    SLOW,
  );

  test(
    "with AWS Secrets Manager, check, status and publish read from the region and leak nothing",
    async () => {
      const where = "AWS in eu-west-1";
      const check = await drive({ scenario: "awssm", args: ["check"] });
      expect(check.exit).toBe(0);
      expect(check.screen).toContain(`Looked up 2 items in ${where}, not the values`);
      const status = await drive({ scenario: "awssm", args: ["status"] });
      expect(status.screen).toContain("(rotated 2026-08-01, every 90d)");
      expect(status.screen).toContain("Tag the AWS secret with keypin-rotated:<JSON key>");
      const publish = await drive({
        scenario: "awssm",
        args: ["publish", "STRIPE_KEY"],
        answers: ["y"],
      });
      expect(publish.exit).toBe(0);
      expect(publish.screen).toContain(
        `from awssm://eu-west-1/secretspec/billing/prod/STRIPE_KEY in ${where}`,
      );
      expect(publish.effects).toEqual([
        "destination write github-actions:acme/billing STRIPE_KEY (23 chars)",
      ]);
      for (const result of [check, status, publish]) {
        expect(result.screen).not.toContain("1Password");
        clean(result);
      }
    },
    SLOW,
  );

  test(
    "with an Infisical access token, check names it and never shows it",
    async () => {
      const check = await drive({ scenario: "infisical-token", args: ["check"] });
      expect(check.exit).toBe(0);
      expect(check.screen).toContain(
        "Note: keypin signs in to Infisical with the access token in INFISICAL_TOKEN",
      );
      clean(check);
    },
    SLOW,
  );

  test(
    "with Infisical, check needs no 1Password token, though KEYPIN_1PASSWORD=service-account",
    async () => {
      const env = { KEYPIN_1PASSWORD: "service-account" };
      const check = await drive({ scenario: "infisical", args: ["check"], env });
      expect(check.exit).toBe(0);
      expect(check.screen).toContain("Everything checks out.");
      expect(check.screen).not.toContain("OP_SERVICE_ACCOUNT_TOKEN");
      clean(check);
    },
    SLOW,
  );

  test(
    "without a terminal, or with NO_COLOR, there are no escape codes and steps read ok or FAILED",
    async () => {
      const plain = await drive({ scenario: "unknown-account", args: ["check"], plain: true });
      const noColor = await drive({
        scenario: "unknown-account",
        args: ["check"],
        env: { NO_COLOR: "1" },
      });
      for (const result of [plain, noColor]) {
        expect(result.raw).not.toContain("\x1b[");
        expect(result.screen).toMatch(/^FAILED Couldn't look up/m);
      }
    },
    SLOW,
  );
});

describe("keypin rotate in a real terminal", () => {
  test(
    "a key whose ID is another key: saves the secret then the ID, writes both to each destination, and warns about the gap",
    async () => {
      const result = await drive({
        scenario: "paired",
        args: ["rotate", "API_SECRET"],
        answers: ["y", "y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "  ~ 1Password             save its ID to op://Private/api key id/credential, rotated today",
      );
      expect(result.screen).toContain(
        "GitHub acme/api, the Worker api get API_SECRET and API_KEY_ID one write after the other; a run that starts between them reads a mismatched pair. Pause new runs there until the rotation finishes.",
      );
      expect(result.effects).toEqual([
        "paired create AKID-1",
        "1password update my.1password.com/Private/api secret (19 chars)",
        "1password update my.1password.com/Private/api key id (6 chars)",
        "destination write github-actions:acme/api API_SECRET (19 chars)",
        "destination write github-actions:acme/api API_KEY_ID (6 chars)",
        "destination write cloudflare-worker:api API_SECRET (19 chars)",
        "destination write cloudflare-worker:api API_KEY_ID (6 chars)",
        "paired revoke AKID-0",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "AWS: replaces an IAM user's access key and its ID together, then deactivates and deletes the old key after a second y",
    async () => {
      const result = await drive({
        scenario: "aws",
        args: ["rotate", "AWS_SECRET_ACCESS_KEY"],
        answers: ["y", "y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "✓ AWS IAM  the vault holds access key AKIAAPPVERIFY0000001 of IAM user billing-app in account 123456789012",
      );
      expect(result.screen).toContain(
        "  - AWS IAM               revoke the old key AKIAAPPVERIFY0000001, after a second y\n    keypin deactivates it, then deletes it",
      );
      expect(result.effects).toEqual([
        "aws create billing-app/AKIANEWVERIFY0000001",
        "1password update my.1password.com/Private/app aws secret (24 chars)",
        "1password update my.1password.com/Private/app aws key id (20 chars)",
        "destination write github-actions:acme/billing AWS_SECRET_ACCESS_KEY (24 chars)",
        "destination write github-actions:acme/billing AWS_ACCESS_KEY_ID (20 chars)",
        "aws delete billing-app/AKIAAPPVERIFY0000001",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "AWS: a user with no free key slot stops before anything is created",
    async () => {
      const result = await drive({
        scenario: "aws-full",
        args: ["rotate", "AWS_SECRET_ACCESS_KEY"],
        answers: ["y"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(
        "aws iam delete-access-key --user-name billing-app --access-key-id AKIAOTHERVERIFY00001",
      );
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "AWS: a lost create reply isn't retried, and says how to find the extra key",
    async () => {
      const result = await drive({
        scenario: "aws-lost",
        args: ["rotate", "AWS_SECRET_ACCESS_KEY"],
        answers: ["y"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain("Run aws iam list-access-keys --user-name billing-app");
      expect(result.effects).toEqual(["aws create billing-app/AKIANEWVERIFY0000001"]);
      clean(result);
    },
    SLOW,
  );

  test(
    "Twilio: replaces an API key and its SID together with the old key's permissions, then deletes the old key after a second y",
    async () => {
      const result = await drive({
        scenario: "twilio",
        args: ["rotate", "TWILIO_API_SECRET"],
        answers: ["y", "y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "  + Twilio                create a new key\n    a Restricted key with the old key's 2 permissions",
      );
      expect(result.effects).toEqual([
        "twilio create SKfeed0000000000000000000000000001 restricted with /twilio/messaging/messages/create,/twilio/phone-numbers/available-numbers/list",
        "1password update my.1password.com/Private/app twilio secret (27 chars)",
        "1password update my.1password.com/Private/app twilio key sid (34 chars)",
        "destination write github-actions:acme/billing TWILIO_API_SECRET (27 chars)",
        "destination write github-actions:acme/billing TWILIO_API_KEY (34 chars)",
        "twilio delete SKa1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "Twilio: a lost create reply isn't retried, and names the key to delete",
    async () => {
      const result = await drive({
        scenario: "twilio-lost",
        args: ["rotate", "TWILIO_API_SECRET"],
        answers: ["y"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain("Twilio may have made the key before the reply was lost.");
      expect(result.effects).toEqual([
        "twilio create SKfeed0000000000000000000000000001 restricted with /twilio/messaging/messages/create,/twilio/phone-numbers/available-numbers/list",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "Twilio: a Main key in the vault stops before anything is created",
    async () => {
      const result = await drive({
        scenario: "twilio-main",
        args: ["rotate", "TWILIO_API_SECRET"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain("Twilio's API makes only Standard and Restricted keys");
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "MongoDB Atlas: creates a second user with the same roles, publishes its URL, then deletes the old user after a second y",
    async () => {
      const result = await drive({
        scenario: "atlas",
        args: ["rotate", "MONGODB_URI"],
        answers: ["y", "y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "  + MongoDB Atlas         create a new key\n    creates database user billing-b with billing's roles and scopes",
      );
      expect(result.screen).toMatch(/^✓ MongoDB Atlas {2}revoked billing {2}\d+\.\ds$/m);
      expect(result.effects).toEqual([
        "atlas create billing-b with readWrite@billing on Cluster0",
        "1password update my.1password.com/Private/app mongodb uri (136 chars)",
        "destination write github-actions:acme/billing MONGODB_URI (136 chars)",
        "atlas delete billing",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "MongoDB Atlas: a lost create reply isn't retried, and names the user to delete",
    async () => {
      const result = await drive({
        scenario: "atlas-lost",
        args: ["rotate", "MONGODB_URI"],
        answers: ["y"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(
        "MongoDB Atlas may have created database user billing-b before the reply was lost.",
      );
      expect(result.effects).toEqual(["atlas create billing-b with readWrite@billing on Cluster0"]);
      clean(result);
    },
    SLOW,
  );

  test(
    "MongoDB Atlas: an X.509 user stops before anything is created",
    async () => {
      const result = await drive({ scenario: "atlas-x509", args: ["rotate", "MONGODB_URI"] });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(
        "    user billing signs in with MANAGED (x509Type), which has no password keypin can rotate",
      );
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "SendGrid: makes a key with the old key's scopes, publishes it, then deletes the old key after a second y",
    async () => {
      const result = await drive({
        scenario: "sendgrid",
        args: ["rotate", "SENDGRID_API_KEY"],
        answers: ["y", "y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "  + SendGrid              create a new key\n    with the old key's 2 scopes",
      );
      expect(result.screen).toMatch(/^✓ SendGrid {2}revoked "mailer" {2}\d+\.\ds$/m);
      expect(result.effects).toEqual([
        "sendgrid create NewKey1Id with mail.send,templates.read",
        "1password update my.1password.com/Private/mailer sendgrid key (32 chars)",
        "destination write github-actions:acme/billing SENDGRID_API_KEY (32 chars)",
        "sendgrid revoke OldVerifyId",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "SendGrid: a lost create reply isn't retried, and names the key to delete",
    async () => {
      const result = await drive({
        scenario: "sendgrid-lost",
        args: ["rotate", "SENDGRID_API_KEY"],
        answers: ["y"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain("SendGrid may have made the key before the reply was lost.");
      expect(result.effects).toEqual(["sendgrid create NewKey1Id with mail.send,templates.read"]);
      clean(result);
    },
    SLOW,
  );

  test(
    "SendGrid: a scope the admin key can't grant stops before anything is created",
    async () => {
      const result = await drive({
        scenario: "sendgrid-billing",
        args: ["rotate", "SENDGRID_API_KEY"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(
        `key "mailer" has 1 scope the admin key doesn't have, so it can't give them to a new key: billing.read`,
      );
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "rotating the ID key points to the key that rotates it",
    async () => {
      const result = await drive({ scenario: "paired", args: ["rotate", "API_KEY_ID"] });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(
        "keypin rotate: API_KEY_ID in profile prod holds the ID of API_SECRET, and keypin rotates the two together. Run keypin rotate API_SECRET.",
      );
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "creates at Resend, saves, publishes, then revokes the old key after a second y",
    async () => {
      const result = await drive({
        scenario: "resend",
        args: ["rotate", "RESEND_API_KEY"],
        answers: ["y", "y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "  - Resend                   revoke the old key re-old, after a second y",
      );
      expect(result.screen).toContain("Rotate RESEND_API_KEY? [y/N] y");
      expect(result.screen).toContain("Revoke the old key at Resend? [y/N] y");
      expect(result.screen).toMatch(/^✓ Resend {2}revoked re-old {2}\d+\.\ds$/m);
      expect(result.effects).toEqual([
        "resend create re-new-1",
        "1password update my.1password.com/Private/mailer resend key (20 chars)",
        "destination write github-actions:acme/mailer RESEND_API_KEY (20 chars)",
        "destination write cloudflare-worker:mailer RESEND_API_KEY (20 chars)",
        "resend revoke re-old",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "random: makes a new value, says everyone signs in again, and has nothing to revoke",
    async () => {
      const result = await drive({
        scenario: "random",
        args: ["rotate", "AUTH_SECRET"],
        answers: ["y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "    replaces the old value: anything signed with it stops working, so everyone signs in again. Don't use it for Better Auth, which also reads AUTH_SECRET: its stored two-factor secrets would become unreadable",
      );
      expect(result.screen).toContain(
        "  = random            nothing to revoke: the new value replaces the old one",
      );
      expect(result.screen).toContain("Rotate AUTH_SECRET? [y/N] y");
      expect(result.screen).not.toContain("Revoke");
      expect(result.screen).toContain(
        "Nothing to revoke: the old value stops working once your apps use the new one.",
      );
      expect(result.effects).toEqual([
        "1password update my.1password.com/Private/app auth secret (44 chars)",
        "destination write github-actions:acme/app AUTH_SECRET (44 chars)",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "Neon: resets the idle role, publishes its URL, then resets the old role after a second y",
    async () => {
      const result = await drive({
        scenario: "neon",
        args: ["rotate", "DATABASE_URL"],
        answers: ["y", "y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "    resets the password of role app_b, which the vault's URL doesn't use; every open connection drops",
      );
      expect(result.screen).toContain(
        "  - Neon                      revoke the old key app_a@2026-11-15T12:00:00Z, after a second y\n    resets the password of role app_a: every connection string that uses app_a stops working, and every open connection drops",
      );
      expect(result.screen).toMatch(/^✓ Neon {2}revoked app_a@2026-11-15T12:00:00Z {2}\d+\.\ds$/m);
      expect(result.effects).toEqual([
        "neon reset app_b",
        "1password update my.1password.com/Private/app database url (135 chars)",
        "destination write github-actions:acme/billing DATABASE_URL (135 chars)",
        "destination write cloudflare-worker:billing DATABASE_URL (135 chars)",
        "neon reset app_a",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "Supabase: creates a secret key, saves and publishes it, then deletes the old one after a second y",
    async () => {
      const result = await drive({
        scenario: "supabase",
        args: ["rotate", "SUPABASE_SECRET_KEY"],
        answers: ["y", "y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "  - Supabase              revoke the old key key-backend, after a second y\n    Supabase can't undo deleting a secret key",
      );
      expect(result.screen).toContain("Revoke the old key at Supabase? [y/N] y");
      expect(result.effects).toEqual([
        "supabase create key-new-1",
        "1password update my.1password.com/Private/app supabase key (18 chars)",
        "destination write github-actions:acme/billing SUPABASE_SECRET_KEY (18 chars)",
        "supabase revoke key-backend",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "Supabase: a create reply with only the key's prefix saves, publishes and deletes nothing",
    async () => {
      const result = await drive({
        scenario: "supabase-prefix-only",
        args: ["rotate", "SUPABASE_SECRET_KEY"],
        answers: ["y", "y"],
      });
      expect(result.exit).not.toBe(0);
      expect(result.screen).toContain("didn't return its value");
      expect(result.effects).toEqual(["supabase create key-new-1"]);
      clean(result);
    },
    SLOW,
  );

  test(
    "Cloudflare: copies the vault token's policies, IP filter and lifetime, publishes it, then deletes the old token after a second y",
    async () => {
      const result = await drive({
        scenario: "cloudflare",
        args: ["rotate", "CLOUDFLARE_API_TOKEN"],
        answers: ["y", "y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "  + Cloudflare            create a new key\n    with the old token's 1 policy (Workers Scripts Write) and IP filter; expiring 30 days after it starts",
      );
      expect(result.screen).toMatch(/^✓ Cloudflare {2}revoked "deploy" {2}\d+\.\ds$/m);
      expect(result.effects).toHaveLength(4);
      expect(result.effects[0]).toMatch(
        /^cloudflare create token 0001e+ with \[\{"effect":"allow",.*"permission_groups":\[\{"id":"e086da7e2179491d91ee5f35b3ca210a"\}\]\}\], condition \{"request\.ip":\{"in":\["192\.0\.2\.0\/24"\]\}\}, expires_on \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/,
      );
      expect(result.effects.slice(1)).toEqual([
        "1password update my.1password.com/Private/deploy cloudflare token (20 chars)",
        "destination write github-actions:acme/billing CLOUDFLARE_API_TOKEN (20 chars)",
        `cloudflare delete token ${"a".repeat(32)}`,
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "Cloudflare R2: proves the vault's pair at R2, saves and publishes the new token's ID and hash, then deletes the old token after a second y",
    async () => {
      const result = await drive({
        scenario: "cloudflare-r2",
        args: ["rotate", "R2_SECRET_ACCESS_KEY"],
        answers: ["y", "y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        'the vault holds R2 credentials of account API token "images", with 1 policy',
      );
      expect(result.screen).toMatch(/^✓ Cloudflare {2}revoked "images" {2}\d+\.\ds$/m);
      expect(result.effects.slice(1)).toEqual([
        "1password update my.1password.com/Private/r2 secret access key (64 chars)",
        "1password update my.1password.com/Private/r2 access key id (32 chars)",
        "destination write github-actions:acme/billing R2_SECRET_ACCESS_KEY (64 chars)",
        "destination write github-actions:acme/billing R2_ACCESS_KEY_ID (32 chars)",
        `cloudflare delete token ${"b".repeat(32)}`,
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "Google Cloud: copies the vault key's API targets and websites, publishes it, then deletes the old key after a second y",
    async () => {
      const result = await drive({
        scenario: "google",
        args: ["rotate", "GOOGLE_MAPS_API_KEY"],
        answers: ["y", "y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        `  + Google Cloud          create a new key\n    with the old key's API target maps-backend.googleapis.com and 2 websites`,
      );
      expect(result.screen).toMatch(
        /^✓ Google Cloud {2}revoked "Maps web" \(maps-web\) {2}\d+\.\ds$/m,
      );
      expect(result.effects).toHaveLength(4);
      expect(result.effects[0]).toMatch(
        /^google create projects\/481537286014\/locations\/global\/keys\/billing-google-maps-api-key-prod-[0-9a-f]{6} "billing-google-maps-api-key-prod-[0-9a-f]{6}" with \{"apiTargets":\[\{"service":"maps-backend\.googleapis\.com"\}\],"browserKeyRestrictions":\{"allowedReferrers":\["https:\/\/acme\.example\/\*","\*\.acme\.example\/\*"\]\}\}$/,
      );
      expect(result.effects.slice(1)).toEqual([
        "1password update my.1password.com/Private/maps api key (26 chars)",
        "destination write github-actions:acme/billing GOOGLE_MAPS_API_KEY (26 chars)",
        "google delete projects/481537286014/locations/global/keys/maps-web",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "Google Cloud IAM: makes a service account key file, publishes it, then disables and deletes the old key after a second y",
    async () => {
      const result = await drive({
        scenario: "google-iam",
        args: ["rotate", "GOOGLE_APPLICATION_CREDENTIALS"],
        answers: ["y", "y"],
      });
      const app = "billing@acme-prod.iam.gserviceaccount.com";
      const old = `${"a".repeat(37)}f00`;
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        `  + Google Cloud IAM      create a new key\n    for ${app}, which has 2 of 10 keys: ${"a".repeat(37)}bee (disabled), created 2026-03-02 and this one`,
      );
      expect(result.screen).toContain(
        "    keypin disables it, then deletes it; a deleted key can't come back",
      );
      expect(result.screen).toMatch(
        new RegExp(`^✓ Google Cloud IAM {2}revoked ${old} {2}\\d+\\.\\ds$`, "m"),
      );
      expect(result.effects).toEqual([
        `google-iam create ${app}/${"a".repeat(39)}1`,
        expect.stringMatching(
          /^1password update my\.1password\.com\/Private\/app service account \(\d+ chars\)$/,
        ),
        expect.stringMatching(
          /^destination write github-actions:acme\/billing GOOGLE_APPLICATION_CREDENTIALS \(\d+ chars\)$/,
        ),
        `google-iam delete ${app}/${old}`,
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "Google Cloud IAM: the organization policy that blocks keys is named, with what to do, and nothing is created",
    async () => {
      const result = await drive({
        scenario: "google-iam-policy",
        args: ["rotate", "GOOGLE_APPLICATION_CREDENTIALS"],
        answers: ["y"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(
        "    the organization policy iam.disableServiceAccountKeyCreation stops new service account keys in project acme-prod",
      );
      expect(result.screen).toContain("Stopped. Nothing was created.");
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "Google Cloud IAM: a lost create lists the keys to keep, so the rerun doesn't leave a second key",
    async () => {
      const result = await drive({
        scenario: "google-iam-lost",
        args: ["rotate", "GOOGLE_APPLICATION_CREDENTIALS"],
        answers: ["y"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(
        `keep ${"a".repeat(37)}bee, ${"a".repeat(37)}f00, and delete any other key`,
      );
      expect(result.effects).toHaveLength(1);
      clean(result);
    },
    SLOW,
  );

  test(
    "Google Cloud: a gcloud user login in the admin item stops before anything is created",
    async () => {
      const result = await drive({
        scenario: "google-user-login",
        args: ["rotate", "GOOGLE_MAPS_API_KEY"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(
        "    keypin signs in to Google only with a service account key, so it runs without gcloud",
      );
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "Cloudflare: a Global API Key in the vault stops before anything is created",
    async () => {
      const result = await drive({
        scenario: "cloudflare-global-key",
        args: ["rotate", "CLOUDFLARE_API_TOKEN"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain("    keypin rotates API tokens, not the Global API Key");
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "OpenAI: makes a key for the vault key's service account, publishes it, then deletes the old key after a second y",
    async () => {
      const result = await drive({
        scenario: "openai",
        args: ["rotate", "OPENAI_API_KEY"],
        answers: ["y", "y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "  + OpenAI                create a new key\n    for service account billing-bot, with all permissions",
      );
      expect(result.screen).toContain(
        "  - OpenAI                revoke the old key key_old of service account billing-bot, after a second y",
      );
      expect(result.screen).toMatch(
        /^✓ OpenAI {2}revoked key_old of service account billing-bot {2}\d+\.\ds$/m,
      );
      expect(result.effects).toEqual([
        "openai create key_new1 for svc_verify",
        "1password update my.1password.com/Private/billing openai key (28 chars)",
        "destination write github-actions:acme/billing OPENAI_API_KEY (28 chars)",
        "openai revoke key_old",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "OpenAI: a user-owned vault key stops before anything is created",
    async () => {
      const result = await drive({
        scenario: "openai-user-key",
        args: ["rotate", "OPENAI_API_KEY"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(
        "    key key_old belongs to a user, and OpenAI's Admin API makes keys only for service accounts",
      );
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "OpenAI: a create whose reply is lost names the key and project to look in",
    async () => {
      const result = await drive({
        scenario: "openai-reply-lost",
        args: ["rotate", "OPENAI_API_KEY"],
        answers: ["y"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toMatch(
        /^Stopped: keypin didn't get the new key back\. OpenAI may have made the key before the reply was lost\. Only this run uses the name "billing-openai-api-key-prod-[0-9a-f]{6}": delete a key with that name in project billing at https:\/\/platform\.openai\.com\/settings\/organization\/api-keys before you run this again, or the rerun leaves it live\.$/m,
      );
      expect(result.effects).toEqual(["openai create key_new1 for svc_verify"]);
      clean(result);
    },
    SLOW,
  );

  test(
    "OpenRouter: makes a key with the old key's limit, publishes it, then deletes the old key after a second y",
    async () => {
      const result = await drive({
        scenario: "openrouter",
        args: ["rotate", "OPENROUTER_API_KEY"],
        answers: ["y", "y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "  + OpenRouter            create a new key\n    with the old key's $25 limit, reset monthly; no expiry, in the same workspace",
      );
      expect(result.screen).toMatch(/^✓ OpenRouter {2}revoked "chat" {2}\d+\.\ds$/m);
      expect(result.effects).toEqual([
        "openrouter create hash_new1 with limit $25 monthly, workspace ws_default",
        "1password update my.1password.com/Private/chat openrouter key (26 chars)",
        "destination write github-actions:acme/billing OPENROUTER_API_KEY (26 chars)",
        "openrouter revoke hash_old",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "OpenRouter: a disabled vault key stops before anything is created",
    async () => {
      const result = await drive({
        scenario: "openrouter-disabled",
        args: ["rotate", "OPENROUTER_API_KEY"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(
        `    key "chat" is disabled at OpenRouter, and keypin won't make an active copy of it`,
      );
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "xAI: makes a key with the old key's ACLs and rate limits, waits for every cluster, publishes it, then deletes the old key after a second y",
    async () => {
      const result = await drive({
        scenario: "xai",
        args: ["rotate", "XAI_API_KEY"],
        answers: ["y", "y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "  + xAI                   create a new key\n    with ACLs api-key:model:grok-4.7, api-key:endpoint:chat; 100 requests a minute; no expiry",
      );
      expect(result.screen).toMatch(/^✓ xAI {2}revoked "chat" {2}\d+\.\ds$/m);
      expect(result.effects).toEqual([
        "xai create key_new1 in team_1 with acls api-key:model:grok-4.7 api-key:endpoint:chat, qpm 100",
        "1password update my.1password.com/Private/chat xai key (21 chars)",
        "destination write github-actions:acme/billing XAI_API_KEY (21 chars)",
        "xai revoke key_old",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "xAI: an API key in the admin item stops before anything is created",
    async () => {
      const result = await drive({
        scenario: "xai-api-key-as-admin",
        args: ["rotate", "XAI_API_KEY"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(
        "    the admin item holds an xAI API key, not a management key, and API keys can't create or delete keys",
      );
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "xAI: a lost create reply isn't retried, and names the key to delete",
    async () => {
      const result = await drive({
        scenario: "xai-reply-lost",
        args: ["rotate", "XAI_API_KEY"],
        answers: ["y"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain("delete a key with that name in team team_1");
      expect(result.effects).toEqual([
        "xai create key_new1 in team_1 with acls api-key:model:grok-4.7 api-key:endpoint:chat, qpm 100",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "ElevenLabs: makes a key for the same service account, publishes it, then deletes the old key after a second y",
    async () => {
      const result = await drive({
        scenario: "elevenlabs",
        args: ["rotate", "ELEVENLABS_API_KEY"],
        answers: ["y", "y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        `  + ElevenLabs            create a new key\n    for service account "backend", with the old key's 3 permissions, the old key's limit of 100,000 credits a month, starting unspent; no expiry`,
      );
      expect(result.screen).toMatch(/^✓ ElevenLabs {2}revoked "voice" {2}\d+\.\ds$/m);
      expect(result.effects).toEqual([
        "elevenlabs create sa_voice/key_new1 with permissions text_to_speech,voices_read,user_read, limit 100000",
        "1password update my.1password.com/Private/voice elevenlabs key (19 chars)",
        "destination write github-actions:acme/billing ELEVENLABS_API_KEY (19 chars)",
        "elevenlabs revoke sa_voice/key_old",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "ElevenLabs: a disabled vault key stops before anything is created",
    async () => {
      const result = await drive({
        scenario: "elevenlabs-disabled",
        args: ["rotate", "ELEVENLABS_API_KEY"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain("ElevenLabs doesn't accept the vault's key");
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "Supabase: the secret key named default stops before anything is created",
    async () => {
      const result = await drive({
        scenario: "supabase-default",
        args: ["rotate", "SUPABASE_SECRET_KEY"],
        answers: ["y", "y"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(
        "keypin won't replace the secret key named default: Edge Functions that check keys with withSupabase({ auth: 'secret' }) accept only that key",
      );
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "Neon: a role missing from the branch stops before any reset",
    async () => {
      const result = await drive({ scenario: "neon-one-role", args: ["rotate", "DATABASE_URL"] });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(
        "    Neon branch br-main-a1b2c3d4 has no role app_b\n    fix: create app_b with SQL, in the same group role as the other (see docs/guides/rotating-a-key.md#neon)",
      );
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "a key read from the password field saves the new key to that field",
    async () => {
      const result = await drive({
        scenario: "resend-password",
        args: ["rotate", "RESEND_API_KEY"],
        answers: ["y", "y"],
      });
      expect(result.exit).toBe(0);
      expect(result.effects).toContain(
        "1password update my.1password.com/Private/mailer resend key (20 chars)",
      );
      clean(result);
    },
    SLOW,
  );

  test(
    "a key limited to one domain is created for that domain",
    async () => {
      const result = await drive({
        scenario: "resend-domain",
        args: ["rotate", "RESEND_API_KEY"],
        answers: ["y", "n"],
      });
      expect(result.exit).toBe(0);
      expect(result.effects[0]).toBe("resend create re-new-1 for domain dom-verify");
      clean(result);
    },
    SLOW,
  );

  test(
    "a key recorded without a proof: --check names the terminal command, which asks one y and records a proof",
    async () => {
      const check = await drive({ scenario: "resend-no-proof", args: ["rotate", "--check"] });
      expect(check.exit).toBe(1);
      expect(check.screen).toContain(
        "keypin's record on this machine names key re-old for the vault's value without a proof: an older keypin recorded it, or someone removed the proof.",
      );
      expect(check.screen).toContain(
        "Run this in a terminal. keypin records the new key with a proof, so this check passes:\n  cd <sandbox>/billing && keypin rotate RESEND_API_KEY\n",
      );
      expect(check.screen).not.toContain("commit .keypin/");
      expect(check.effects).toEqual([]);
      clean(check);

      const person = await drive({
        scenario: "resend-no-proof",
        args: ["rotate", "RESEND_API_KEY"],
        answers: ["y"],
      });
      expect(person.exit).toBe(0);
      expect(person.screen).toContain("Rotate RESEND_API_KEY? [y/N] y");
      expect(person.screen).not.toContain("this check passes");
      expect(person.effects[0]).toBe("resend create re-new-1");
      const state: unknown = JSON.parse(person.files[".local/state/keypin/state.json"] ?? "{}");
      expect(state).toMatchObject({ issued: [{ id: "re-new-1", proof: {} }] });
      clean(person);
    },
    SLOW,
  );

  test(
    "a key keypin issued and someone deleted at Resend has nothing to revoke, and asks one y",
    async () => {
      const result = await drive({
        scenario: "resend-deleted",
        args: ["rotate", "RESEND_API_KEY"],
        answers: ["y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "  = Resend                   nothing to revoke: key re-old was deleted at Resend",
      );
      expect(result.screen).toContain("Rotate RESEND_API_KEY? [y/N] y");
      expect(result.screen).not.toContain("Revoke the old key");
      expect(result.effects).toEqual([
        "resend create re-new-1",
        "1password update my.1password.com/Private/mailer resend key (20 chars)",
        "destination write github-actions:acme/mailer RESEND_API_KEY (20 chars)",
        "destination write cloudflare-worker:mailer RESEND_API_KEY (20 chars)",
      ]);
      const state: unknown = JSON.parse(result.files[".local/state/keypin/state.json"] ?? "{}");
      expect(state).toMatchObject({
        issued: [{ id: "re-new-1", old: { id: null, revoked: true } }],
      });
      clean(result);
    },
    SLOW,
  );

  test(
    "a destination that left the map is named in the plan and again before the revoke prompt",
    async () => {
      const result = await drive({
        scenario: "resend-removed",
        args: ["rotate", "RESEND_API_KEY"],
        answers: ["y", "n"],
      });
      expect(result.exit).toBe(0);
      const gone =
        "- github-actions:acme/mailer:RESEND_API_KEY: not in secretspec.toml any more (last got 5f85700cd2d85825 at 2026-08-01T12:00:00.000Z). keypin doesn't delete it.";
      expect(result.screen.split(gone)).toHaveLength(3);
      expect(result.screen).toContain(
        "the new key is in 1Password and the destination in secretspec.toml.\nNot in secretspec.toml any more, so keypin didn't write them; they may still use the old key:",
      );
      expect(result.screen.lastIndexOf(gone)).toBeLessThan(
        result.screen.indexOf("Revoke the old key at Resend?"),
      );
      expect(result.effects).toEqual([
        "resend create re-new-1",
        "1password update my.1password.com/Private/mailer resend key (20 chars)",
        "destination write cloudflare-worker:mailer RESEND_API_KEY (20 chars)",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "declining the revoke keeps the old key and prints the command for later",
    async () => {
      const result = await drive({
        scenario: "resend",
        args: ["rotate", "RESEND_API_KEY"],
        answers: ["y", "n"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "To revoke it later, run this in a terminal:\n  cd <sandbox>/billing && keypin rotate RESEND_API_KEY",
      );
      expect(result.effects.some((e) => e.startsWith("resend revoke"))).toBe(false);
      clean(result);
    },
    SLOW,
  );

  test(
    "a resumed rotation with nothing left to write says Vercel needs a redeploy before the revoke question",
    async () => {
      const result = await drive({
        scenario: "resend-vercel-waiting",
        args: ["rotate", "RESEND_API_KEY"],
        answers: ["y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "Vercel uses the new value only in new deployments; redeploy to use it.\nThe old key re-older still works. Revoke it once nothing uses it.\nRevoke the old key at Resend? [y/N] y\n",
      );
      expect(result.effects).toEqual(["resend revoke re-older"]);
      clean(result);
    },
    SLOW,
  );

  test(
    "a resumed rotation with nothing left to write says Cloud Run needs a new revision before the revoke question",
    async () => {
      const result = await drive({
        scenario: "resend-secret-manager-waiting",
        args: ["rotate", "RESEND_API_KEY"],
        answers: ["y"],
      });
      expect(result.exit).toBe(0);
      expect(result.screen).toContain(
        "Cloud Run services keep reading the old version until they use the new one; make sure each one does before you revoke the old key.\nThe old key re-older still works. Revoke it once nothing uses it.\nRevoke the old key at Resend? [y/N] y\n",
      );
      expect(result.effects).toEqual(["resend revoke re-older"]);
      clean(result);
    },
    SLOW,
  );

  test(
    "scheduled rotation without a terminal says Vercel needs a redeploy where it asks for approval",
    async () => {
      const result = await drive({
        scenario: "resend-vercel-waiting",
        args: ["rotate", "--due", "--yes"],
        plain: true,
      });
      expect(result.exit).toBe(3);
      expect(result.screen).toContain(
        "Vercel uses the new value only in new deployments; redeploy to use it.\nOnce nothing uses the old RESEND_API_KEY (prod), run:\n",
      );
      expect(result.effects).toEqual([]);
      clean(result);
    },
    SLOW,
  );

  test(
    "a create whose reply is lost names the key to delete",
    async () => {
      const result = await drive({
        scenario: "resend-reply-lost",
        args: ["rotate", "RESEND_API_KEY"],
        answers: ["y"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toMatch(
        /^Stopped: keypin didn't get the new key back\. Resend may have made the key before the reply was lost\. Only this run uses the name "billing-resend-api-key-prod-[0-9a-f]{6}": delete a key with that name at https:\/\/resend\.com\/api-keys before you run this again, or the rerun leaves it live\.$/m,
      );
      expect(result.screen).not.toContain("Nothing was created");
      expect(result.effects).toEqual(["resend create re-new-1"]);
      clean(result);
    },
    SLOW,
  );

  test(
    "a vault save that times out says to run again, not to delete the key",
    async () => {
      const result = await drive({
        scenario: "resend-save-timeout",
        args: ["rotate", "RESEND_API_KEY"],
        answers: ["y"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toContain(
        "Stopped: keypin can't tell whether 1Password saved the new key re-new-1. Run this again, and keypin picks up from what 1Password holds:",
      );
      expect(result.screen).not.toContain("Delete it");
      expect(result.effects).toEqual([
        "resend create re-new-1",
        "1password update my.1password.com/Private/mailer resend key (20 chars)",
      ]);
      clean(result);
    },
    SLOW,
  );

  test(
    "a destination that fails stops before the revoke, with the new key saved",
    async () => {
      const result = await drive({
        scenario: "resend-worker-down",
        args: ["rotate", "RESEND_API_KEY"],
        answers: ["y", "y"],
      });
      expect(result.exit).toBe(1);
      expect(result.screen).toMatch(
        /^✗ Cloudflare {2}mailer {7}writing RESEND_API_KEY {2}\d+\.\ds$/m,
      );
      expect(result.screen).toContain(
        "Stopped. The new key is in 1Password, and the old key still works. To continue, run:",
      );
      expect(result.screen).not.toContain("Revoke the old key");
      expect(result.effects).toEqual([
        "resend create re-new-1",
        "1password update my.1password.com/Private/mailer resend key (20 chars)",
        "destination write github-actions:acme/mailer RESEND_API_KEY (20 chars)",
      ]);
      clean(result);
    },
    SLOW,
  );
});
