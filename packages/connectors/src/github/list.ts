import { type Fetch, isRecord, type RepoRead, type StoreRead } from "@keypin/core";
import { secretsPath } from "./github";
import { ssoFix } from "./refusal";

const API = "https://api.github.com";
const REPO = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

export async function listRepoSecrets(options: {
  repo: string;
  environment?: string;
  organization?: boolean;
  token: () => Promise<string>;
  fetch?: Fetch;
}): Promise<RepoRead> {
  if (!REPO.test(options.repo))
    return {
      ok: false,
      reason: `"${options.repo}" isn't a GitHub repository in the form owner/name`,
    };
  const fetch = options.fetch ?? globalThis.fetch;
  let token: string;
  try {
    token = await options.token();
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "no GitHub token" };
  }
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  let moved = false;
  const read = await readPages(options, async (path) => {
    const response = await fetch(`${API}${path}`, { method: "GET", headers });
    moved ||= response.redirected;
    return response;
  });
  const repo = moved ? await currentName(fetch, options.repo, headers) : null;
  return repo === null ? read : { ...read, repo };
}

async function readPages(
  options: { repo: string; environment?: string; organization?: boolean },
  get: (path: string) => Promise<Response>,
): Promise<StoreRead> {
  const secrets: { name: string; updatedAt: string | null }[] = [];
  for (let page = 1; ; page++) {
    const scope = options.organization
      ? `/repos/${options.repo}/actions/organization-secrets`
      : secretsPath(options.repo, options.environment);
    const response = await get(`${scope}?per_page=100&page=${page}`);
    if (options.organization && page === 1 && response.status === 422) {
      await response.body?.cancel();
      return { ok: true, secrets: [] };
    }
    if (response.status !== 200) {
      await response.body?.cancel();
      const [owner = ""] = options.repo.split("/");
      const sso =
        response.status === 403 || response.status === 404 ? ssoFix(response.headers, owner) : null;
      if (sso !== null)
        return {
          ok: false,
          reason: `HTTP ${response.status}: the gh token isn't authorized for SAML SSO in ${owner}; ${sso}`,
        };
      return {
        ok: false,
        reason: options.organization
          ? orgRefusal(response.status, options.repo)
          : refusal(response.status, options.repo, options.environment),
      };
    }
    const body: unknown = await response.json().catch(() => null);
    const list = isRecord(body) && Array.isArray(body.secrets) ? body.secrets : null;
    if (!list) return { ok: false, reason: "GitHub's secrets response has no secrets list" };
    for (const secret of list) {
      if (!isRecord(secret) || typeof secret.name !== "string") continue;
      secrets.push({
        name: secret.name,
        updatedAt: typeof secret.updated_at === "string" ? secret.updated_at : null,
      });
    }
    const total = isRecord(body) && typeof body.total_count === "number" ? body.total_count : 0;
    if (list.length < 100 || secrets.length >= total) return { ok: true, secrets };
  }
}

async function currentName(
  fetch: Fetch,
  repo: string,
  headers: Record<string, string>,
): Promise<string | null> {
  try {
    const response = await fetch(`${API}/repos/${repo}`, { method: "GET", headers });
    const body: unknown = await response.json().catch(() => null);
    const name = isRecord(body) ? body.full_name : null;
    return response.status === 200 && typeof name === "string" && REPO.test(name) ? name : null;
  } catch {
    return null;
  }
}

function refusal(status: number, repo: string, environment: string | undefined): string {
  if (status === 404)
    return environment === undefined
      ? `HTTP 404: the login can't see ${repo}, or isn't a collaborator on it`
      : `HTTP 404: ${repo} has no environment named ${environment}, or the login can't see it`;
  if (status === 403) return `HTTP 403: the login isn't allowed to list ${repo}'s secrets`;
  if (status === 401) return "HTTP 401: the gh login's token was refused";
  return `GitHub returned HTTP ${status}`;
}

function orgRefusal(status: number, repo: string): string {
  if (status === 403 || status === 404)
    return `HTTP ${status}: the login isn't allowed to list the organization secrets shared with ${repo}`;
  if (status === 401) return "HTTP 401: the gh login's token was refused";
  return `GitHub returned HTTP ${status}`;
}
