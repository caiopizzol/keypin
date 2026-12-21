import { readAdoption } from "./adoption";
import { isRecord } from "./record";
import type { RotationFile, CommittedWrite } from "./rotation-file";
import { isProof } from "./state";

const isText = (value: unknown): value is string => typeof value === "string";

export function readIssued(value: unknown): RotationFile["issued"][number] | null {
  if (!isRecord(value) || !isRecord(value.old)) return null;
  const { key, environment, issuer, id, generation, at, held, unsaved, proof } = value;
  const { id: oldId, generation: oldGeneration, revoked } = value.old;
  if (!isText(key) || !isText(environment) || !isText(issuer) || !isText(id)) return null;
  if (!isText(generation) || !isText(at) || !isText(oldGeneration)) return null;
  if (!(oldId === null || isText(oldId)) || typeof revoked !== "boolean") return null;
  if ((held !== undefined && held !== true) || (unsaved !== undefined && unsaved !== true))
    return null;
  if (proof !== undefined && !isProof(proof)) return null;
  const old = { id: oldId, generation: oldGeneration, revoked };
  const adopted = readAdoption(value.adopted);
  if (value.adopted !== undefined && !adopted) return null;
  const flags = {
    ...(adopted ? { adopted } : {}),
    ...(held ? { held: true as const } : {}),
    ...(unsaved ? { unsaved: true as const } : {}),
    ...(proof === undefined ? {} : { proof: { new: proof.new, old: proof.old } }),
  };
  return { key, environment, issuer, id, generation, at, old, ...flags };
}

export function readWrite(value: unknown): CommittedWrite | null {
  if (!isRecord(value)) return null;
  const { key, environment, destination, account, generation, at, approved } = value;
  if (!isText(key) || !isText(environment) || !isText(destination) || !isText(account)) return null;
  if (!isText(generation) || !isText(at) || !isText(approved)) return null;
  return { key, environment, destination, account, generation, at, approved };
}
