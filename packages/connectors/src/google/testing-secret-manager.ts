import { type Fetch, isRecord, objectField, parseObject } from "@keypin/core";
import { TOKEN_URL } from "./auth";
import { refuse, reply, token } from "./testing-auth";

export const FAKE_OIDC_URL = "https://oidc.acme.test/token";
const STS = "https://sts.googleapis.com/v1/token";
const IMPERSONATE = /^\/v1\/projects\/-\/serviceAccounts\/([^/:]+):generateAccessToken$/;
const SECRET = /^\/v1\/projects\/([^/]+)\/secrets(?:\/([^/:]+))?(:addVersion)?$/;

export interface FakeFederation {
  audience: string;
  subjectToken: string;
  requestToken: string;
  impersonate: string | null;
  canImpersonate?: boolean;
}

export interface FakeSecretManager {
  serviceAccount: string;
  privateKey: string;
  federation?: FakeFederation;
  projects: Record<string, { number: string; secrets: Record<string, string[]> }>;
  canRead?: boolean;
  canCreate?: boolean;
  canAdd?: boolean;
  apiDisabled?: boolean;
  policy?: string;
  failWrites?: boolean;
}

export function secretManagerFetch(fake: FakeSecretManager) {
  const issued = new Set<string>();
  const federated = new Set<string>();
  const effects: string[] = [];
  const denied = (permission: string) =>
    refuse(403, "PERMISSION_DENIED", `Permission '${permission}' denied (or it may not exist).`);

  const fetch: Fetch = async (url, init) => {
    const { pathname, hostname } = new URL(url);
    if (url === TOKEN_URL) return token(fake, init.body, issued);
    const federation = fake.federation;
    if (url.startsWith(FAKE_OIDC_URL)) {
      if (!federation || init.headers.Authorization !== `Bearer ${federation.requestToken}`)
        return reply(401, { message: "Unauthorized" });
      return reply(200, { value: federation.subjectToken });
    }
    if (url === STS) {
      const form = new URLSearchParams(init.body ?? "");
      if (
        !federation ||
        form.get("grant_type") !== "urn:ietf:params:oauth:grant-type:token-exchange" ||
        form.get("audience") !== federation.audience ||
        form.get("subject_token") !== federation.subjectToken
      )
        return reply(400, {
          error: "invalid_grant",
          error_description: `The audience in ID Token does not match the expected audience. Token ${form.get("subject_token") ?? ""}`,
        });
      const value = `sts-federated-${issued.size + 1}`;
      (federation.impersonate ? federated : issued).add(value);
      return reply(200, { access_token: value, token_type: "Bearer", expires_in: 3599 });
    }
    const bearer = (init.headers.Authorization ?? "").replace(/^Bearer /, "");
    const [, email] = IMPERSONATE.exec(pathname) ?? [];
    if (hostname === "iamcredentials.googleapis.com" && email) {
      if (!federated.has(bearer)) return refuse(401, "UNAUTHENTICATED", "Invalid token");
      if (
        decodeURIComponent(email) !== federation?.impersonate ||
        federation.canImpersonate === false
      )
        return denied("iam.serviceAccounts.getAccessToken");
      const value = `ya29.impersonated-${issued.size + 1}`;
      issued.add(value);
      return reply(200, { accessToken: value, expireTime: "2099-01-01T00:00:00Z" });
    }
    if (hostname !== "secretmanager.googleapis.com") return refuse(404, "NOT_FOUND", "no route");
    if (!issued.has(bearer)) return refuse(401, "UNAUTHENTICATED", "Invalid token");
    if (fake.apiDisabled)
      return refuse(403, "PERMISSION_DENIED", "Secret Manager API has not been used", [
        { reason: "SERVICE_DISABLED", metadata: { consumer: "projects/481537286014" } },
      ]);
    const [, projectId = "", secretId, addVersion] = SECRET.exec(pathname) ?? [];
    const project = fake.projects[decodeURIComponent(projectId)];
    if (!project) return denied("secretmanager.secrets.get");
    const name = decodeURIComponent(secretId ?? new URL(url).searchParams.get("secretId") ?? "");
    const versions = project.secrets[name];
    const full = `projects/${project.number}/secrets/${name}`;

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
    if (init.method === "POST" && addVersion) {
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
