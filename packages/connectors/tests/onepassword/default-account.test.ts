import { describe, expect, test } from "vite-plus/test";
import { SignInFailed } from "@keypin/core";
import { defaultAccount, withDefaultAccount } from "../../src/onepassword/index";

const HOME = "/home/me";
const ID = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const USER = "ZYXWVUTSRQPONMLKJIHGFEDCBA";
const config = (body: Record<string, unknown>) => (path: string) =>
  path === `${HOME}/.config/op/config` ? JSON.stringify(body) : null;
const appSignIn = config({ latest_signin: "", system_auth_latest_signin: USER, accounts: [] });
const unlisted = async () => {
  throw new Error("op account list ran");
};
const opList = (output: string | null) => {
  const ran: string[] = [];
  const list = async () => {
    ran.push("op account list");
    return output;
  };
  return { ran, list };
};

describe("the default 1Password account, for a provider that names none", () => {
  test("OP_ACCOUNT comes first, as for the 1Password CLI", async () => {
    expect(await defaultAccount({ OP_ACCOUNT: " acme " }, config({}), HOME, unlisted)).toBe("acme");
  });

  test("then the account of the user the 1Password app signed the CLI in as last", async () => {
    const read = config({
      latest_signin: "",
      system_auth_latest_signin: USER,
      accounts: [
        { shorthand: "other", accountUUID: "X", userUUID: "Y" },
        { shorthand: "my", accountUUID: ID, url: "https://my.1password.com", userUUID: USER },
      ],
    });
    expect(await defaultAccount({}, read, HOME, unlisted)).toBe(ID);
  });

  test("a user the config doesn't list is looked up with op account list", async () => {
    const { ran, list } = opList(
      JSON.stringify([
        { url: "other.1password.com", user_uuid: "Y", account_uuid: "X" },
        { url: "my.1password.com", user_uuid: USER, account_uuid: ID },
      ]),
    );
    expect(await defaultAccount({}, appSignIn, HOME, list)).toBe(ID);
    expect(ran).toEqual(["op account list"]);
  });

  test("a user neither the config nor op maps to an account can't sign in, and says what it tried", async () => {
    for (const output of [
      null,
      "not json",
      JSON.stringify([{ user_uuid: "Y", account_uuid: "X" }]),
    ]) {
      const asked: string[] = [];
      const connect = withDefaultAccount(
        async (account) => {
          asked.push(account);
          throw new Error("stop");
        },
        () => defaultAccount({}, appSignIn, HOME, opList(output).list),
      );
      const refused = await connect("").catch((error: unknown) => error);
      expect(asked).toEqual([]);
      expect(refused).toBeInstanceOf(SignInFailed);
      expect(refused).toMatchObject({
        message: `secretspec.toml's onepassword:// provider names no account, and the 1Password app last signed the CLI in as user ${USER}, which neither ${HOME}/.config/op/config nor op account list maps to an account; set OP_ACCOUNT, or write onepassword://<sign-in address>@<vault>`,
        reason: { kind: "unknown-account" },
      });
    }
  });

  test("then the CLI's last sign-in, by its account ID", async () => {
    const read = config({
      latest_signin: "my",
      accounts: [
        { shorthand: "other", accountUUID: "X" },
        { shorthand: "my", accountUUID: ID },
      ],
    });
    expect(await defaultAccount({}, read, HOME, unlisted)).toBe(ID);
  });

  test("OP_CONFIG_DIR moves the config, and no config means no account", async () => {
    const read = (path: string) =>
      path === "/etc/op/config"
        ? JSON.stringify({ latest_signin: "my", accounts: [{ shorthand: "my", accountUUID: ID }] })
        : null;
    expect(await defaultAccount({ OP_CONFIG_DIR: "/etc/op" }, read, HOME, unlisted)).toBe(ID);
    expect(await defaultAccount({}, () => null, HOME, unlisted)).toBeNull();
    expect(await defaultAccount({}, () => "not json", HOME, unlisted)).toBeNull();
  });

  test("an account in the URI is used as it is, and no account anywhere can't sign in", async () => {
    const asked: string[] = [];
    const connect = withDefaultAccount(
      async (account) => {
        asked.push(account);
        throw new Error("stop");
      },
      async () => null,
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
      async () => ID,
    );
    await expect(connect("")).rejects.toThrow("stop");
    expect(asked).toEqual([ID]);
  });
});
