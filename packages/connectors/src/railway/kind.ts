import type { DestinationKind, TokenHost, TokenPublisher } from "@keypin/core";
import { RailwayVariablesDestination, REDEPLOY } from "./railway";
import { type RailwayTarget, railwayServiceRules } from "./rules";
import { railwaySignIn, TOKEN_VARIABLE } from "./token";

export const railwayService: DestinationKind<RailwayTarget, TokenPublisher, TokenHost> = {
  ...railwayServiceRules,
  where: ({ environment, service }) => `the Railway service ${service} (${environment})`,
  login: () => `the token in ${TOKEN_VARIABLE}`,
  ...railwaySignIn.kind,
  writeNote: REDEPLOY,
  revokeNote: REDEPLOY,
  connect: ({ account, environment, service }, { signInEnv }) =>
    new RailwayVariablesDestination({
      project: account,
      environment,
      service,
      token: () => railwaySignIn.token(signInEnv),
    }),
};
