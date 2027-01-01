import type { DestinationKind, TokenHost, TokenPublisher } from "@keypin/core";
import { type VercelTarget, vercelProjectRules } from "./rules";
import { vercelSignIn, TOKEN_VARIABLE } from "./token";
import { REDEPLOY, VercelEnvDestination } from "./vercel";

export const vercelProject: DestinationKind<VercelTarget, TokenPublisher, TokenHost> = {
  ...vercelProjectRules,
  where: ({ project, environment }) => `the Vercel project ${project} (${environment})`,
  login: () => `the token in ${TOKEN_VARIABLE}`,
  ...vercelSignIn.kind,
  writeNote: REDEPLOY,
  revokeNote: REDEPLOY,
  connect: ({ account, project, environment }, { signInEnv }) =>
    new VercelEnvDestination({
      team: account,
      project,
      environment,
      token: () => vercelSignIn.token(signInEnv),
    }),
};
