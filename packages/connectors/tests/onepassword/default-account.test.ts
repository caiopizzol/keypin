import { describe, expect, test } from "vite-plus/test";
import { SignInFailed } from "@keypin/core";
import { defaultAccount, withDefaultAccount } from "../../src/onepassword/index";

const HOME = "/home/me";
const ID = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const USER = "ZYXWVUTSRQPONMLKJIHGFEDCBA";
const config = (body: Record<string, unknown>) => (path: string) =>
  path === `${HOME}/.config/op/config` ? JSON.stringify(body) : null;

describe("the default 1Password account, for a provider that names none", () => {
  test("OP_ACCOUNT comes first, as for the 1Password CLI", () => {
    expect(defaultAccount({ OP_ACCOUNT: " acme " }, config({}), HOME)).toBe("acme");
  });

  test("then the account of the user the 1Password app signed the CLI in as last", () => {
    const read = config({
      latest_signin: "",
      system_auth_latest_signin: USER,
      accounts: [
        { shorthand: "other", accountUUID: "X", userUUID: "Y" },
        { shorthand: "my", accountUUID: ID, url: "https://my.1password.com", userUUID: USER },
      ],
    });
    expect(defaultAccount({}, read, HOME)).toBe(ID);
  });

  test("a user the config doesn't map to an account can't sign in, and says what it tried", async () => {
    const read = config({ latest_signin: "", system_auth_latest_signin: USER, accounts: [] });
    const asked: string[] = [];
    const connect = withDefaultAccount(
      async (account) => {
        asked.push(account);
        throw new Error("stop");
      },
      () => defaultAccount({}, read, HOME),
    );
    const refused = await connect("").catch((error: unknown) => error);
    expect(asked).toEqual([]);
    expect(refused).toBeInstanceOf(SignInFailed);
    expect(refused).toMatchObject({
      message: `secretspec.toml's onepassword:// provider names no account, and the 1Password app last signed the CLI in as user ${USER}, which ${HOME}/.config/op/config doesn't map to an account; set OP_ACCOUNT, or write onepassword://<sign-in address>@<vault>`,
      reason: { kind: "unknown-account" },
    });
  });

  test("then the CLI's last sign-in, by its account ID", () => {
    const read = config({
      latest_signin: "my",
      accounts: [
        { shorthand: "other", accountUUID: "X" },
        { shorthand: "my", accountUUID: ID },
      ],
    });
    expect(defaultAccount({}, read, HOME)).toBe(ID);
  });

  test("OP_CONFIG_DIR moves the config, and no config means no account", () => {
    const read = (path: string) =>
      path === "/etc/op/config"
        ? JSON.stringify({ latest_signin: "my", accounts: [{ shorthand: "my", accountUUID: ID }] })
        : null;
    expect(defaultAccount({ OP_CONFIG_DIR: "/etc/op" }, read, HOME)).toBe(ID);
    expect(defaultAccount({}, () => null, HOME)).toBeNull();
    expect(defaultAccount({}, () => "not json", HOME)).toBeNull();
  });

  test("an account in the URI is used as it is, and no account anywhere can't sign in", async () => {
    const asked: string[] = [];
    const connect = withDefaultAccount(
      async (account) => {
        asked.push(account);
        throw new Error("stop");
      },
      () => null,
    );
    await expect(connect("my.1password.com")).rejects.toThrow("stop");
    expect(asked).toEqual(["my.1password.com"]);
    const refused = connect("").catch((error: unknown) => error);
    expect(await refused).toBeInstanceOf(SignInFailed);
    expect(await refused).toMatchObject({ reason: { kind: "unknown-account" } });
    expect(asked).toEqual(["my.1password.com"]);
  });

  test("an empty account signs in to the default one", async () => {
    const asked: string[] = [];
    const connect = withDefaultAccount(
      async (account) => {
        asked.push(account);
        throw new Error("stop");
      },
      () => ID,
    );
    await expect(connect("")).rejects.toThrow("stop");
    expect(asked).toEqual([ID]);
  });
});
