import { tokenSignIn } from "@keypin/core";

export const TOKEN_VARIABLE = "KEYPIN_VERCEL_TOKEN";
export const TOKENS_PAGE = "https://vercel.com/account/tokens";

export const vercelSignIn = tokenSignIn({
  name: "Vercel",
  variable: TOKEN_VARIABLE,
  ambient: ["VERCEL_TOKEN"],
  needs: `a Vercel token (${TOKENS_PAGE})`,
  create: `Create a token at ${TOKENS_PAGE} for the project's team`,
  login: "vercel",
});
