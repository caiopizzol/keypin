import type { DestinationKind, TokenHost, TokenPublisher } from "@keypin/core";
import { NetlifyEnvDestination, REBUILD } from "./netlify";
import { type NetlifyTarget, netlifyProjectRules } from "./rules";
import { netlifySignIn, TOKEN_VARIABLE } from "./token";

export const netlifyProject: DestinationKind<NetlifyTarget, TokenPublisher, TokenHost> = {
  ...netlifyProjectRules,
  where: ({ project, context }) => `the Netlify project ${project} (${context})`,
  login: () => `the token in ${TOKEN_VARIABLE}`,
  ...netlifySignIn.kind,
  writeNote: REBUILD,
  revokeNote: REBUILD,
  connect: ({ account, project, context }, { signInEnv }) =>
    new NetlifyEnvDestination({
      team: account,
      project,
      context,
      token: () => netlifySignIn.token(signInEnv),
    }),
};
