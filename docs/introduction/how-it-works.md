# How it works

When a key changes, keypin follows it from the provider that issues it, to your vault, to every place that uses
it. [secretspec.toml](../reference/secretspec-toml.md) says where each key lives and where it goes, and holds no
value.

```mermaid
flowchart LR
  map["secretspec.toml, in your repo<br>key names and profiles<br>destinations<br>rotation rules"] -- rotate --> provider["The provider<br>makes the new key<br>revokes the old one"]
  provider -- new key --> vault["Your vault<br>the value<br>its rotated date"]
  vault -- publish --> used["Its destinations<br>CI and hosting<br>listed in secretspec.toml"]
```

## Profiles

Each secretspec profile, such as `default` for your laptop and `production`, reads its own vault item, so your
laptop never needs the production value. On Bitwarden, give each profile its own
[project](../integrations/vaults/bitwarden.md).

1Password grants access to a whole vault: anyone who can read its `default` items, and any CI token with access to
it, can read the `production` ones too. To keep production apart, move its items to a vault that only the people
and automation that need them can open, such as `Acme-prod`, and point the profile at it:

```toml
[providers]
acme = "onepassword://Acme"
prod = "onepassword://Acme-prod"

[profiles.production.defaults]
providers = ["prod"]
```

## How a key reaches your code

- `secretspec run -- <command>` starts your command with the keys as environment variables, on your laptop or in a
  CI job.
- `keypin publish` writes each value to its destinations, such as a GitHub Actions secret or a Cloudflare Worker.
