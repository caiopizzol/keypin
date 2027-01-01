import { tokenSignIn } from "@keypin/core";

export const TOKEN_VARIABLE = "KEYPIN_FLY_API_TOKEN";
export const TOKENS_PAGE = "https://fly.io/tokens";

export const flySignIn = tokenSignIn({
  name: "Fly.io",
  variable: TOKEN_VARIABLE,
  ambient: ["FLY_API_TOKEN", "FLY_ACCESS_TOKEN"],
  needs: `a Fly.io deploy or org token (${TOKENS_PAGE})`,
  create: `Create a deploy token for the app with fly tokens create deploy -a <app>, or an org token with fly tokens create org (${TOKENS_PAGE}),`,
  login: "fly",
});
