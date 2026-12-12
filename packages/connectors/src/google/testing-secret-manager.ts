import { type Fetch, isRecord, objectField, parseObject } from "@keypin/core";
import { TOKEN_URL } from "./auth";
import type { RunGcloud } from "./gcloud";
import { refuse, reply, token } from "./testing-auth";

const TOKEN_INFO = "https://oauth2.googleapis.com/tokeninfo";
const SECRET =
  /^\/v1\/projects\/([^/]+)\/secrets(?:\/([^/:]+))?(:addVersion|:testIamPermissions)?$/;

export interface FakeGcloud {
  login: "signed in" | "not logged in" | "missing" | "hangs" | "broken";
  token: string;
  email: string | null;
  account: string | null;
}

export function fakeGcloud(gcloud: FakeGcloud): RunGcloud & { calls: string[] } {
  const calls: string[] = [];
  const ran = (ok: boolean, stdout: string, stderr = "") => ({
    ok,
    missing: false,
    timedOut: false,
    stdout,
    stderr,
  });
  const run = async (args: readonly string[]) => {
    const command = args.join(" ");
    calls.push(command);
    if (gcloud.login === "missing") return { ...ran(false, ""), missing: true };
    if (gcloud.login === "hangs") return { ...ran(false, ""), timedOut: true };
    if (gcloud.login === "broken") return ran(false, "", "ERROR: gcloud crashed");
    if (gcloud.login === "not logged in")
      return ran(
        false,
        "",
        `ERROR: (gcloud.${args.slice(0, 2).join(".")}) You do not currently have an active account selected.\nPlease run:\n\n  $ gcloud auth login\n`,
      );
    if (command === "auth print-access-token") return ran(true, `${gcloud.token}\n`);
    if (command === "config get-value account")
      return gcloud.account ? ran(true, `${gcloud.account}\n`) : ran(true, "", "(unset)\n");
    return ran(false, "", `ERROR: unknown command ${command}`);
  };
  return Object.assign(run, { calls });
}

export interface FakeSecretManager {
  serviceAccount: string;
  privateKey: string;
  gcloud?: FakeGcloud;
  projects: Record<string, { number: string; secrets: Record<string, string[]> }>;
  canRead?: boolean;
  canCreate?: boolean;
  canAdd?: boolean;
  apiDisabled?: boolean;
  policy?: string;
  failWrites?: boolean;
}

export function secretManagerFetch(fake: FakeSecretManager) {
  const issued = new Set<string>(fake.gcloud ? [fake.gcloud.token] : []);
  const effects: string[] = [];
  const denied = (permission: string) =>
    refuse(403, "PERMISSION_DENIED", `Permission '${permission}' denied (or it may not exist).`);

  const fetch: Fetch = async (url, init) => {
    const { pathname, hostname } = new URL(url);
    if (url === TOKEN_URL) return token(fake, init.body, issued);
    const bearer = (init.headers.Authorization ?? "").replace(/^Bearer /, "");
    if (url === TOKEN_INFO) {
      if (!issued.has(bearer)) return reply(400, { error: "invalid_token" });
      const email = fake.gcloud?.email;
      return reply(200, {
        scope: "https://www.googleapis.com/auth/cloud-platform",
        expires_in: "3599",
        ...(email ? { email, email_verified: "true" } : {}),
      });
    }
    if (hostname !== "secretmanager.googleapis.com") return refuse(404, "NOT_FOUND", "no route");
    if (!issued.has(bearer)) return refuse(401, "UNAUTHENTICATED", "Invalid token");
    if (fake.apiDisabled)
      return refuse(403, "PERMISSION_DENIED", "Secret Manager API has not been used", [
        { reason: "SERVICE_DISABLED", metadata: { consumer: "projects/481537286014" } },
      ]);
    const [, projectId = "", secretId, verb] = SECRET.exec(pathname) ?? [];
    const project = fake.projects[decodeURIComponent(projectId)];
    if (!project) return denied("secretmanager.secrets.get");
    const name = decodeURIComponent(secretId ?? new URL(url).searchParams.get("secretId") ?? "");
    const versions = project.secrets[name];
    const full = `projects/${project.number}/secrets/${name}`;

    if (init.method === "POST" && verb === ":testIamPermissions") {
      const asked = parseObject(init.body ?? "").permissions;
      const held = versions && fake.canAdd !== false ? ["secretmanager.versions.add"] : [];
      const permissions = Array.isArray(asked) ? held.filter((p) => asked.includes(p)) : [];
      return reply(200, permissions.length ? { permissions } : {});
    }
    if (init.method === "GET" && secretId) {
      if (fake.canRead === false) return denied("secretmanager.secrets.get");
      if (!versions) return refuse(404, "NOT_FOUND", `Secret [${full}] not found.`);
      return reply(200, { name: full, replication: { automatic: {} } });
    }
    if (init.method === "POST" && !secretId) {
      if (fake.canCreate === false) return denied("secretmanager.secrets.create");
      if (fake.policy)
        return refuse(400, "FAILED_PRECONDITION", "Constraint violated", [
          {
            "@type": "type.googleapis.com/google.rpc.PreconditionFailure",
            violations: [{ type: fake.policy, subject: `projects/${project.number}` }],
          },
        ]);
      if (versions) return refuse(409, "ALREADY_EXISTS", `Secret [${full}] already exists.`);
      const sent = parseObject(init.body ?? "");
      if (!isRecord(objectField(sent, "replication").automatic))
        return refuse(400, "INVALID_ARGUMENT", "replication is required");
      project.secrets[name] = [];
      effects.push(`google create ${projectId}/${name}`);
      return reply(200, { name: full, replication: { automatic: {} } });
    }
    if (init.method === "POST" && verb === ":addVersion") {
      if (fake.canAdd === false) return denied("secretmanager.versions.add");
      if (!versions) return refuse(404, "NOT_FOUND", `Secret [${full}] not found.`);
      const data = objectField(parseObject(init.body ?? ""), "payload").data;
      const value = typeof data === "string" ? Buffer.from(data, "base64").toString("utf8") : "";
      if (fake.failWrites)
        return refuse(400, "INVALID_ARGUMENT", `payload ${value} (${String(data)}) is invalid`);
      versions.push(value);
      effects.push(`google add version ${projectId}/${name}`);
      return reply(200, { name: `${full}/versions/${versions.length}`, state: "ENABLED" });
    }
    return refuse(405, "METHOD_NOT_ALLOWED", "Method not allowed");
  };

  return {
    fetch,
    effects,
    latest: (project: string, secret: string) => fake.projects[project]?.secrets[secret]?.at(-1),
  };
}
