import type { DestinationRules, IssuerRules, IssuerSpec } from "@keypin/core";

export interface GoogleSpec extends IssuerSpec {
  readonly kind: "google";
  readonly projectNumber: string;
}

export const googleIssuerRules = {
  kind: "google",
  parse(read) {
    read.only(["project_number"]);
    const admin = read.admin();
    const projectNumber = read.filledIn(
      read.required("project_number"),
      "project_number",
      "the Google Cloud project number",
    );
    if (projectNumber !== undefined && !/^\d+$/.test(projectNumber))
      read.fail(
        `field "project_number" must be the project's number, digits only, not its ID: find it on the project's Dashboard in the Google Cloud console`,
      );
    if (!admin || !projectNumber || !/^\d+$/.test(projectNumber)) return undefined;
    return { kind: "google", admin, projectNumber };
  },
} satisfies IssuerRules<GoogleSpec>;

export interface GoogleServiceAccountSpec extends IssuerSpec {
  readonly kind: "google-service-account";
}

export const googleServiceAccountIssuerRules = {
  kind: "google-service-account",
  names: false,
  parse(read) {
    read.only([]);
    const admin = read.admin();
    return admin ? { kind: "google-service-account", admin } : undefined;
  },
} satisfies IssuerRules<GoogleServiceAccountSpec>;

export type SecretManagerTarget = {
  to: "google-secret-manager";
  account: string;
  project: string;
  secret: string;
};

const PROJECT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const SECRET = /^[A-Za-z0-9_-]{1,255}$/;

function secretManagerTarget(project: string, secret: string): SecretManagerTarget {
  return { to: "google-secret-manager", account: project, project, secret };
}

export const googleSecretManagerRules: DestinationRules<SecretManagerTarget> = {
  kind: "google-secret-manager",
  label: "Google Cloud",
  parse(read) {
    read.only(["project", "secret"]);
    const project = read.filledIn(
      read.required("project"),
      "project",
      "the Google Cloud project's ID, such as acme-prod",
    );
    const secret = read.filledIn(
      read.required("secret"),
      "secret",
      "the Secret Manager secret's name, such as stripe-key",
    );
    if (project !== undefined && /^\d+$/.test(project))
      read.fail(
        `field "project" must be the project's ID, not its number: find it with gcloud projects describe ${project} --format='value(projectId)'`,
      );
    else if (project !== undefined && !PROJECT.test(project))
      read.fail(
        `field "project" must be a Google Cloud project ID: 6 to 30 lowercase letters, digits and hyphens, starting with a letter and not ending with a hyphen`,
      );
    if (secret !== undefined && !SECRET.test(secret))
      read.fail(`field "secret" must be a secret name: letters, digits, "-" and "_"`);
    return project === undefined || secret === undefined
      ? undefined
      : secretManagerTarget(project, secret);
  },
  id: ({ project, secret }) => `${project}/${secret}`,
  secretId: ({ project, secret }) => `${project}/${secret}`,
  checkId: ({ project, secret }) => `${project}/${secret}`,
  fromId(id) {
    const [project = "", secret = "", ...rest] = id.split("/");
    return PROJECT.test(project) && SECRET.test(secret) && !rest.length
      ? secretManagerTarget(project, secret)
      : undefined;
  },
  describe: ({ project, secret }) => `${project}/${secret}`,
  named: ({ project, secret }) => `the secret ${secret} in Google Cloud project ${project}`,
};
