import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import {
  buildStatus,
  deliveredTo,
  type DestinationKinds,
  envFlag,
  issuedFor,
  kindOf,
  type KeyRef,
  type KeysMap,
  loadRegistry,
  loadState,
  localDay,
  type MapResult,
  messageOf,
  publishEnvironment,
  loadRotationFile,
  restoreIssued,
  rotates as rotationEntry,
  rotationRecord,
  type Receipt,
  type RotationFile,
  type Status,
  type StatusRow,
  statusDates,
  statusFile,
  targetOf,
  type VaultKinds,
  vaultKindOf,
  type VaultMetadata,
  vaultAccounts,
  waitsForRevoke,
  writeStatusFile,
} from "@keypin/core";
import { type Deps, UsageError } from "../deps";
import { registryPath, statePath } from "../paths";
import { findMap, MAP_FILE, ROTATION_FILE, STATUS_FILE, readMap } from "../project";
import { columns, count, type Output, output, tilde } from "../output";
import { approval } from "../sign-in";
import { distinctRefs, refKey } from "../vault";

type Problem = Status["problems"][number];

export async function status(args: string[], deps: Deps): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    options: {
      json: { type: "boolean", default: false },
      write: { type: "boolean", default: false },
    },
    allowPositionals: true,
  });
  if (positionals.length) throw new UsageError("keypin status takes no arguments");
  if (values.write) {
    if (values.json) throw new UsageError("--write prints no status, so it takes no --json");
    return writeFile(deps);
  }

  const registry = await loadRegistry(deps.files, registryPath(deps));
  const state = await loadState(deps.files, statePath(deps), deps.vaults);
  const maps = new Map<string, MapResult>();
  const gone = new Set<string>();
  for (const project of registry.projects) {
    const file = join(project, MAP_FILE);
    try {
      const text = await deps.files.read(file);
      if (text !== null) maps.set(project, readMap(deps, { file, text }));
      else if (!(await deps.isFolder(project))) gone.add(project);
    } catch (error) {
      deps.stderr.write(`keypin: couldn't read ${file}: ${messageOf(error)}\n`);
    }
  }

  const metadata = await readDates(
    deps,
    refsOf([...maps.values()].flatMap((result) => (result.ok ? [result.map] : []))),
  );
  const rotations = new Map<string, RotationFile | null>();
  for (const [project, result] of maps) {
    if (!result.ok) continue;
    const file = join(project, ROTATION_FILE);
    try {
      rotations.set(project, await loadRotationFile(deps.files, file));
    } catch (error) {
      deps.stderr.write(`keypin: couldn't read ${file}: ${messageOf(error)}\n`);
    }
  }
  const waits = (row: StatusRow) => {
    const result = maps.get(row.project);
    if (!result?.ok) return false;
    const { map } = result;
    const committed = rotations.get(row.project) ?? null;
    const owner = { keyId: row.keyId, environment: row.environment, mapFile: map.file };
    const issued = issuedFor(restoreIssued(state, committed, map), owner);
    const entry = rotationEntry(map, row.keyId, row.environment);
    return (
      entry !== null &&
      waitsForRevoke(issued) &&
      !issued.held &&
      issued.issuer === entry.issuer?.kind &&
      entry.publish.every((target) =>
        deliveredTo(committed, state.receipts, owner, target, issued.generation, deps.destinations),
      )
    );
  };

  const today = localDay(deps.now());
  const result = buildStatus({
    kinds: deps.destinations,
    vaults: deps.vaults,
    registry,
    maps,
    gone,
    receipts: [...state.receipts, ...committedReceipts(maps, rotations)],
    metadata: (ref) => metadata.dates.get(refKey(ref)) ?? null,
    today,
  });

  if (values.json) {
    deps.stdout.write(`${JSON.stringify({ today, ...result }, null, 2)}\n`);
  } else {
    const command = (name: string) => (row: StatusRow) => {
      const map = maps.get(row.project);
      const fallback = map?.ok ? publishEnvironment(map.map) : row.environment;
      return `keypin ${name} ${row.keyId}${envFlag(row.environment, fallback)}`;
    };
    const out = output(deps.stdout, deps.styled.stdout);
    deps.stdout.write(
      render(result, registry.projects, {
        today,
        home: deps.home,
        kinds: deps.destinations,
        vaults: deps.vaults,
        out,
        name: nameOf(registry.projects, maps),
        publish: command("publish"),
        rotate: command("rotate"),
        rotates: (row) => row.issuer !== null && row.destinations.length > 0,
        waits,
      }),
    );
  }
  return result.problems.some((p) => p.severity === "problem") ? 1 : 0;
}

async function writeFile(deps: Deps): Promise<number> {
  const map = await findMap(deps);
  return (await writeStatus(deps, map, false)) ? 0 : 1;
}

export async function writeStatus(deps: Deps, map: KeysMap, keepDates: boolean): Promise<boolean> {
  const project = dirname(map.file);
  const file = join(project, STATUS_FILE);
  const metadata = await readDates(deps, refsOf([map]));
  if (metadata.failed && !keepDates) {
    deps.stderr.write(
      `keypin: left ${STATUS_FILE} as it is, since a rotated date couldn't be read\n`,
    );
    return false;
  }
  const today = localDay(deps.now());
  const { rows } = buildStatus({
    kinds: deps.destinations,
    vaults: deps.vaults,
    registry: { version: 1, projects: [project] },
    maps: new Map([[project, { ok: true, map }]]),
    receipts: [],
    metadata: (ref) => metadata.dates.get(refKey(ref)) ?? null,
    today,
  });
  const before = statusDates(await deps.files.read(file));
  const dated = rows.map((row) =>
    metadata.dates.get(refKey(row.ref)) === null
      ? { ...row, rotated: before(row.keyId, row.environment) ?? null }
      : row,
  );
  const rotation = await loadRotationFile(deps.files, join(project, ROTATION_FILE));
  const records = (keyId: string, environment: string) =>
    rotation && rotationRecord(rotation, map, deps.destinations, keyId, environment);
  const result = await writeStatusFile(
    deps.files,
    file,
    statusFile(dated, map.environments, today, records),
  );
  const out = output(deps.stderr, deps.styled.stderr, deps.columns);
  const shown = tilde(file, deps.home);
  out.line(
    result === "written"
      ? `${out.mark(true)} wrote ${shown}`
      : `${out.mark(true)} ${shown} has these dates already; left it as it is`,
  );
  return true;
}

function committedReceipts(
  maps: ReadonlyMap<string, MapResult>,
  rotations: ReadonlyMap<string, RotationFile | null>,
): Receipt[] {
  return [...rotations].flatMap(([project, file]) => {
    const result = maps.get(project);
    if (!file || !result?.ok) return [];
    const { map } = result;
    return file.published.flatMap((write): Receipt[] => {
      const entry = rotationEntry(map, write.key, write.environment);
      if (!entry) return [];
      return [
        {
          keyId: write.key,
          environment: write.environment,
          mapFile: map.file,
          source: entry.ref,
          sourceIds: null,
          destinationId: write.destination,
          generation: write.generation,
          account: { pinned: write.account, publisher: "unknown", destinationAccount: "unknown" },
          at: write.at,
          evidence: {},
        },
      ];
    });
  });
}

function refsOf(maps: readonly KeysMap[]): KeyRef[] {
  return maps.flatMap((map) =>
    map.keys.flatMap((key) => Object.values(key.environments).flatMap((e) => (e ? [e.ref] : []))),
  );
}

export async function readDates(
  deps: Deps,
  wanted: readonly KeyRef[],
): Promise<{ dates: Map<string, VaultMetadata | null>; failed: boolean }> {
  const refs = distinctRefs(wanted);
  const dates = new Map<string, VaultMetadata | null>();
  const errors: string[] = [];
  if (refs.length) {
    const counted = count(refs.length, "rotated date");
    const from = `from ${vaultAccounts(refs, deps.vaults)}, not the values`;
    await output(deps.stderr, deps.styled.stderr, deps.columns).step(
      `Reading ${counted}`,
      async () => {
        const vault = deps.vault();
        for (const ref of refs) {
          try {
            dates.set(refKey(ref), await vault.metadata(ref));
          } catch (error) {
            errors.push(messageOf(error));
            dates.set(refKey(ref), null);
          }
        }
      },
      () => ({
        ok: !errors.length,
        text: errors.length
          ? `Couldn't read ${errors.length} of ${counted} ${from}`
          : `Read ${counted} ${from}`,
      }),
      approval(deps, refs),
    );
    for (const error of new Set(errors)) deps.stderr.write(`keypin: ${error}\n`);
  }
  return { dates, failed: errors.length > 0 };
}

interface Context {
  today: string;
  home: string;
  kinds: DestinationKinds;
  vaults: VaultKinds;
  out: Output;
  name: (project: string) => string;
  publish: (row: StatusRow) => string;
  rotate: (row: StatusRow) => string;
  rotates: (row: StatusRow) => boolean;
  waits: (row: StatusRow) => boolean;
}

function nameOf(
  projects: readonly string[],
  maps: ReadonlyMap<string, MapResult>,
): (project: string) => string {
  const named = (project: string) => {
    const map = maps.get(project);
    return map?.ok ? map.map.project : basename(project);
  };
  return (project) => {
    const name = named(project);
    const shared = projects.filter((other) => named(other) === name).length > 1;
    return (shared ? basename(project) : name).replace(
      /\p{Cc}/gu,
      (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
  };
}

function render(result: Status, projects: readonly string[], context: Context): string {
  if (!projects.length)
    return `No projects registered. Run keypin check in a project folder to add it.\n`;
  const { home, out, name } = context;
  const cells = columns(
    result.rows.map((row) => [
      row.keyId,
      row.environment,
      due(row, context),
      ...places(row, context),
    ]),
  );

  const lines: string[] = [];
  for (const project of projects) {
    lines.push(`${out.bold(name(project))} ${out.dim(tilde(project, home))}`);
    result.rows.forEach((row, i) => {
      if (row.project !== project) return;
      lines.push(`  ${(cells[i] ?? []).join("  ")}`.trimEnd());
    });
  }

  for (const severity of ["problem", "notice"] as const) {
    const found = result.problems.filter((p) => p.severity === severity);
    if (!found.length) continue;
    const title = count(found.length, severity);
    lines.push("", severity === "problem" ? out.red(title) : out.bold(title));
    for (const p of found) {
      const where = p.keyId === undefined ? "" : `${out.dim(name(p.project))} `;
      lines.push(
        `  ${where}${tilde(message(p, result, context), home).replaceAll("\n", "\n    ")}`,
      );
      const next = nextStep(p, result.rows, context);
      if (next) lines.push(`    ${tilde(next, home)}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function message(problem: Problem, result: Status, context: Context): string {
  const row = result.rows.find((r) => sameRow(problem, r));
  if (problem.kind !== "never-published" || !row) return problem.message;
  const unknown = (id: string) =>
    result.problems.some(
      (p) => p.kind === "missing-receipt" && sameRow(p, row) && p.destinationId === id,
    );
  const names = row.destinations
    .filter(({ destinationId, receipt }) => !receipt && !unknown(destinationId))
    .map(({ destinationId, account }) => placeName(destinationId, account, context.kinds));
  return `${row.keyId} (${row.environment}): keypin has no record of publishing it to ${names.join(", ")}; run ${context.publish(row)}`;
}

function placeName(id: string, account: string, kinds: DestinationKinds): string {
  const found = targetOf(id, account, kinds);
  return found ? found.kind.named(found.target) : id;
}

function due(row: StatusRow, { out, today }: Context): string {
  if (row.rotatesWith !== undefined) return out.dim(`rotates with ${row.rotatesWith}`);
  if (row.rotateEvery === "never") return out.dim("never rotates");
  if (row.due === null) return out.red("rotation unknown");
  const days = daysBetween(today, row.due);
  if (days < 0) return out.red(`${count(-days, "day")} overdue`);
  return days === 0 ? "due today" : `due in ${count(days, "day")}`;
}

function places(row: StatusRow, context: Context): string[] {
  const { out, kinds } = context;
  const service = (id: string) => kindOf(kinds, id.split(":")[0] ?? "").label;
  return row.destinations.map(({ destinationId: id, receipt }) => {
    const shared = row.destinations.filter((d) => service(d.destinationId) === service(id));
    const name =
      shared.length > 1 ? `${service(id)} ${id.split(":").slice(1, -1).join(":")}` : service(id);
    if (receipt) return `${out.mark(true).trimEnd()} ${name}`;
    return `${out.dim("·")} ${name} ${out.dim("no receipt")}`;
  });
}

function nextStep(problem: Problem, rows: readonly StatusRow[], context: Context): string | null {
  const row = rows.find((r) => sameRow(problem, r));
  if (!row) return null;
  const vault = vaultKindOf(context.vaults, row.ref.kind);
  if (problem.kind === "overdue" || problem.kind === "due-soon") {
    if (context.waits(row))
      return `By keypin's records, the old key from the last rotation waits for approval. Once nothing uses it, run ${context.rotate(row)} --approve-revoke in ${row.project}.`;
    if (context.rotates(row)) return `Run ${context.rotate(row)} in ${row.project}.`;
    const rotate = vault.newValueByHand;
    return row.destinations.length
      ? `${rotate}, then run ${context.publish(row)} in ${row.project}.`
      : `${rotate}.`;
  }
  if (problem.kind === "no-rotation-date") return vault.addRotatedDate;
  return null;
}

function sameRow(problem: Problem, row: StatusRow): boolean {
  return (
    problem.project === row.project &&
    problem.keyId === row.keyId &&
    problem.environment === row.environment
  );
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
