import { tokenSignIn } from "@keypin/core";

export const TOKEN_VARIABLE = "KEYPIN_RAILWAY_TOKEN";
export const TOKENS_PAGE = "https://railway.com/account/tokens";

export const railwaySignIn = tokenSignIn({
  name: "Railway",
  variable: TOKEN_VARIABLE,
  ambient: ["RAILWAY_TOKEN", "RAILWAY_API_TOKEN"],
  needs: `a Railway token (${TOKENS_PAGE})`,
  create: `Create a workspace or account token at ${TOKENS_PAGE}, or a project token for the environment in the project's settings,`,
  login: "railway",
});
