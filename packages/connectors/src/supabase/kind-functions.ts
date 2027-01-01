import type { DestinationKind, TokenHost, TokenPublisher } from "@keypin/core";
import { LIVE, SupabaseSecretsDestination } from "./functions";
import { supabaseFunctionsRules, type SupabaseFunctionsTarget } from "./rules";
import { supabaseSignIn, TOKEN_VARIABLE } from "./token";

export const supabaseFunctions: DestinationKind<
  SupabaseFunctionsTarget,
  TokenPublisher,
  TokenHost
> = {
  ...supabaseFunctionsRules,
  where: ({ account }) => `the Supabase project ${account}`,
  login: () => `the token in ${TOKEN_VARIABLE}`,
  ...supabaseSignIn.kind,
  writeNote: LIVE,
  connect: ({ account }, { signInEnv }) =>
    new SupabaseSecretsDestination({
      projectRef: account,
      token: () => supabaseSignIn.token(signInEnv),
    }),
};
