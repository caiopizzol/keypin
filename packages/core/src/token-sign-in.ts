import { type LoginProject, type Prerequisite, sentence } from "./login";

type Env = Readonly<Record<string, string | undefined>>;

export interface TokenPublisher {
  signInEnv: Env;
}

export interface TokenHost {
  readonly env: Env;
}

export function tokenSignIn(provider: {
  name: string;
  variable: string;
  ambient: readonly string[];
  needs: string;
  create: string;
  login: string;
}) {
  const { name, variable, needs, create, login } = provider;
  const held = (env: Env) => env[variable]?.trim() ?? "";

  function problem(env: Env): string {
    const set = env[variable] === undefined ? "isn't set" : "is set but empty";
    const ambient = provider.ambient.filter((each) => env[each]);
    const many = ambient.length > 1;
    const note = ambient.length
      ? `; ${ambient.join(" and ")} ${many ? "are" : "is"} set, but keypin doesn't sign in with ${many ? "them" : "it"}, so ${many ? "they stay keys" : "it stays a key"} secretspec.toml can declare`
      : "";
    return `keypin signs in to ${name} with ${variable}, which ${set}${note}. ${create} and set ${variable}; keypin doesn't read the ${login} login`;
  }

  return {
    async token(env: Env): Promise<string> {
      const token = held(env);
      if (!token) throw new Error(problem(env));
      return token;
    },
    kind: {
      signInVariables: [variable],
      async prerequisites(
        { targets }: LoginProject<unknown>,
        { env }: TokenHost,
      ): Promise<Prerequisite[]> {
        if (!targets.length || held(env)) return [];
        return [
          {
            name,
            status: "not logged in",
            fix: `set ${variable} to ${needs}`,
            title: `Sign in to ${name}`,
            body: [sentence(problem(env))],
            coversFailures: true,
          },
        ];
      },
    },
  };
}
