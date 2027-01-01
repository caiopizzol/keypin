import {
  envFlag,
  type Issued,
  type Issuer,
  type ItemIds,
  messageOf,
  publishEnvironment,
  vaultName,
} from "@keypin/core";
import { lookUpIds } from "../../publishing";
import type { Job } from "./job";
import { behindVault, resetStop, shortLifetime } from "./messages";

export async function routineWrites(
  job: Job,
  approvals: (ids: readonly (ItemIds | null)[]) => readonly { approval: string }[],
  looked: ItemIds[] | undefined,
): Promise<boolean> {
  const { key, entry, pair, owner, map, deps, out } = job;
  let ids = looked;
  if (ids === undefined || pair) {
    try {
      ids = await lookUpIds(pair ? [entry.ref, pair.entry.ref] : [entry.ref], deps, out);
    } catch (error) {
      out.line(`Couldn't find the item: ${messageOf(error)}.`);
      return false;
    }
  }
  const needed = approvals(ids);
  if (!needed.length) return true;
  out.line("Needs approval:");
  for (const { approval: what } of needed) out.line(`  ${what}`);
  const env = envFlag(owner.environment, publishEnvironment(map));
  out.line(
    `A scheduled run would stop here. Publish ${key.name} from your laptop (keypin publish ${key.name}${env}), run keypin rotate --due${env} there, and commit .keypin/.`,
  );
  return false;
}

export function checkResult(
  job: Job,
  issuer: Issuer,
  found: {
    lifetimeDays: Parameters<typeof shortLifetime>[2];
    reset: Issued | null;
    migration: string | null;
    behind: boolean;
  },
): number {
  const { key, entry, owner, deps, out } = job;
  const { reset, migration } = found;
  const short = shortLifetime(job, issuer, found.lifetimeDays);
  const published = job.committed?.published.some(
    (p) => p.key === key.name && p.environment === owner.environment,
  );
  const behind = job.later === true && published === true && found.behind;
  if (short) out.line(`${out.mark(false)} ${short}`);
  if (reset)
    out.line(`\n${resetStop(deps, issuer, reset, vaultName(entry.ref, deps.vaults), job.args)}`);
  if (migration) out.line(`${out.mark(false)} ${migration}`);
  if (behind) out.line(`${out.mark(false)} ${behindVault(key.name, job.envArgs)}`);
  if (short || reset || migration || behind) return 1;
  out.line(
    `${out.mark(true)} ${key.name} (${owner.environment}) is ready for keypin rotate --due.`,
  );
  return 0;
}
