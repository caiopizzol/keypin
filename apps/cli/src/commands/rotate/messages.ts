import { dirname } from "node:path";
import {
  destinationId,
  type EnvEntry,
  formatReference,
  type Issued,
  type Issuer,
  type IssuerSpec,
  kindOf,
  placeId,
  type PlanStep,
  plural,
  type Receipt,
  type RemovedDestination,
  type RotationFile,
  sentence,
  shellWord,
  vaultName,
} from "@keypin/core";
import { type Deps } from "../../deps";
import { ROTATION_FILE } from "../../project";
import { commandLine, inTerminal, terminalCommand, withoutPlan } from "../../approval";
import { type Checked, type PlanRow, publishRows } from "../../publishing";
import { type Pair, type Job, type Context, terminalArgs } from "./job";

export function waitsNotice(
  { map, committed, deps, out, envArgs, environment }: Context,
  keyId: string,
): void {
  const args = [keyId, ...envArgs, "--approve-revoke"];
  const local = ["keypin", "rotate", ...args].map(shellWord).join(" ");
  const entry = map.keys.find((key) => key.name === keyId)?.environments[environment];
  const notes = entry ? redeployNotes(deps, entry, writtenTo(committed, keyId, environment)) : [];
  const warned = deps.warnRunner(
    "An old key waits for approval",
    [
      `The old ${keyId} (${environment}) still works.`,
      ...notes,
      `Once nothing uses it, run this in a checkout with the latest .keypin/rotation.json: ${local}`,
    ].join(" "),
  );
  if (warned) return;
  for (const note of notes) out.line(note);
  out.line(
    `Once nothing uses the old ${keyId} (${environment}), run:\n  ${commandLine(deps, "rotate", args)}`,
  );
}

export function shortLifetime(
  { key, owner }: Job,
  issuer: Issuer,
  lifetimeDays: number | undefined,
): string | null {
  const every = key.rotateEvery?.days ?? null;
  if (lifetimeDays === undefined || every === null || lifetimeDays > every) return null;
  const lasts = Math.floor(lifetimeDays);
  return `${key.name} (${owner.environment}): a new key lasts ${plural(lasts, "day")}, and rotate_every is ${key.rotateEvery?.text}, so the published key would expire before the next rotation. Give the current key a longer lifetime at ${issuer.dashboard()}, or set rotate_every under ${lasts} days in [tool.keypin.${owner.environment}.${key.name}].`;
}

export function resetStop(
  deps: Deps,
  issuer: Issuer,
  reset: Issued,
  vault: string,
  args: readonly string[],
): string {
  const when = reset.unsaved
    ? `which keypin may have saved to ${vault} on ${reset.at} (it couldn't tell), so something may use it`
    : `which keypin saved on ${reset.at} before ${vault} went back to the key it replaced, and something may still use it`;
  return `Stopped: ${issuer.describe()} makes a new key by resetting key ${shown(issuer, reset.id)}, ${when}. --yes can't approve that. To rotate anyway, run this ${inTerminal(deps)}:\n  ${terminalCommand(deps, "rotate", terminalArgs(args))}\nNothing was created.`;
}

export function behindVault(keyId: string, envArgs: readonly string[]): string {
  const publish = ["keypin publish", keyId, ...envArgs].join(" ");
  const due = ["keypin rotate --due", ...envArgs].join(" ");
  return `${keyId}: the vault's value doesn't match every published receipt. A rotation may have stopped. Restore the latest .keypin/ and rerun ${due}. If the record was lost, check the vault value, run ${publish}, then ${due} and commit .keypin/. Check the old key at the provider once nothing uses it.`;
}

export function inUseStop(
  { key, entry, envArgs, committed, deps, args }: Job,
  issuer: Issuer,
  receipts: readonly Receipt[],
  listed: boolean,
): string {
  const vault = vaultName(entry.ref, deps.vaults);
  const places = receipts.map((r) => `  ${r.destinationId}`).join("\n");
  const publish = terminalCommand(deps, "publish", [key.name, ...envArgs]);
  const rotate = terminalCommand(deps, "rotate", terminalArgs(args));
  const commit = committed ? " and commit .keypin/" : "";
  const fix = listed
    ? `Check that ${vault}'s value works, then publish it ${inTerminal(deps)}:\n  ${publish}\nOnce everything uses it, rotate there too${commit}:\n  ${rotate}`
    : `This secretspec.toml doesn't list them. Once nothing there uses the other value, run this ${inTerminal(deps)}${commit}:\n  ${rotate}`;
  return `Stopped: ${issuer.describe()} makes a new key by resetting the one ${vault} doesn't hold, and these last got another value than ${vault} holds, so they may still use it:\n${places}\n${fix}\nNothing was created.`;
}

export function otherWaits({ entry, deps }: Job, issuer: Issuer, other: Issued): string {
  const folder = dirname(other.mapFile);
  const there = { ...deps, self: { ...deps.self, folder } };
  const finish = commandLine(there, "rotate", [other.keyId, "--profile", other.environment]);
  const old = shown(issuer, other.old.id ?? "");
  const otherwise = issuer.createResetsOld
    ? `A new key made here resets ${old}, and anything that still uses it stops working.`
    : `If you rotate here instead, keypin won't revoke ${old}: delete it at ${issuer.dashboard()} once nothing uses it.`;
  return `${vaultName(entry.ref, deps.vaults)} holds key ${shown(issuer, other.id)}, which keypin created from ${folder}. The key it replaced, ${old}, still waits there for approval. Once nothing uses it, finish that rotation in a terminal:\n  ${finish}\n${otherwise}`;
}

export function saveIdRow({ deps }: Job, pair: Pair): PlanRow {
  return row(
    "~",
    vaultName(pair.entry.ref, deps.vaults),
    `save its ID to ${formatReference(pair.entry.ref, deps.vaults)}, rotated today`,
  );
}

export function writeRows(job: Job, steps: PlanStep[], pairSteps: PlanStep[]): PlanRow[] {
  const { key, pair, deps } = job;
  if (!pair) return publishRows(steps, job.label, deps.destinations);
  const kinds = deps.destinations;
  const place = (step: PlanStep) => placeId(step.target, kinds);
  const both = steps.flatMap((step) => [
    { step, name: key.name },
    ...pairSteps
      .filter((p) => place(p) === place(step))
      .map((p) => ({ step: { ...p, target: step.target }, name: pair.key.name })),
  ]);
  const rows = publishRows(
    both.map((b) => b.step),
    job.label,
    kinds,
  );
  return rows.map((r, i) => ({ ...r, why: `${both[i]?.name ?? ""}: ${r.why}` }));
}

export function apartNote({ key, pair, deps, out }: Job, checked: Map<string, Checked>): void {
  if (!pair) return;
  const kinds = deps.destinations;
  const apart = pair.entry.publish.filter(
    (target) => !checked.get(destinationId(target, key.name, kinds))?.destination.writeMany,
  );
  if (!apart.length) return;
  const names = apart.map((target) => kindOf(kinds, target.to).named(target)).join(", ");
  out.line(
    `  ${out.dim(`${names} ${apart.length === 1 ? "gets" : "get"} ${key.name} and ${pair.key.name} one write after the other; a run that starts between them reads a mismatched pair. Pause new runs there until the rotation finishes.`)}`,
  );
}

export function heldSteps(job: Job, issuer: Issuer, id: string): string {
  const again = commandLine(job.deps, "rotate", withoutPlan(job.args));
  return `Once someone approves it, run this again to publish the new key and revoke the old one:\n  ${again}\nIf the change is rejected or cancelled, delete key ${shown(issuer, id)} at ${issuer.dashboard()}, then run this again.`;
}

export function reached({ entry, deps }: Job): string {
  const vault = vaultName(entry.ref, deps.vaults);
  const listed = entry.publish.length;
  if (!listed) return `the new key is in ${vault}.`;
  return `the new key is in ${vault} and the ${listed === 1 ? "destination" : `${listed} destinations`} in secretspec.toml.`;
}

function writtenTo(committed: RotationFile | null, keyId: string, environment: string): string[] {
  return (committed?.published ?? [])
    .filter((write) => write.key === keyId && write.environment === environment)
    .map((write) => write.destination);
}

function redeployNotes(deps: Deps, entry: EnvEntry, written: readonly string[]): string[] {
  const kinds = [
    ...entry.publish.map((target) => target.to),
    ...written.map((id) => id.split(":")[0]),
  ];
  const notes = kinds.flatMap(
    (to) => deps.destinations.find((kind) => kind.kind === to)?.revokeNote ?? [],
  );
  return [...new Set(notes)].map(sentence);
}

export function revokeNotes(
  { key, owner, entry, committed, deps, out }: Job,
  removed: readonly RemovedDestination[],
): void {
  const written = [
    ...writtenTo(committed, key.name, owner.environment),
    ...removed.map((r) => r.destinationId),
  ];
  for (const note of redeployNotes(deps, entry, written)) out.line(note);
}

export function oldStays({ out }: Job, issuer: Issuer, issued: Issued): void {
  const { old } = issued;
  if (old.id === null || old.revoked) return;
  out.line(
    out.dim(
      `\nkeypin didn't revoke key ${shown(issuer, old.id)}, the one key ${shown(issuer, issued.id)} replaced. If nothing uses it, delete it at ${issuer.dashboard()}.`,
    ),
  );
}

export function abandonedNote(
  old: Issued,
  issuer: Issuer,
  spec: IssuerSpec,
  vault: string,
): string | null {
  if (old.issuer !== spec.kind)
    return `keypin created key ${old.id} at ${old.issuer} on ${old.at}, before this key's issuer became ${issuer.describe()}. If nothing uses it, delete it at ${old.issuer}, not ${issuer.describe()}.`;
  if (!issuer.revoke) return null;
  return `keypin created key ${shown(issuer, old.id)} at ${issuer.describe()} on ${old.at}, but ${vault} doesn't hold it. If nothing uses it, delete it at ${issuer.dashboard()}.`;
}

export function revokeWhen(job: Job, interactive: string): string {
  return job.due && !job.deps.isTerminal ? "after approval" : interactive;
}

export function revokeRow(
  issuer: Issuer,
  old: string | null,
  when: string,
  detail?: string,
): PlanRow {
  return old === null
    ? row("-", issuer.describe(), "the old key stays: keypin doesn't know its ID")
    : row("-", issuer.describe(), `revoke the old key ${shown(issuer, old)}, ${when}`, detail);
}

export function revokeRefused(issuer: Issuer, id: string, reason: string): string {
  return `Stopped: keypin won't revoke key ${shown(issuer, id)}: ${reason}. Nothing was revoked. ${ROTATION_FILE} names this key: check who changed it.`;
}

export function shown(issuer: Issuer, id: string): string {
  return issuer.label?.(id) ?? id;
}

export function row(sign: PlanRow["sign"], place: string, why: string, detail?: string): PlanRow {
  return { sign, place, why, approval: false, detail: detail ?? null };
}
