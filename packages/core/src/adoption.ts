import { isRecord } from "./record";
import { type Secret, signedBy } from "./secret";

export interface Adoption {
  check: string;
  at: string;
  proof: string;
}

export function isCheckName(name: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(name);
}

export function readAdoption(value: unknown): Adoption | null {
  if (!isRecord(value)) return null;
  const { check, at, proof } = value;
  if (typeof check !== "string" || !isCheckName(check)) return null;
  if (
    typeof at !== "string" ||
    !Number.isFinite(Date.parse(at)) ||
    new Date(at).toISOString() !== at
  )
    return null;
  if (typeof proof !== "string" || !/^[0-9a-f]{64}$/.test(proof)) return null;
  return { check, at, proof };
}

export async function adoptionFor(
  key: Secret,
  rotationProof: string,
  check: string,
  at: string,
): Promise<Adoption> {
  const text = JSON.stringify(["keypin adoption 1", rotationProof, check, at]);
  return { check, at, proof: await signedBy(key, text) };
}

export async function provesAdoption(
  key: Secret,
  rotationProof: string,
  adoption: Adoption,
): Promise<boolean> {
  const text = JSON.stringify(["keypin adoption 1", rotationProof, adoption.check, adoption.at]);
  return adoption.proof === (await signedBy(key, text));
}
