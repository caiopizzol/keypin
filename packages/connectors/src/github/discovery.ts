import { isAbsolute, join, relative } from "node:path";
import {
  type Discovered,
  type Discovery,
  type JobReader,
  messageOf,
  type ProjectReader,
} from "@keypin/core";
import { type SecretspecRun, usesSecrets, workflowRefs } from "./workflows";
import { needsOf } from "./discovery-needs";
import { githubOrigin } from "./discovery-origin";
import type { Repo, Workflow, WorkflowHost } from "./discovery-repo";

export type { WorkflowHost } from "./discovery-repo";

export const workflowDiscovery: Discovery<WorkflowHost> = {
  files: { key: "workflows", noun: "workflow" },
  async scan(project, host) {
    const top = (await host.git(project.root, ["rev-parse", "--show-toplevel"]))?.trim() || null;
    const { workflows, named } = await readWorkflows(project, top);
    const shared = !project.owns && workflows.length > 0 && (await sharesRepo(project, host, top));
    const notes = shared
      ? [
          "another project shares this repo, so check read every workflow; list the ones this project uses in [tool.keypin] scan_files",
        ]
      : [];
    return { finish: () => lookUp(project, host, top, workflows, { named, notes }) };
  },
  async readers(project, host, profile) {
    const top = (await host.git(project.root, ["rev-parse", "--show-toplevel"]))?.trim() || null;
    const root = top === null ? "" : relative(top, project.root);
    const placed = !root.startsWith("..") && !isAbsolute(root);
    const how = `secretspec run --profile ${profile}`;
    const found: JobReader[] = [];
    let origin: Promise<string | null> | undefined;
    const repo = () =>
      (origin ??= top
        ? githubOrigin(host, project.root).then((o) => (o && "repo" in o ? o.repo : null))
        : Promise.resolve(null));
    for (const workflow of (await readWorkflows(project, top)).workflows) {
      const folders: (string | null)[] = [];
      for (const run of workflow.refs.runs) {
        if (run.profile !== profile) continue;
        const folder = placed ? await repoFolder(run, repo) : null;
        if (folder !== false) folders.push(folder);
      }
      let here = false;
      for (const folder of folders)
        if (folder !== null && (await runsIn(project, root, folder))) here = true;
      if (here) found.push({ file: workflow.path, how });
      else if (folders.includes(null))
        found.push({ file: workflow.path, how: `${how}, from a folder keypin can't tell` });
    }
    return found;
  },
};

async function repoFolder(
  run: SecretspecRun,
  repo: () => Promise<string | null>,
): Promise<string | null | false> {
  const mine = [];
  const others: string[] = [];
  for (const checkout of run.checkouts) {
    if (checkout.repository !== null) {
      const name = checkout.repository.includes("${{") ? null : await repo();
      if (name === null) return null;
      if (checkout.repository.toLowerCase() !== name.toLowerCase()) {
        if (checkout.path) others.push(checkout.path);
        continue;
      }
    }
    mine.push(checkout);
  }
  const [only] = mine;
  if (run.folder === null || only === undefined) return run.folder;
  if (mine.length > 1 || only.path === null) return null;
  const folder = run.folder;
  const within = (path: string) => folder === path || folder.startsWith(`${path}/`);
  const nested = (path: string) => !only.path || path.startsWith(`${only.path}/`);
  if (others.some((path) => nested(path) && within(path))) return null;
  if (!only.path) return run.folder;
  if (run.folder === only.path) return "";
  return run.folder.startsWith(`${only.path}/`) ? run.folder.slice(only.path.length + 1) : false;
}

async function runsIn(project: ProjectReader, root: string, folder: string): Promise<boolean> {
  if (folder === root) return true;
  if (root && !folder.startsWith(`${root}/`)) return false;
  const below = (root ? folder.slice(root.length + 1) : folder).split("/");
  for (let depth = below.length; depth > 0; depth--)
    if ((await project.read(join(...below.slice(0, depth), "secretspec.toml"))) !== null)
      return false;
  return true;
}

async function sharesRepo(
  project: ProjectReader,
  host: WorkflowHost,
  top: string | null,
): Promise<boolean> {
  const folder = top === null ? "" : relative(top, project.root);
  if (top === null || !folder || folder.startsWith("..") || isAbsolute(folder)) return false;
  const listed = await host.git(top, [
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
    "--",
    ":(glob)**/secretspec.toml",
  ]);
  const own = `${folder}/secretspec.toml`;
  return (listed ?? "").split("\0").some((path) => path && path !== own);
}

const WORKFLOWS = ".github/workflows";

async function readWorkflows(
  project: ProjectReader,
  top: string | null,
): Promise<{ workflows: Workflow[]; named: Set<string> | null }> {
  const dir = join(top ?? project.root, WORKFLOWS);
  const listed = await project.list(dir);
  if (!listed.ok) {
    if (!listed.missing)
      project.unknown(
        "the secrets the workflows use",
        `${WORKFLOWS} couldn't be read: ${listed.reason}`,
      );
    return { workflows: [], named: listed.missing ? new Set() : null };
  }
  const workflows: Workflow[] = [];
  let named: Set<string> | null = new Set();
  for (const entry of listed.entries.toSorted((a, b) => a.name.localeCompare(b.name))) {
    if (entry.kind !== "file" || !/\.ya?ml$/.test(entry.name)) continue;
    const file = relative(project.root, join(dir, entry.name));
    const owned = !project.owns || project.owns(file);
    const path = `${WORKFLOWS}/${entry.name}`;
    const text = owned ? await project.read(file) : await project.readQuietly(file);
    const refs = text === null ? null : workflowRefs(text);
    if (refs) for (const name of refs.named) named?.add(name);
    else named = null;
    if (!owned) continue;
    if (refs) workflows.push({ file, path, refs });
    else if (text !== null) project.unknown(`the secrets ${path} uses`, "it isn't valid YAML");
  }
  return { workflows, named };
}

async function lookUp(
  project: ProjectReader,
  host: WorkflowHost,
  top: string | null,
  workflows: Workflow[],
  repo: { named: ReadonlySet<string> | null; notes: string[] },
): Promise<Discovered> {
  for (const workflow of workflows)
    if (workflow.refs.hidesUses)
      project.unknown(
        `every secret ${workflow.path} uses`,
        "it passes secrets on (secrets: inherit or toJSON(secrets)) or names one by an expression (secrets[...]), so check can't tell which",
      );
  const uses = usesSecrets(workflows);
  const origin = top ? await githubOrigin(host, project.root) : null;
  const github: Repo = {
    repo: null,
    formerly: null,
    read: null,
    organization: null,
    environments: [],
  };
  let login: string | null = null;
  const reading = (repo: string, environment?: string) =>
    host
      .githubSecrets(repo, login, environment)
      .catch((error: unknown) => ({ ok: false as const, reason: messageOf(error) }));
  if (origin && "repo" in origin) {
    github.repo = origin.repo;
    if (uses) {
      login = await configuredLogin(host, project.root);
      const read = await reading(origin.repo);
      github.read = read;
      const repo = "repo" in read ? read.repo : origin.repo;
      github.repo = repo;
      if (repo.toLowerCase() !== origin.repo.toLowerCase()) github.formerly = origin.repo;
      if (!read.ok)
        project.unknown(
          `the Actions secrets of ${repo}`,
          `as ${describeLogin(login)}: ${read.reason}`,
        );
      else {
        const shared = await host
          .organizationSecrets(repo, login)
          .catch((error: unknown) => ({ ok: false as const, reason: messageOf(error) }));
        github.organization = shared;
        if (!shared.ok)
          project.unknown(
            `the organization secrets shared with ${repo}`,
            `as ${describeLogin(login)}: ${shared.reason}`,
          );
      }
      for (const name of jobEnvironments(workflows)) {
        const read = await reading(repo, name);
        github.environments.push({ name, read });
        if (!read.ok)
          project.unknown(
            `the secrets of the environment ${name} in ${repo}`,
            `as ${describeLogin(login)}: ${read.reason}`,
          );
      }
    }
  } else if (uses) {
    project.unknown(
      "the GitHub repository's Actions secrets",
      !top
        ? "the folder isn't in a git repository"
        : (origin?.reason ?? "the repository has no origin remote"),
    );
  }
  return {
    files: workflows.map((w) => w.file),
    used: uses,
    about: github.repo ? `GitHub ${github.repo}` : null,
    report: { github: { repo: github.repo, login } },
    keypinPins: workflows.flatMap((w) =>
      w.refs.keypin.map((version) => ({ file: w.path, version })),
    ),
    needs: (view) => {
      const found = needsOf(github, workflows, view, repo.named);
      return { ...found, notes: [...repo.notes, ...found.notes] };
    },
  };
}

export async function configuredLogin(host: WorkflowHost, folder: string): Promise<string | null> {
  return (await host.git(folder, ["config", "--get", "github.account"]))?.trim() || null;
}

export function describeLogin(login: string | null): string {
  return login === null ? "the active gh login" : `${login} (git config github.account)`;
}

function jobEnvironments(workflows: readonly Workflow[]): string[] {
  const names = new Map<string, string>();
  for (const workflow of workflows)
    for (const use of workflow.refs.uses)
      if (
        use.environment !== null &&
        !use.environment.includes("${{") &&
        use.secrets.some((name) => !name.startsWith("GITHUB_"))
      )
        if (!names.has(use.environment.toLowerCase()))
          names.set(use.environment.toLowerCase(), use.environment);
  return [...names.values()];
}
