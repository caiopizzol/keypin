import { tokenSignIn } from "@keypin/core";

export const TOKEN_VARIABLE = "KEYPIN_NETLIFY_TOKEN";
export const TOKENS_PAGE = "https://app.netlify.com/user/applications#personal-access-tokens";

export const netlifySignIn = tokenSignIn({
  name: "Netlify",
  variable: TOKEN_VARIABLE,
  ambient: ["NETLIFY_AUTH_TOKEN"],
  needs: `a Netlify personal access token (${TOKENS_PAGE})`,
  create: `Create a personal access token at ${TOKENS_PAGE}`,
  login: "netlify",
});
