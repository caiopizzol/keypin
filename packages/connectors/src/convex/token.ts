import { tokenSignIn } from "@keypin/core";

export const TOKEN_VARIABLE = "KEYPIN_CONVEX_DEPLOY_KEY";
export const SETTINGS_PAGE = "https://dashboard.convex.dev/deployment/settings";
export const PERMISSION = "deployment:env:write";

export const convexSignIn = tokenSignIn({
  name: "Convex",
  variable: TOKEN_VARIABLE,
  ambient: ["CONVEX_DEPLOY_KEY"],
  needs: `a Convex deploy key with ${PERMISSION} (${SETTINGS_PAGE})`,
  create: `Generate a deploy key with ${PERMISSION} in the deployment's settings (${SETTINGS_PAGE})`,
  login: "npx convex",
});

type KeyKind =
  | { kind: "deployment"; type: string; name: string }
  | { kind: "admin"; name: string }
  | { kind: "project" }
  | { kind: "preview" }
  | { kind: "unknown" };

const TYPES = ["dev", "prod", "preview", "custom"];

export function keyKind(key: string): KeyKind {
  const bar = key.indexOf("|");
  if (bar < 1 || bar === key.length - 1) return { kind: "unknown" };
  const parts = key.slice(0, bar).split(":");
  const [first = "", second = ""] = parts;
  if (parts.length === 1) return { kind: "admin", name: first };
  if (first === "project") return { kind: "project" };
  if (first === "preview" && parts.length === 3) return { kind: "preview" };
  if (parts.length === 2 && TYPES.includes(first) && second)
    return { kind: "deployment", type: first, name: second };
  return { kind: "unknown" };
}
