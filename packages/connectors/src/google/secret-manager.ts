import {
  type AccountCheck,
  type Destination,
  type Evidence,
  type Fetch,
  hideSecrets,
  isRecord,
  objectField,
  type Secret,
} from "@keypin/core";
import { call, disabledIn, type Reply, returned } from "./api";
import type { GoogleLogin, Refusal, Token } from "./auth";

const API = "https://secretmanager.googleapis.com/v1";
const EDITOR = "Secret Manager Editor role (roles/secretmanager.editor)";
const ADDER = "Secret Manager Secret Version Adder role (roles/secretmanager.secretVersionAdder)";
const ADD = "secretmanager.versions.add";
export const NEW_REVISION =
  "Cloud Run services that read the secret as an environment variable need a new revision with traffic moved to it, naming the new version if they pin one; a file mounted at latest updates on its own";

export interface SecretManagerOptions {
  project: string;
  secret: string;
  login: () => GoogleLogin | Refusal;
  fetch?: Fetch;
}

export class SecretManagerDestination implements Destination {
  readonly #project: string;
  readonly #secret: string;
  readonly #loginSource: () => GoogleLogin | Refusal;
  readonly #fetch: Fetch;
  #login: GoogleLogin | Refusal | undefined;
  #who: string | null = null;
  #exists = false;
  #passed = false;

  constructor(options: SecretManagerOptions) {
    this.#project = options.project;
    this.#secret = options.secret;
    this.#loginSource = options.login;
    this.#fetch = options.fetch ?? globalThis.fetch;
  }

  describe(): string {
    return `google cloud project ${this.#project}, secret ${this.#secret} (secret manager)`;
  }

  async checkAccount(): Promise<AccountCheck> {
    this.#passed = false;
    const signedIn = await this.#signIn();
    const publisher = this.#who ?? "unknown";
    const fail = (reason: string, fix?: string): AccountCheck => ({
      publisher,
      expected: this.#project,
      destinationAccount: null,
      ok: false,
      reason,
      ...(fix ? { fix } : {}),
    });
    const pass = (exists: boolean): AccountCheck => {
      this.#exists = exists;
      this.#passed = true;
      return { publisher, expected: this.#project, destinationAccount: this.#project, ok: true };
    };
    if ("facts" in signedIn) return fail(said(signedIn), signedIn.fix);

    const tested = await call(
      this.#fetch,
      signedIn.token,
      "POST",
      this.#url(":testIamPermissions"),
      {
        permissions: [ADD],
      },
    );
    if (tested.status !== 200 && tested.status !== 403)
      throw new Error(returned("POST", "secrets/{secret}:testIamPermissions", tested));
    const granted = tested.body.permissions;
    if (Array.isArray(granted) && granted.includes(ADD)) return pass(true);

    const found = await call(this.#fetch, signedIn.token, "GET", this.#url(""));
    if (found.status === 403) {
      const off = disabledIn(found);
      if (off !== null) {
        const where = off || this.#project;
        return fail(
          `the Secret Manager API is turned off in project ${where}`,
          `turn on secretmanager.googleapis.com at https://console.cloud.google.com/apis/library/secretmanager.googleapis.com?project=${encodeURIComponent(where)}`,
        );
      }
      return fail(
        `${publisher} can't read the secret ${this.#secret} in project ${this.#project}, or the project doesn't exist`,
        `check project and secret in secretspec.toml, or give ${publisher} the ${EDITOR} on the project`,
      );
    }
    if (found.status === 200)
      return fail(
        `${publisher} can't add versions to the secret ${this.#secret} in project ${this.#project}`,
        `give ${publisher} the ${ADDER} on the secret`,
      );
    if (found.status !== 404) throw new Error(returned("GET", "secrets/{secret}", found));
    return pass(false);
  }

  async write(name: string, secret: Secret): Promise<Evidence> {
    if (!this.#passed)
      throw new Error(`refusing to write to ${this.describe()}: checkAccount hasn't passed`);
    const signedIn = await this.#signIn();
    if ("facts" in signedIn) throw new Error(said(signedIn));
    const bearer = signedIn.token;
    const created = !this.#exists && (await this.#create(bearer));
    this.#exists = true;
    const value = secret.reveal();
    const data = Buffer.from(value, "utf8").toString("base64");
    const added = await call(this.#fetch, bearer, "POST", this.#url(":addVersion"), {
      payload: { data },
    });
    if (added.status !== 200)
      throw this.#failure("POST", "secrets/{secret}:addVersion", added, [value, data]);
    const version = typeof added.body.name === "string" ? added.body.name.split("/").pop() : null;
    return {
      destination: this.describe(),
      secret: name,
      secretId: this.#secret,
      action: created ? "created" : "added a version",
      version: version ?? null,
      note: NEW_REVISION,
    };
  }

  async #create(bearer: string): Promise<boolean> {
    const url = `${API}/projects/${encodeURIComponent(this.#project)}/secrets?secretId=${encodeURIComponent(this.#secret)}`;
    const made = await call(this.#fetch, bearer, "POST", url, { replication: { automatic: {} } });
    if (made.status === 200) return true;
    if (made.status === 409) return false;
    const policy = violated(made);
    if (policy)
      throw new Error(
        `the organization policy ${policy} stops keypin from creating the secret ${this.#secret} with automatic replication; create it in project ${this.#project} the way the policy needs, then publish again (${returned("POST", "secrets", made)})`,
      );
    throw this.#failure("POST", "secrets", made, []);
  }

  #url(rest: string): string {
    return `${API}/projects/${encodeURIComponent(this.#project)}/secrets/${encodeURIComponent(this.#secret)}${rest}`;
  }

  async #signIn(): Promise<Token | Refusal> {
    const login = (this.#login ??= this.#loginSource());
    if ("facts" in login) return login;
    this.#who ??= login.who;
    const made = await login.token();
    if (!("facts" in made)) this.#who = made.who;
    return made;
  }

  #failure(method: string, path: string, reply: Reply, hidden: readonly string[]): Error {
    const message = objectField(reply.body, "error").message;
    const said =
      typeof message === "string" && message ? `, "${hideSecrets(message, hidden)}"` : "";
    const where = `${returned(method, path, reply)}${said}`;
    const who = this.#who ?? "the signed-in account";
    if (reply.status === 403)
      return new Error(
        `${who} can't ${path === "secrets" ? "create secrets" : "add versions to the secret"} in project ${this.#project}; give it the ${EDITOR}${path === "secrets" ? `, or create the secret ${this.#secret} yourself` : ""} (${where})`,
      );
    return new Error(where);
  }
}

function said({ facts, reason }: Refusal): string {
  return facts ? `${facts}: ${reason}` : reason;
}

function violated(reply: Reply): string | null {
  const details = objectField(reply.body, "error").details;
  if (!Array.isArray(details)) return null;
  for (const detail of details) {
    if (!isRecord(detail) || !Array.isArray(detail.violations)) continue;
    for (const violation of detail.violations) {
      const type = isRecord(violation) ? violation.type : undefined;
      if (typeof type === "string" && type.startsWith("constraints/")) return type;
    }
  }
  return null;
}
