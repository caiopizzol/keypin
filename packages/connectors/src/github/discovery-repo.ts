import type { RepoRead, StoreRead } from "@keypin/core";
import type { WorkflowRefs } from "./workflows";

export interface WorkflowHost {
  git(folder: string, args: readonly string[]): Promise<string | null>;
  githubSecrets(repo: string, login: string | null, environment?: string): Promise<RepoRead>;
  organizationSecrets(repo: string, login: string | null): Promise<StoreRead>;
  sshHostname(destination: string): Promise<string | null>;
}

export interface Workflow {
  file: string;
  path: string;
  refs: WorkflowRefs;
}

export interface Repo {
  repo: string | null;
  formerly: string | null;
  read: StoreRead | null;
  organization: StoreRead | null;
  environments: { name: string; read: StoreRead }[];
}
