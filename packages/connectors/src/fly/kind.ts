import type { DestinationKind, TokenHost, TokenPublisher } from "@keypin/core";
import { FlySecretsDestination, STAGED } from "./fly";
import { flyAppRules, type FlyTarget } from "./rules";
import { flySignIn, TOKEN_VARIABLE } from "./token";

export const flyApp: DestinationKind<FlyTarget, TokenPublisher, TokenHost> = {
  ...flyAppRules,
  where: ({ app }) => `the Fly.io app ${app}`,
  login: () => `the token in ${TOKEN_VARIABLE}`,
  ...flySignIn.kind,
  writeNote: STAGED,
  revokeNote: STAGED,
  connect: ({ app, org }, { signInEnv }) =>
    new FlySecretsDestination({ app, org, token: () => flySignIn.token(signInEnv) }),
};
