import { assert, describe, expect, test } from "vite-plus/test";
import type { VaultBackend } from "@keypin/core";
import { day } from "@keypin/core/testing";
import { memoryWorld, neonFetch } from "@keypin/connectors/neon/testing";
import { onePasswordRef } from "@keypin/connectors/onepassword";
import { NEEDS_APPROVAL } from "../src/approval";
import { cli } from "../src/cli";
import { issuer } from "../src/start";
import { fakeDeps, fakeDestinations, memoryFiles, STATE, writableVault } from "./fakes";

const ADMIN = "napi_admin_sentinel_2d7c";
const ITEM = "app database url";
const HOST = "ep-quiet-1.us-east-2.aws.neon.tech";
const LIVE = `postgresql://app_a:npg_live_a_sentinel@${HOST}/appdb?sslmode=require`;
const PROJECT = "/work/billing";
const OTHER_CHECKOUT = "/work/billing-2";
const RENAMED = "app database url, renamed";
const MAP_FILE = "/work/billing/secretspec.toml";
const ROTATION = "/work/billing/.keypin/rotation.json";
const API = "github-actions:acme/api";
const WEB = "github-actions:acme/web";

const MAP = `
[project]
name = "billing"
revision = "1.0"

[providers]
vault = "onepassword://my.1password.com@Private"

[defaults]
providers = ["vault"]

[profiles.prod]
DATABASE_URL = { description = "DATABASE_URL", ref = { item = "${ITEM}", field = "credential" } }

[tool.keypin.prod.DATABASE_URL]
rotate_every = "90d"
publish = [{ to = "github-actions", repo = "acme/api" }, { to = "github-actions", repo = "acme/web" }]

[tool.keypin.prod.DATABASE_URL.issuer]
kind = "neon"
admin = "op://Private/neon api key/credential"
project_id = "proj-1"
branch_id = "br-main"
database = "appdb"
roles = ["app_a", "app_b"]
`;
const ONLY_API = MAP.replace(', { to = "github-actions", repo = "acme/web" }', "");

function project() {
  const roles = memoryWorld({ app_a: "npg_live_a_sentinel", app_b: "npg_live_b_sentinel" });
  const resets: string[] = [];
  const neon = neonFetch({
    admin: ADMIN,
    projectId: "proj-1",
    branchId: "br-main",
    database: "appdb",
    host: HOST,
    passwordPrefix: "npg_issued_sentinel_",
    world: roles,
    effect: (line) => resets.push(line),
  });
  const inner = writableVault({ [ITEM]: LIVE, "neon api key": ADMIN });
  const due = { on: "2026-08-01" };
  const vault: VaultBackend = {
    ...inner.vault,
    async write(ref, secret, options) {
      await inner.vault.write(ref, secret, options);
      if (options?.rotated && onePasswordRef(ref)?.item === ITEM) due.on = options.rotated;
    },
    metadata: async () => ({ rotated: day(due.on) }),
  };
  const repo = new Map([[MAP_FILE, MAP]]);
  const holds = new Map<string, string>();

  const machine = (
    options: { answers?: string[]; failWrite?: string[]; folder?: string; state?: string } = {},
  ) => {
    const folder = options.folder ?? PROJECT;
    const disk = memoryFiles({
      ...Object.fromEntries([...repo].map(([path, text]) => [path.replace(PROJECT, folder), text])),
      ...(options.state === undefined ? {} : { [STATE]: options.state }),
    });
    const answers = [...(options.answers ?? [])];
    const destinations = fakeDestinations({ failWrite: options.failWrite ?? [] });
    const fake = fakeDeps({
      disk,
      backend: vault,
      deps: {
        cwd: folder,
        isTerminal: options.answers !== undefined,
        ask: async () => answers.shift() ?? "",
        issuer: (spec, admin) => issuer(spec, admin, neon),
        destination: destinations.build,
      },
    });
    const run = async (...args: string[]) => {
      const code = await cli(args, fake.deps);
      for (const { place, secret } of destinations.received) holds.set(place, secret.reveal());
      return code;
    };
    const commit = () => {
      const text = disk.contents.get(ROTATION);
      assert(text !== undefined);
      repo.set(ROTATION, text);
    };
    const state = () => {
      const text = disk.contents.get(STATE);
      assert(text !== undefined);
      return text;
    };
    return { ...fake, run, commit, state };
  };
  const works = (place: string) => {
    const url = new URL(holds.get(place) ?? "");
    return roles.load().roles[url.username]?.password === url.password;
  };
  const renameItem = () => {
    inner.itemIds.set(RENAMED, `id-${ITEM}`);
    inner.values.set(RENAMED, inner.values.get(ITEM) ?? "");
    const map = repo.get(MAP_FILE) ?? "";
    repo.set(MAP_FILE, map.replace(`item = "${ITEM}"`, `item = "${RENAMED}"`));
  };
  return { machine, resets, repo, due, works, renameItem };
}

async function publishedFromThisCheckout() {
  const w = project();
  const first = w.machine({ answers: ["y"] });
  expect(await first.run("publish", "DATABASE_URL"), first.stderr.text).toBe(0);
  return { ...w, state: first.state() };
}

async function waitsInThisCheckout() {
  const w = await publishedFromThisCheckout();
  const rotated = w.machine({ state: w.state });
  expect(await rotated.run("rotate", "--due", "--yes"), rotated.stderr.text).toBe(0);
  expect(rotated.stderr.text).toContain("still works, and waits for approval.");
  w.resets.length = 0;
  return { ...w, state: rotated.state() };
}

async function lostInThisCheckout() {
  const w = await publishedFromThisCheckout();
  const lost = w.machine({ state: w.state, failWrite: [API, WEB] });
  expect(await lost.run("rotate", "--due", "--yes"), lost.stderr.text).toBe(1);
  expect(w.resets).toEqual(["neon reset app_b"]);
  w.resets.length = 0;
  return { ...w, state: lost.state() };
}

async function lostAfterTheVaultSave() {
  const w = project();
  const laptop = w.machine({ answers: ["y", "y"] });
  expect(await laptop.run("rotate", "--due"), laptop.stderr.text).toBe(0);
  laptop.commit();
  w.due.on = "2026-08-01";
  const lost = w.machine({ failWrite: [API, WEB] });
  expect(await lost.run("rotate", "--due", "--yes"), lost.stderr.text).toBe(1);
  expect(w.resets).toEqual(["neon reset app_b", "neon reset app_a", "neon reset app_a"]);
  expect([w.works(API), w.works(WEB)]).toEqual([true, true]);
  w.due.on = "2026-08-01";
  w.resets.length = 0;
  return w;
}

describe("an issuer that makes a new key by resetting the older of two", () => {
  test.each([["--due --yes"], ["--check"]])(
    "rotate %s stops when a run was lost and a destination still uses the key it would reset",
    async (flags) => {
      const w = await lostAfterTheVaultSave();
      const next = w.machine();
      expect(await next.run("rotate", ...flags.split(" ")), next.stderr.text).toBe(1);
      expect(next.stderr.text).toContain(
        "Stopped: Neon makes a new key by resetting the one 1Password doesn't hold",
      );
      expect(w.resets).toEqual([]);
      expect([w.works(API), w.works(WEB)]).toEqual([true, true]);
    },
  );

  test("the stop names the destinations, and publishing then rotating recovers", async () => {
    const w = await lostAfterTheVaultSave();
    const laptop = w.machine({ answers: ["y", "y", "y"] });
    expect(await laptop.run("rotate", "--due")).toBe(1);
    expect(laptop.stderr.text).toContain(`${API}:DATABASE_URL\n  ${WEB}:DATABASE_URL`);
    expect(laptop.stderr.text).toContain("publish DATABASE_URL");
    expect(w.resets).toEqual([]);

    expect(await laptop.run("publish", "DATABASE_URL"), laptop.stderr.text).toBe(0);
    expect(await laptop.run("rotate", "--due"), laptop.stderr.text).toBe(0);
    expect(w.resets[0]).toBe("neon reset app_b");
    expect([w.works(API), w.works(WEB)]).toEqual([true, true]);
  });

  test("a destination removed from the map after a lost run still stops --yes", async () => {
    const w = await lostAfterTheVaultSave();
    w.repo.set(MAP_FILE, ONLY_API);
    const laptop = w.machine({ answers: ["y"] });
    expect(await laptop.run("publish", "DATABASE_URL"), laptop.stderr.text).toBe(0);
    expect(await laptop.run("rotate", "--due", "--yes")).toBe(1);
    expect(laptop.stderr.text).toContain("This secretspec.toml doesn't list them.");
    expect(w.resets).toEqual([]);
    expect(w.works(WEB)).toBe(true);
  });

  test("scheduled rotations whose records are committed keep alternating", async () => {
    const w = project();
    const first = w.machine({ answers: ["y", "y"] });
    expect(await first.run("rotate", "--due"), first.stderr.text).toBe(0);
    first.commit();
    for (const idle of ["app_a", "app_b"]) {
      w.due.on = "2026-08-01";
      w.resets.length = 0;
      const next = w.machine();
      expect(await next.run("rotate", "--due", "--yes"), next.stderr.text).toBe(0);
      next.commit();
      expect(w.resets).toEqual([`neon reset ${idle}`]);
      const approve = w.machine({ answers: ["y"] });
      const args = ["rotate", "DATABASE_URL", "--approve-revoke"];
      expect(await approve.run(...args), approve.stderr.text).toBe(0);
      approve.commit();
      expect([w.works(API), w.works(WEB)]).toEqual([true, true]);
    }
  });
});

describe("a key last published from another checkout on the same machine", () => {
  test.each(["--due --yes", "--check"])(
    "rotate %s stops before a due key resets the one its destinations use",
    async (flags) => {
      const w = await lostInThisCheckout();
      w.due.on = "2026-08-01";
      const other = w.machine({ folder: OTHER_CHECKOUT, state: w.state });
      expect(await other.run("rotate", ...flags.split(" ")), other.stderr.text).toBe(1);
      expect(other.stderr.text).toContain(`${API}:DATABASE_URL\n  ${WEB}:DATABASE_URL`);
      expect(w.resets).toEqual([]);
      expect([w.works(API), w.works(WEB)]).toEqual([true, true]);
    },
  );

  test.each([
    ["", false],
    [" after the vault item was renamed", true],
  ])("a destination only that checkout lists still stops --yes%s", async (_when, renamed) => {
    const w = await lostInThisCheckout();
    w.repo.set(MAP_FILE, ONLY_API);
    if (renamed) w.renameItem();
    const other = w.machine({ folder: OTHER_CHECKOUT, state: w.state, answers: ["y"] });
    expect(await other.run("publish", "DATABASE_URL"), other.stderr.text).toBe(0);
    w.due.on = "2026-08-01";
    expect(await other.run("rotate", "--due", "--yes"), other.stderr.text).toBe(1);
    expect(other.stderr.text).toContain(`${WEB}:DATABASE_URL`);
    expect(other.stderr.text).toContain("This secretspec.toml doesn't list them.");
    expect(w.resets).toEqual([]);
    expect(w.works(WEB)).toBe(true);
  });

  test("a vault item renamed since that publish doesn't hide it", async () => {
    const w = await lostInThisCheckout();
    w.renameItem();
    w.due.on = "2026-08-01";
    const other = w.machine({ folder: OTHER_CHECKOUT, state: w.state });
    expect(await other.run("rotate", "--due", "--yes"), other.stderr.text).toBe(1);
    expect(other.stderr.text).toContain("Stopped: Neon makes a new key by resetting");
    expect(w.resets).toEqual([]);
  });

  test.each(["--due", "--check"])(
    "rotate %s reports a mismatch before the key is due",
    async (flag) => {
      const w = await lostInThisCheckout();
      const other = w.machine({ folder: OTHER_CHECKOUT, state: w.state });
      expect(await other.run("rotate", flag), other.stderr.text).toBe(1);
      expect(other.stderr.text).toContain("publish DATABASE_URL");
      expect(other.stderr.text).not.toContain("Nothing is due");
    },
  );

  test.each(["--due", "--check"])(
    "rotate %s passes before the key is due when the destinations have the vault's value",
    async (flag) => {
      const w = await publishedFromThisCheckout();
      w.due.on = "2026-11-09";
      const other = w.machine({ folder: OTHER_CHECKOUT, state: w.state });
      expect(await other.run("rotate", flag), other.stderr.text).toBe(0);
    },
  );
});

describe("an old key that waits for approval in another checkout on the same machine", () => {
  test.each([
    ["--due --yes", NEEDS_APPROVAL],
    ["--check", 1],
  ])("rotate %s stops before a due key resets it", async (flags, exit) => {
    const w = await waitsInThisCheckout();
    w.due.on = "2026-08-01";
    const other = w.machine({ folder: OTHER_CHECKOUT, state: w.state });
    expect(await other.run("rotate", ...flags.split(" ")), other.stderr.text).toBe(exit);
    expect(other.stderr.text).toContain("still waits there for approval");
    expect(other.stderr.text).toContain(`cd ${PROJECT} && `);
    expect(other.stderr.text).toContain("rotate DATABASE_URL --profile prod");
    expect(w.resets).toEqual([]);
  });

  test("a person can still rotate from this checkout after reading what it resets", async () => {
    const w = await waitsInThisCheckout();
    w.due.on = "2026-08-01";
    const other = w.machine({ folder: OTHER_CHECKOUT, state: w.state, answers: ["y", "n"] });
    expect(await other.run("rotate", "--due", "--yes"), other.stderr.text).toBe(0);
    expect(other.stderr.text).toContain("A new key made here resets app_a@");
    expect(w.resets).toEqual(["neon reset app_a"]);
  });

  test("once that checkout revokes it, --due --yes rotates from this one", async () => {
    const w = await waitsInThisCheckout();
    const approve = w.machine({ state: w.state, answers: ["y"] });
    const args = ["rotate", "DATABASE_URL", "--approve-revoke"];
    expect(await approve.run(...args), approve.stderr.text).toBe(0);
    w.resets.length = 0;
    w.due.on = "2026-08-01";
    const other = w.machine({ folder: OTHER_CHECKOUT, state: approve.state() });
    expect(await other.run("rotate", "--due", "--yes"), other.stderr.text).toBe(0);
    expect(w.resets).toEqual(["neon reset app_a"]);
  });

  test("once this checkout revokes it from the committed record, --due --yes rotates here", async () => {
    const w = await publishedFromThisCheckout();
    const rotated = w.machine({ state: w.state });
    expect(await rotated.run("rotate", "--due", "--yes"), rotated.stderr.text).toBe(0);
    rotated.commit();
    const approve = w.machine({ folder: OTHER_CHECKOUT, state: rotated.state(), answers: ["y"] });
    const args = ["rotate", "DATABASE_URL", "--approve-revoke"];
    expect(await approve.run(...args), approve.stderr.text).toBe(0);
    w.resets.length = 0;
    w.due.on = "2026-08-01";
    const other = w.machine({ folder: OTHER_CHECKOUT, state: approve.state() });
    expect(await other.run("rotate", "--due", "--yes"), other.stderr.text).toBe(0);
    expect(w.resets).toEqual(["neon reset app_a"]);
  });

  test("--check passes before the key is due", async () => {
    const w = await waitsInThisCheckout();
    const other = w.machine({ folder: OTHER_CHECKOUT, state: w.state });
    expect(await other.run("rotate", "--check"), other.stderr.text).toBe(0);
  });
});
