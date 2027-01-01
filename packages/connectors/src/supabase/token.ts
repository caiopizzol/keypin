import { tokenSignIn } from "@keypin/core";
import { TOKENS } from "./api";

export const TOKEN_VARIABLE = "KEYPIN_SUPABASE_ACCESS_TOKEN";

export const supabaseSignIn = tokenSignIn({
  name: "Supabase",
  variable: TOKEN_VARIABLE,
  ambient: ["SUPABASE_ACCESS_TOKEN"],
  needs: `a Supabase personal access token (${TOKENS})`,
  create: `Create a personal access token at ${TOKENS} with Edge Function Secrets Read-write on the project`,
  login: "supabase",
});
