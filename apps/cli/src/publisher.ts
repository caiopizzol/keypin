import { type PublishTarget, signInVariables } from "@keypin/core";
import type { Deps, Publisher } from "./deps";

export async function publisherFor(
  targets: readonly PublishTarget[],
  deps: Deps,
  folder = deps.cwd,
  refreshLogins = true,
): Promise<Publisher> {
  let publisher: Publisher = {
    githubLogin: null,
    workerSignIn: null,
    signInEnv: deps.env,
    refreshLogins,
    signInVariables: signInVariables([...deps.vaults, ...deps.destinations]),
  };
  for (const kind of deps.destinations) {
    if (!kind.publisher || !targets.some((target) => target.to === kind.kind)) continue;
    publisher = { ...publisher, ...(await kind.publisher(deps, folder)), refreshLogins };
  }
  return publisher;
}
