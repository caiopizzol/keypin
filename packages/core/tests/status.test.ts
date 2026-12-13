import { assert, describe, expect, test } from "vite-plus/test";
import {
  addDays,
  buildStatus,
  type KeyRef,
  periodDays,
  type MapResult,
  type ProblemKind,
  type StatusInput,
  type VaultMetadata,
} from "../src/index";
import { day } from "../src/testing/day";
import { GITHUB, KEY, KINDS, receipt, VAULT_KINDS, WORKER } from "./fixtures";

const TODAY = day("2026-11-09");
const PROJECT = "/work/billing";

interface Rotation {
  rotated: ReturnType<typeof day> | null;
  rotateEvery: string;
}

function status(rotation: Rotation | null, overrides: Partial<StatusInput> = {}) {
  const text = rotation?.rotateEvery ?? "365d";
  const rotateEvery = { text, days: periodDays(text) ?? null };
  const map: MapResult = {
    ok: true,
    map: {
      file: `${PROJECT}/secretspec.toml`,
      project: "billing",
      environments: ["dev", "prod"],
      ignore: [],
      scanFiles: null,
      local: [],
      keys: [{ ...KEY, rotateEvery }],
    },
  };
  const metadata: VaultMetadata | null = rotation && { rotated: rotation.rotated };
  return buildStatus({
    kinds: KINDS,
    vaults: VAULT_KINDS,
    registry: { version: 1, projects: [PROJECT] },
    maps: new Map([[PROJECT, map]]),
    receipts: [receipt(WORKER, "aaaaaaaaaaaaaaaa"), receipt(GITHUB, "aaaaaaaaaaaaaaaa")],
    metadata: () => metadata,
    today: TODAY,
    ...overrides,
  });
}

const RESEND = (admin: KeyRef) => ({
  kind: "resend" as const,
  admin,
  permission: "full_access" as const,
});

const kinds = (result: ReturnType<typeof buildStatus>) => result.problems.map((p) => p.kind);

describe("receipts in status follow the destination, like publish", () => {
  const rotation = { rotated: day("2026-11-01"), rotateEvery: "365d" };

  test("another key's receipt from the same item counts, so no receipt goes missing for good", () => {
    const fromTwin = (id: string) => receipt(id, "bbbbbbbbbbbbbbbb", { keyId: "billing-twin" });
    const result = status(rotation, { receipts: [fromTwin(WORKER), fromTwin(GITHUB)] });
    expect(kinds(result)).not.toContain("missing-receipt");
    expect(result.rows[0]?.destinations.map((d) => d.receipt?.generation)).toEqual([
      "bbbbbbbbbbbbbbbb",
      "bbbbbbbbbbbbbbbb",
    ]);
  });

  test("another key's receipt from another item doesn't count", () => {
    const other = {
      kind: "1password",
      account: "a",
      vault: "v",
      item: "x",
      section: null,
      field: "password",
    } as const;
    const result = status(rotation, {
      receipts: [
        receipt(WORKER, "aaaaaaaaaaaaaaaa"),
        receipt(GITHUB, "bbbbbbbbbbbbbbbb", { keyId: "other", source: other }),
      ],
    });
    expect(result.problems.filter((p) => p.kind === "missing-receipt")).toMatchObject([
      { destinationId: GITHUB },
    ]);
  });

  test("another project's receipt for the same variable and environment, from another item, doesn't count", () => {
    const other = {
      kind: "1password",
      account: "a",
      vault: "v",
      item: "x",
      section: null,
      field: "password",
    } as const;
    const result = status(rotation, {
      receipts: [
        receipt(WORKER, "aaaaaaaaaaaaaaaa"),
        receipt(GITHUB, "bbbbbbbbbbbbbbbb", {
          mapFile: "/work/web/secretspec.toml",
          source: other,
        }),
      ],
    });
    expect(result.problems.filter((p) => p.kind === "missing-receipt")).toMatchObject([
      { destinationId: GITHUB },
    ]);
  });
});

describe("rotation periods and dates", () => {
  test.each([
    ["90d", 90],
    ["12w", 84],
    ["6m", 180],
    ["never", null],
    ["0d", undefined],
    ["soon", undefined],
    ["1y", undefined],
    [null, undefined],
  ] as const)("%s", (period, days) => {
    expect(periodDays(period)).toBe(days);
  });

  test("addDays crosses months and years", () => {
    expect(addDays(day("2026-11-09"), 180)).toBe("2027-05-08");
    expect(addDays(day("2024-02-28"), 1)).toBe("2024-02-29");
  });
});

describe("status", () => {
  test("a row names the key's issuer", () => {
    const prod = KEY.environments.prod;
    assert(prod);
    const admin = { ...prod.ref, item: "resend admin" };
    const issued = { ...KEY, environments: { prod: { ...prod, issuer: RESEND(admin) } } };
    const map: MapResult = {
      ok: true,
      map: {
        file: `${PROJECT}/secretspec.toml`,
        project: "billing",
        environments: ["prod"],
        ignore: [],
        scanFiles: null,
        local: [],
        keys: [issued],
      },
    };
    expect(status(null, { maps: new Map([[PROJECT, map]]) }).rows[0]?.issuer).toBe("resend");
  });

  test("nothing due and every destination published: nothing to report", () => {
    const result = status({ rotated: day("2026-11-09"), rotateEvery: "365d" });
    expect(result.problems).toEqual([]);
    expect(result.rows).toEqual([
      expect.objectContaining({
        project: PROJECT,
        keyId: KEY.name,
        environment: "prod",
        rotated: day("2026-11-09"),
        due: "2027-11-09",
        issuer: null,
        destinations: [
          expect.objectContaining({ destinationId: WORKER, stale: null }),
          expect.objectContaining({ destinationId: GITHUB, stale: null }),
        ],
      }),
    ]);
  });

  test.each<[string, Rotation | null, ProblemKind, string]>([
    [
      "overdue",
      { rotated: day("2025-01-01"), rotateEvery: "90d" },
      "overdue",
      "was due 2025-04-01 (rotated 2025-01-01, every 90d)",
    ],
    [
      "due within 14 days",
      { rotated: day("2026-08-14"), rotateEvery: "90d" },
      "due-soon",
      "is due 2026-11-12",
    ],
    [
      "due in exactly 14 days",
      { rotated: day("2026-08-25"), rotateEvery: "90d" },
      "due-soon",
      "is due 2026-11-23",
    ],
    [
      "no rotation date",
      { rotated: null, rotateEvery: "90d" },
      "no-rotation-date",
      "no rotated date",
    ],
    ["unreadable fields", null, "rotation-unreadable", "couldn't be read"],
  ])("%s", (_, rotation, kind, message) => {
    const problem = status(rotation).problems.find((p) => p.kind === kind);
    expect(problem?.message).toContain(message);
    expect(problem?.severity).toBe(kind === "due-soon" ? "notice" : "problem");
  });

  test("due in 15 days is not due soon, and never is never due", () => {
    expect(kinds(status({ rotated: day("2026-08-26"), rotateEvery: "90d" }))).toEqual([]);
    const never = status({ rotated: day("2020-01-01"), rotateEvery: "never" });
    expect(kinds(never)).toEqual([]);
    expect(never.rows[0]?.due).toBeNull();
  });

  test("a key that never rotates needs no rotated date", () => {
    const never = status({ rotated: null, rotateEvery: "never" });
    expect(kinds(never)).toEqual([]);
    expect(never.rows[0]?.due).toBeNull();
  });

  test("no rotate_every in the map says where to add one", () => {
    const map: MapResult = {
      ok: true,
      map: {
        file: "secretspec.toml",
        project: "billing",
        environments: ["dev", "prod"],
        ignore: [],
        scanFiles: null,
        local: [],
        keys: [{ ...KEY, rotateEvery: null }],
      },
    };
    const result = status(
      { rotated: day("2026-11-09"), rotateEvery: "365d" },
      { maps: new Map([[PROJECT, map]]) },
    );
    expect(result.problems.find((p) => p.kind === "bad-rotation-period")).toMatchObject({
      severity: "problem",
      message: `${KEY.name} (prod): secretspec.toml has no rotate_every for this key; add one, such as "90d", or "never"`,
    });
  });

  test("a key never published is one notice that names the publish command", () => {
    const result = status({ rotated: day("2026-11-09"), rotateEvery: "365d" }, { receipts: [] });
    expect(result.problems).toEqual([
      expect.objectContaining({
        kind: "never-published",
        severity: "notice",
        environment: "prod",
        message: `${KEY.name} (prod): keypin has no record of publishing it to ${WORKER}, ${GITHUB}; run keypin publish ${KEY.name}`,
      }),
    ]);
    expect(result.rows[0]?.destinations.map((d) => d.receipt)).toEqual([null, null]);
  });

  test("a never-published environment that isn't the default names --profile", () => {
    const map: MapResult = {
      ok: true,
      map: {
        file: `${PROJECT}/secretspec.toml`,
        project: "billing",
        environments: ["dev", "prod", "staging"],
        ignore: [],
        scanFiles: null,
        local: [],
        keys: [KEY],
      },
    };
    const result = status(
      { rotated: day("2026-11-09"), rotateEvery: "365d" },
      { receipts: [], maps: new Map([[PROJECT, map]]) },
    );
    expect(result.problems.map((p) => p.message)).toEqual([
      `${KEY.name} (prod): keypin has no record of publishing it to ${WORKER}, ${GITHUB}; run keypin publish ${KEY.name} --profile prod`,
    ]);
  });

  test("a destination missing a receipt when the key was published elsewhere is a problem", () => {
    const result = status(
      { rotated: day("2026-11-09"), rotateEvery: "365d" },
      { receipts: [receipt(WORKER, "aaaaaaaaaaaaaaaa")] },
    );
    expect(result.problems).toEqual([
      expect.objectContaining({
        kind: "missing-receipt",
        severity: "problem",
        destinationId: GITHUB,
        message: `${KEY.name} (prod): no receipt for ${GITHUB}, though this project published this key before, so what it holds is unknown; keypin publish ${KEY.name} writes it again`,
      }),
    ]);
    expect(result.rows[0]?.destinations[1]?.receipt).toBeNull();
  });

  test("another project's receipt from another item at the destination is a problem, not never published", () => {
    const other = {
      kind: "1password",
      account: "a",
      vault: "v",
      item: "x",
      section: null,
      field: "password",
    } as const;
    const result = status(
      { rotated: day("2026-11-09"), rotateEvery: "365d" },
      {
        receipts: [
          receipt(WORKER, "bbbbbbbbbbbbbbbb", {
            mapFile: "/work/web/secretspec.toml",
            source: other,
          }),
        ],
      },
    );
    expect(result.problems.map((p) => [p.kind, p.severity, p.destinationId])).toEqual([
      ["missing-receipt", "problem", WORKER],
      ["never-published", "notice", undefined],
    ]);
    expect(result.problems[0]?.message).toBe(
      `${KEY.name} (prod): ${WORKER}'s last receipt isn't from this project or this key's item, so what it holds is unknown`,
    );
    expect(result.problems[1]?.message).toContain(
      `keypin has no record of publishing it to ${GITHUB};`,
    );
  });

  test("a stale receipt, when the caller knows the current generation", () => {
    const receipts = [receipt(WORKER, "aaaaaaaaaaaaaaaa"), receipt(GITHUB, "bbbbbbbbbbbbbbbb")];
    const result = status(
      { rotated: day("2026-11-09"), rotateEvery: "365d" },
      { receipts, generation: () => "aaaaaaaaaaaaaaaa" },
    );
    expect(result.problems.filter((p) => p.kind === "stale-receipt")).toEqual([
      expect.objectContaining({
        destinationId: GITHUB,
        message: `${KEY.name} (prod): ${GITHUB} last got generation bbbbbbbbbbbbbbbb, and the value is now aaaaaaaaaaaaaaaa`,
      }),
    ]);
    expect(result.rows[0]?.destinations.map((d) => d.stale)).toEqual([false, true]);
  });

  test("a project with no folder, no map, a bad map, or no keys is a problem, not silence", () => {
    const result = buildStatus({
      kinds: KINDS,
      vaults: VAULT_KINDS,
      registry: { version: 1, projects: ["/work/gone", "/work/a", "/work/b", "/work/c"] },
      maps: new Map<string, MapResult>([
        ["/work/b", { ok: false, errors: ["/work/b/secretspec.toml: missing field"] }],
        [
          "/work/c",
          {
            ok: true,
            map: {
              file: "/work/c/secretspec.toml",
              project: "billing",
              environments: ["dev", "prod"],
              ignore: [],
              scanFiles: null,
              local: [],
              keys: [],
            },
          },
        ],
      ]),
      gone: new Set(["/work/gone"]),
      receipts: [],
      metadata: () => null,
      today: TODAY,
    });
    expect(result.problems.map((p) => [p.kind, p.project])).toEqual([
      ["no-folder", "/work/gone"],
      ["no-map", "/work/a"],
      ["bad-map", "/work/b"],
      ["no-keys", "/work/c"],
    ]);
    expect(result.problems.every((p) => p.severity === "problem")).toBe(true);
  });
});
