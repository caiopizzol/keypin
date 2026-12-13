# secretspec.toml

The fields keypin reads from `secretspec.toml`, the [secretspec](https://secretspec.dev) file at a project's root.
For `[project]`, `[providers]`, `[defaults]` and `[profiles]`, see secretspec's
[configuration reference](https://secretspec.dev/reference/configuration/).

```toml
[project]
name = "web"
revision = "1.0"

[providers]
acme = "onepassword://Acme"

[defaults]
providers = ["acme"]

[profiles.production]
RESEND_API_KEY = { description = "Resend" }

[tool.keypin]
ignore = ["OP_SERVICE_ACCOUNT_TOKEN"]

[tool.keypin.production.RESEND_API_KEY]
rotate_every = "90d"
publish = [{ to = "github-actions", repo = "acme/web" }]
issuer = { kind = "resend", admin = "op://Acme/resend admin/credential", permission = "sending_access" }
```

## Where each value lives

| Vault                                                                | Provider URI                        | Issuer `admin`                                |
| -------------------------------------------------------------------- | ----------------------------------- | --------------------------------------------- |
| [1Password](../integrations/vaults/1password.md)                     | `onepassword://[<account>@]<vault>` | `op://<vault>/<item>[/<section>]/<field>`     |
| [Infisical](../integrations/vaults/infisical.md)                     | `infisical://<host>/<project ID>`   | `infisical://<project>/<environment>/<NAME>`  |
| [Bitwarden Secrets Manager](../integrations/vaults/bitwarden.md)     | `bws://[<server>@]<project ID>`     | `bitwarden://<project>/<NAME>`                |
| [Doppler](../integrations/vaults/doppler.md)                         | `doppler://<project>[/<config>]`    | `doppler://<project>/<config>/<NAME>`         |
| [AWS Secrets Manager](../integrations/vaults/aws-secrets-manager.md) | `awssm://<region>`                  | `awssm://<region>/<secret name>[:<JSON key>]` |

## [tool.keypin]

- `ignore`: names a workflow or env file uses that keypin shouldn't manage.
- `scan_files`: in a monorepo, globs from the repo root for the workflows and wrangler configs this project owns.

Each `[tool.keypin.<profile>.<KEY>]` table sets one key in one profile:

- `rotate_every`: `<n>d`, `<n>w`, `<n>m` or `never`.
- `publish`: see [Destinations](../guides/publishing.md#destinations).
- `issuer`: see [Rotating a key](../guides/rotating-a-key.md). Its `admin` names one secret in the key's own vault,
  in the form the table above gives. It isn't a declared key, so `secretspec run` never passes it to your app.
- `name`: what the provider calls each new key, before a tag that's new each run.

## Vault items

Each vault keeps a key's rotated date its own way. `keypin status` says how to add one, and `keypin rotate` sets it.
