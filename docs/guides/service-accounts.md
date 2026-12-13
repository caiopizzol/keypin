# Service accounts

On a server or in CI without the 1Password desktop app, keypin can sign in with a
[1Password service account](https://developer.1password.com/docs/service-accounts/).

1. Move the items into a vault for this project alone, since a service account reaches every item in its vaults.
   Point `[providers]` in `secretspec.toml` and each issuer's `admin` at it.
2. Create the service account with read access to that vault for `check`, `status` and `publish`, and write access if
   it rotates. For a command that saves its token without printing it, see
   [Scheduled rotation](scheduled-rotation.md#setup).
3. On the machine, set `KEYPIN_1PASSWORD=service-account` and put the token in `OP_SERVICE_ACCOUNT_TOKEN`.

secretspec reads `OP_SERVICE_ACCOUNT_TOKEN` too, so the same token lets a CI job run `secretspec run`.

## Expiry

1Password can't tell keypin when a service account expires, so set a reminder to replace it before the date you gave
`--expires-in`.
