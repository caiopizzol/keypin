import type { DestinationKind, TokenHost, TokenPublisher } from "@keypin/core";
import { ConvexEnvDestination, INVALIDATES } from "./convex";
import { convexDeploymentRules, type ConvexTarget } from "./rules";
import { convexSignIn, TOKEN_VARIABLE } from "./token";

export const convexDeployment: DestinationKind<ConvexTarget, TokenPublisher, TokenHost> = {
  ...convexDeploymentRules,
  where: ({ account }) => `the Convex deployment ${account}`,
  login: () => `the deploy key in ${TOKEN_VARIABLE}`,
  ...convexSignIn.kind,
  writeNote: INVALIDATES,
  connect: ({ url }, { signInEnv }) =>
    new ConvexEnvDestination({ url, key: () => convexSignIn.token(signInEnv) }),
};
