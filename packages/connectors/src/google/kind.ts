import {
  type DestinationKind,
  type IssuerKind,
  type Prerequisite,
  sentence,
  signInVariables,
} from "@keypin/core";
import { CREDENTIALS_VARIABLE, type GoogleLogin, type Refusal } from "./auth";
import { googleCredentials } from "./credentials";
import { gcloudRunner, gcloudToken, type RunGcloud } from "./gcloud";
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
type Kinds = readonly { readonly signInVariables?: readonly string[] }[];

export interface GooglePublisher {
  signInEnv: Env;
  signInVariables: readonly string[];
  googleLogin?: GoogleLogin | Refusal;
}

export interface GoogleHost {
  readonly env: Env;
  readonly destinations: Kinds;
  readonly vaults: Kinds;
  readonly gcloud?: RunGcloud;
}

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

function login(env: Env, run: RunGcloud): GoogleLogin | Refusal {
  return googleCredentials({ env, fetch: globalThis.fetch, now: () => new Date(), run });
}

const runner = (host: GoogleHost) =>
  host.gcloud ?? gcloudRunner(host.env, signInVariables([...host.vaults, ...host.destinations]));

const logins = new WeakMap<GoogleHost, GoogleLogin | Refusal>();

function shared(host: GoogleHost): GoogleLogin | Refusal {
  const known = logins.get(host);
  if (known) return known;
  const made = login(host.env, runner(host));
  logins.set(host, made);
  return made;
}

const OR_KEY = `Or set ${CREDENTIALS_VARIABLE} to the path of a service account's JSON key file.`;

async function prerequisites(host: GoogleHost): Promise<Prerequisite[]> {
  if (host.env[CREDENTIALS_VARIABLE] !== undefined) return [];
  const token = await gcloudToken(runner(host));
  if (typeof token === "string") return [];
  const step = {
    name: "Google Cloud",
    status: token.status,
    fix: token.fix,
    title: "Sign in to Google Cloud",
    coversFailures: true,
  };
  if (token.status === "not installed")
    return [
      {
        ...step,
        title: "Install gcloud and sign in to Google Cloud",
        body: ["Install the Google Cloud CLI, then run:", "  gcloud auth login", OR_KEY],
      },
    ];
  if (token.status === "not logged in")
    return [
      {
        ...step,
        body: [
          "  gcloud auth login",
          "In GitHub Actions, run google-github-actions/auth before keypin.",
          OR_KEY,
        ],
      },
    ];
  return [{ ...step, body: [sentence(`${token.facts}; ${token.fix}`)] }];
}

export const googleSecretManager: DestinationKind<
  SecretManagerTarget,
  GooglePublisher,
  GoogleHost
> = {
  ...googleSecretManagerRules,
  where: ({ project, secret }) => `the secret ${secret} in Google Cloud project ${project}`,
  login: (_target, { signInEnv }) =>
    signInEnv[CREDENTIALS_VARIABLE] === undefined
      ? "the gcloud login"
      : `the service account key in ${CREDENTIALS_VARIABLE}`,
  signInVariables: [CREDENTIALS_VARIABLE],
  writeNote: NEW_REVISION,
  revokeNote: NEW_REVISION,
  publisher: async (host) => ({ fields: { googleLogin: shared(host) } }),
  prerequisites: async ({ targets }, host) => (targets.length ? prerequisites(host) : []),
  connect: ({ project, secret }, { googleLogin, signInEnv, signInVariables: signIn }) =>
    new SecretManagerDestination({
      project,
      secret,
      login: () => googleLogin ?? login(signInEnv, gcloudRunner(signInEnv, signIn)),
    }),
};
