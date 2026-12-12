import { type DestinationKind, type IssuerKind, type Prerequisite, sentence } from "@keypin/core";
import { CREDENTIALS_VARIABLE, googleCredentials, signInProblem } from "./credentials";
import { GoogleIssuer } from "./google";
import { NEW_REVISION, SecretManagerDestination } from "./secret-manager";
import { ServiceAccountKeyIssuer } from "./service-account";
import {
  googleIssuerRules,
  googleSecretManagerRules,
  googleServiceAccountIssuerRules,
  type GoogleServiceAccountSpec,
  type GoogleSpec,
  type SecretManagerTarget,
} from "./rules";

type Env = Readonly<Record<string, string | undefined>>;

export interface GooglePublisher {
  signInEnv: Env;
}

export interface GoogleHost {
  readonly env: Env;
}

const SIGN_IN_FIX = `set ${CREDENTIALS_VARIABLE} to the path of a service account's JSON key file or a workload identity federation config`;

export const googleIssuer: IssuerKind<GoogleSpec> = {
  ...googleIssuerRules,
  connect: ({ projectNumber }, admin, fetch) =>
    new GoogleIssuer({
      admin: async () => admin,
      projectNumber,
      ...(fetch === undefined ? {} : { fetch }),
    }),
};

export const googleServiceAccountIssuer: IssuerKind<GoogleServiceAccountSpec> = {
  ...googleServiceAccountIssuerRules,
  connect: (_spec, admin, fetch) =>
    new ServiceAccountKeyIssuer({
      admin: async () => admin,
      ...(fetch === undefined ? {} : { fetch }),
    }),
};

function prerequisites(env: Env): Prerequisite[] {
  if (env[CREDENTIALS_VARIABLE]?.trim()) return [];
  return [
    {
      name: "Google Cloud",
      status: "not logged in",
      fix: SIGN_IN_FIX,
      title: "Sign in to Google Cloud",
      body: [sentence(signInProblem(env))],
      coversFailures: true,
    },
  ];
}

export const googleSecretManager: DestinationKind<
  SecretManagerTarget,
  GooglePublisher,
  GoogleHost
> = {
  ...googleSecretManagerRules,
  where: ({ project, secret }) => `the secret ${secret} in Google Cloud project ${project}`,
  login: () => `the credentials in ${CREDENTIALS_VARIABLE}`,
  signInVariables: [CREDENTIALS_VARIABLE],
  writeNote: NEW_REVISION,
  publisher: async (host) => ({ fields: { signInEnv: host.env } }),
  prerequisites: async ({ targets }, host) => (targets.length ? prerequisites(host.env) : []),
  connect: ({ project, secret }, { signInEnv }) =>
    new SecretManagerDestination({
      project,
      secret,
      login: () =>
        googleCredentials(
          { env: signInEnv, fetch: globalThis.fetch, now: () => new Date() },
          SIGN_IN_FIX,
        ),
    }),
};
