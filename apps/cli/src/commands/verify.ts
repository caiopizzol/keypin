import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import {
  adoptionFor,
  generationOf,
  isCheckName,
  loadRotationFile,
  proves,
  publishEnvironment,
  rotates,
  rotationRecord,
  Secret,
} from "@keypin/core";
import { type Deps, UsageError } from "../deps";
import { findMap, pickEnvironment, ROTATION_FILE } from "../project";
import { locked } from "../publishing";

export async function verify(args: string[], deps: Deps): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    options: {
      profile: { type: "string" },
      check: { type: "string", default: "workload" },
    },
    allowPositionals: true,
  });
  const [keyId, ...extra] = positionals;
  if (keyId === undefined || extra.length)
    throw new UsageError("keypin verify takes one variable name");
  const check = values.check;
  if (!isCheckName(check)) throw new UsageError("--check needs a name such as mailer");
  const map = await findMap(deps);
  const environment = pickEnvironment(map, values.profile, publishEnvironment(map));
  const entry = rotates(map, keyId, environment);
  if (!entry) throw new Error("pass the variable name of a single rotating key in this profile");
  const value = deps.env[keyId];
  if (!value) throw new Error(`the environment has no value for ${keyId}`);
  const secret = new Secret(value);
  if (check.includes(value)) throw new UsageError("--check takes a name, never a key value");

  return locked(deps, async () => {
    const path = join(dirname(map.file), ROTATION_FILE);
    const before = await deps.files.read(path);
    if (!before) throw new Error(`restore the latest ${ROTATION_FILE} before verifying`);
    const file = await loadRotationFile({ ...deps.files, read: async () => before }, path);
    const issued = file?.issued.find((i) => i.key === keyId && i.environment === environment);
    if (!file || !issued || issued.issuer !== entry.issuer?.kind)
      throw new Error(`no matching rotation for ${keyId} (${environment}) in ${ROTATION_FILE}`);
    if (issued.adopted && issued.adopted.check !== check)
      throw new Error(
        `${keyId} already has an adoption check named ${issued.adopted.check}; use that check name or start a new rotation`,
      );
    const record = rotationRecord(file, map, deps.destinations, keyId, environment);
    if (!record || record.unpublished.length || issued.held || issued.unsaved)
      throw new Error(`finish saving and publishing ${keyId} before verifying`);
    const current = { ...issued, keyId, mapFile: map.file };
    if (
      !issued.proof ||
      (await generationOf(secret)) !== issued.generation ||
      !(await proves(current, secret, "new"))
    )
      throw new Error(`${keyId} doesn't match the current rotation proof. Nothing was recorded.`);
    issued.adopted = await adoptionFor(secret, issued.proof.new, check, deps.now().toISOString());
    file.version = 2;
    if ((await deps.replaceFile(path, before, `${JSON.stringify(file, null, 2)}\n`)) !== "replaced")
      throw new Error(`${ROTATION_FILE} changed or is a symlink. Nothing was recorded.`);
    deps.stderr.write(`Recorded ${check} for ${keyId} (${environment}) in ${ROTATION_FILE}.\n`);
    return 0;
  });
}
