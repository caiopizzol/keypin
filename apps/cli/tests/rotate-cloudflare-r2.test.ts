import { createHash } from "node:crypto";
import { describe, expect, test } from "vite-plus/test";
import { loadState } from "@keypin/core";
import { type FakeToken, memoryTokens, tokensFetch } from "@keypin/connectors/cloudflare/testing";
import { GitHubSecretDestination } from "@keypin/connectors/github";
import { githubFetch } from "@keypin/connectors/github/testing";
import { NEEDS_APPROVAL } from "../src/approval";
import { cli } from "../src/cli";
import { issuer as connect, vaults } from "../src/start";
import { fakeDeps, memoryFiles, STATE, writableVault } from "./fakes";
import { recording } from "./recording";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const TOKEN = "cfat_imagessentinelimagessentinel000000_1a2b";
const MAKER = "cfat_makersentinelmakersentinel000000000_3c4d";
const PREFIX = "cfat_issuedsentinel_";
const OLD_ID = "a".repeat(32);
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const MAP_FILE = "/work/site/secretspec.toml";
const SECRET_ITEM = "r2 secret access key";
const ID_ITEM = "r2 access key id";
const PUBLISH = `publish = [{ to = "github-actions", repo = "acme/site" }]`;

const MAP = `
[project]
name = "site"
revision = "1.0"

[providers]
vault = "onepassword://my.1password.com@Site"

[defaults]
providers = ["vault"]

[profiles.prod]
R2_SECRET_ACCESS_KEY = { description = "R2 secret access key", ref = { item = "${SECRET_ITEM}", field = "credential" } }
R2_ACCESS_KEY_ID = { description = "R2 access key ID", ref = { item = "${ID_ITEM}", field = "credential" } }

[tool.keypin.prod.R2_SECRET_ACCESS_KEY]
name = "site-images"
rotate_every = "90d"
${PUBLISH}
issuer = { kind = "cloudflare-r2", account_id = "${ACCOUNT}", admin = "op://Site/cloudflare token maker/credential", key_id = "R2_ACCESS_KEY_ID" }

[tool.keypin.prod.R2_ACCESS_KEY_ID]
${PUBLISH}
`;

const OLD: FakeToken = {
  id: OLD_ID,
  name: "site images",
  value: TOKEN,
  policies: [
    {
      id: "f267e341f3dd4697bd3b9f71dd96247f",
      effect: "allow",
      resources: { [`com.cloudflare.edge.r2.bucket.${ACCOUNT}_default_site-images`]: "*" },
      permission_groups: [
        { id: "2efd5506f9c8494dacb1fa10a3e7d5b6", name: "Workers R2 Storage Bucket Item Write" },
      ],
    },
  ],
};

async function world(options: { answers?: string[]; secret?: string } = {}) {
  const tokens = memoryTokens([OLD]);
  const effects: string[] = [];
  const s3: string[] = [];
  const fetch = tokensFetch({
    admin: MAKER,
    account: ACCOUNT,
    valuePrefix: PREFIX,
    world: tokens,
    effect: (line) => void effects.push(line),
    r2: { requests: s3 },
  });
  const github = await githubFetch({
    login: "acme-bot",
    repos: { "acme/site": { owner: "acme", push: true } },
  });
  const vault = writableVault({
    [SECRET_ITEM]: options.secret ?? sha256(TOKEN),
    [ID_ITEM]: OLD_ID,
    "cloudflare token maker": MAKER,
  });
  const disk = memoryFiles({ [MAP_FILE]: MAP });
  const session = (given?: string[]) => {
    const answers = [...(given ?? [])];
    const asked: string[] = [];
    const fakes = fakeDeps({
      disk,
      backend: vault.vault,
      deps: {
        cwd: "/work/site",
        isTerminal: true,
        issuer: (spec, admin) => connect(spec, admin, fetch),
        destination: (target) =>
          new GitHubSecretDestination({
            repo: String(target.repo),
            token: async () => "fake-gh-token",
            fetch: github.fetch,
          }),
        ask: async (question) => {
          asked.push(question);
          return answers.shift() ?? "";
        },
      },
    });
    const run = async (name: string, ...argv: string[]) => {
      const exit = await cli(["rotate", ...argv], fakes.deps);
      await expect(
        recording({
          args: ["rotate", ...argv],
          exit,
          stdout: fakes.stdout.text,
          stderr: fakes.stderr.text,
          given: { answers: given },
          calls: { cloudflare: effects, r2: s3, github: github.effects, asked },
        }),
      ).toMatchFileSnapshot(`./recordings/rotate-cloudflare-r2/${name}.txt`);
      return exit;
    };
    return { ...fakes, run };
  };
  const fakes = session(options.answers);
  const leaked = () =>
    [TOKEN, MAKER, PREFIX, sha256(TOKEN)].some((value) =>
      [fakes.stderr.text, fakes.stdout.text, ...disk.contents.values(), ...effects].some((text) =>
        text.includes(value),
      ),
    );
  return { ...fakes, again: session, effects, s3, github, vault, tokens, leaked, disk };
}

describe("keypin rotate: R2 credentials from a Cloudflare API token", () => {
  test("the plan proves the vault's pair at R2, then makes a token and saves both values", async () => {
    const w = await world();
    expect(await w.run("plan", "R2_SECRET_ACCESS_KEY", "--plan")).toBe(NEEDS_APPROVAL);
    expect(w.effects).toEqual([]);
    expect(w.s3).toEqual([
      `GET ${ACCOUNT}.r2.cloudflarestorage.com/site-images?list-type=2&max-keys=0`,
    ]);
    expect(w.leaked()).toBe(false);
  });

  test("rotates the pair, publishes both values, and revokes the old token after a second y", async () => {
    const w = await world({ answers: ["y", "y"] });
    expect(await w.run("rotates-both", "R2_SECRET_ACCESS_KEY")).toBe(0);
    const made = w.tokens.load().tokens;
    expect(made.map((t) => t.id)).toEqual([`0001${"e".repeat(28)}`]);
    const [token] = made;
    expect(token?.name).toBe("site-images-a1b2c3");
    const pair = [w.vault.values.get(SECRET_ITEM), w.vault.values.get(ID_ITEM)];
    expect(pair).toEqual([sha256(token?.value ?? ""), token?.id]);
    expect([
      w.github.value("acme/site", "R2_SECRET_ACCESS_KEY"),
      w.github.value("acme/site", "R2_ACCESS_KEY_ID"),
    ]).toEqual(pair);
    const [issued] = (await loadState(w.disk.files, STATE, vaults)).issued;
    expect(issued).toMatchObject({
      issuer: "cloudflare-r2",
      id: token?.id,
      old: { id: OLD_ID, revoked: true },
    });
    expect(w.leaked()).toBe(false);
  });

  test("a revoke left for later runs on the next rotate, after R2 proves the vault holds the new pair", async () => {
    const w = await world({ answers: ["y", "n"] });
    expect(await w.run("revoke-later", "R2_SECRET_ACCESS_KEY")).toBe(0);
    const NEW_ID = `0001${"e".repeat(28)}`;
    expect(w.tokens.load().tokens.map((t) => t.id)).toEqual([OLD_ID, NEW_ID]);
    const later = w.again(["y"]);
    expect(await later.run("revoke-on-rerun", "R2_SECRET_ACCESS_KEY")).toBe(0);
    expect(w.tokens.load().tokens.map((t) => t.id)).toEqual([NEW_ID]);
    expect(w.s3.at(-1)).toBe(
      `GET ${ACCOUNT}.r2.cloudflarestorage.com/site-images?list-type=2&max-keys=0`,
    );
    expect(w.effects.at(-1)).toBe(`cloudflare delete token ${OLD_ID}`);
    expect(w.leaked()).toBe(false);
  });

  test("a vault secret that isn't the SHA-256 of the token's value stops before anything is made", async () => {
    const w = await world({ answers: ["y"], secret: sha256("cfat_someothertoken") });
    expect(await w.run("secret-mismatch", "R2_SECRET_ACCESS_KEY")).toBe(1);
    expect(w.effects).toEqual([]);
    expect(w.github.effects).toEqual([]);
  });

  test("the raw token in the vault is refused before Cloudflare or R2 is asked", async () => {
    const w = await world({ answers: ["y"], secret: TOKEN });
    expect(await w.run("raw-token", "R2_SECRET_ACCESS_KEY")).toBe(1);
    expect(w.effects).toEqual([]);
    expect(w.s3).toEqual([]);
    expect(w.leaked()).toBe(false);
  });
});
