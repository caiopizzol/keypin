import { expect, test } from "vite-plus/test";
import { recording } from "../recording";
import { type Drive, drive } from "./drive";
import { TWILIO_ACCOUNT } from "./scenarios";

const SLOW = 30_000;

const MASKS: [RegExp, string][] = [
  [/ {2}\d+\.\ds$/gm, "  <time>"],
  [/(saved, rotated )\d{4}-\d{2}-\d{2}/g, "$1<date>"],
  [/(-prod-)[0-9a-f]{6}\b/g, "$1<random>"],
  [
    /(app service account|GOOGLE_APPLICATION_CREDENTIALS) \(\d{4} chars\)/g,
    "$1 (<key file> chars)",
  ],
  [/(expires_on )\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/g, "$1<date>"],
];
const masked = (text: string) =>
  MASKS.reduce((left, [pattern, name]) => left.replace(pattern, name), text).replaceAll(
    TWILIO_ACCOUNT,
    "<account SID>",
  );

async function rotated(scenario: string, key: string, ...answers: string[]): Promise<Drive> {
  const args = ["rotate", key];
  const result = await drive({ scenario, args, answers });
  expect(result.exit, result.screen).toBe(0);
  expect(result.leaks).toEqual([]);
  expect(result.overlong).toEqual([]);
  await expect(
    recording({
      args,
      exit: result.exit,
      given: { scenario, answers },
      calls: { "that change outside services": result.effects.map(masked) },
      screen: masked(result.screen),
    }),
  ).toMatchFileSnapshot(`../recordings/rotations/${scenario}.txt`);
  return result;
}

test.each([
  [
    "a key whose ID is another key: saves the secret then the ID, writes both to each destination, and warns about the gap",
    "paired",
    "API_SECRET",
  ],
  [
    "AWS: replaces an IAM user's access key and its ID together, then deactivates and deletes the old key after a second y",
    "aws",
    "AWS_SECRET_ACCESS_KEY",
  ],
  [
    "Twilio: replaces an API key and its SID together with the old key's permissions, then deletes the old key after a second y",
    "twilio",
    "TWILIO_API_SECRET",
  ],
  [
    "MongoDB Atlas: creates a second user with the same roles, publishes its URL, then deletes the old user after a second y",
    "atlas",
    "MONGODB_URI",
  ],
  [
    "SendGrid: makes a key with the old key's scopes, publishes it, then deletes the old key after a second y",
    "sendgrid",
    "SENDGRID_API_KEY",
  ],
  [
    "creates at Resend, saves, publishes, then revokes the old key after a second y",
    "resend",
    "RESEND_API_KEY",
  ],
  [
    "Neon: resets the idle role, publishes its URL, then resets the old role after a second y",
    "neon",
    "DATABASE_URL",
  ],
  [
    "Supabase: creates a secret key, saves and publishes it, then deletes the old one after a second y",
    "supabase",
    "SUPABASE_SECRET_KEY",
  ],
  [
    "Cloudflare: copies the vault token's policies, IP filter and lifetime, publishes it, then deletes the old token after a second y",
    "cloudflare",
    "CLOUDFLARE_API_TOKEN",
  ],
  [
    "Cloudflare R2: proves the vault's pair at R2, saves and publishes the new token's ID and hash, then deletes the old token after a second y",
    "cloudflare-r2",
    "R2_SECRET_ACCESS_KEY",
  ],
  [
    "Google Cloud: copies the vault key's API targets and websites, publishes it, then deletes the old key after a second y",
    "google",
    "GOOGLE_MAPS_API_KEY",
  ],
  [
    "Google Cloud IAM: makes a service account key file, publishes it, then disables and deletes the old key after a second y",
    "google-iam",
    "GOOGLE_APPLICATION_CREDENTIALS",
  ],
  [
    "OpenAI: makes a key for the vault key's service account, publishes it, then deletes the old key after a second y",
    "openai",
    "OPENAI_API_KEY",
  ],
  [
    "OpenRouter: makes a key with the old key's limit, publishes it, then deletes the old key after a second y",
    "openrouter",
    "OPENROUTER_API_KEY",
  ],
  [
    "xAI: makes a key with the old key's ACLs and rate limits, waits for every cluster, publishes it, then deletes the old key after a second y",
    "xai",
    "XAI_API_KEY",
  ],
  [
    "ElevenLabs: makes a key for the same service account, publishes it, then deletes the old key after a second y",
    "elevenlabs",
    "ELEVENLABS_API_KEY",
  ],
])(
  "%s",
  async (_, scenario, key) => {
    await rotated(scenario, key, "y", "y");
  },
  SLOW,
);

test(
  "with a service account, rotate creates the key, saves it to 1Password, publishes and revokes",
  async () => {
    const result = await rotated("resend-service-account", "RESEND_API_KEY", "y", "y");
    expect(result.raw).not.toContain("approve keypin");
  },
  SLOW,
);

test(
  "random: makes a new value, says everyone signs in again, and has nothing to revoke",
  async () => {
    const result = await rotated("random", "AUTH_SECRET", "y");
    expect(result.screen).not.toContain("Revoke");
  },
  SLOW,
);

test(
  "a key keypin issued and someone deleted at Resend has nothing to revoke, and asks one y",
  async () => {
    const result = await rotated("resend-deleted", "RESEND_API_KEY", "y");
    expect(result.screen).not.toContain("Revoke the old key");
    const state: unknown = JSON.parse(result.files[".local/state/keypin/state.json"] ?? "{}");
    expect(state).toMatchObject({
      issued: [{ id: "re-new-1", old: { id: null, revoked: true } }],
    });
  },
  SLOW,
);
