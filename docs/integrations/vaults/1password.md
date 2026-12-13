# 1Password

keypin reads and rotates keys in 1Password items. `check`, `status`, `publish` and `rotate` work, and
[scheduled rotation](../../guides/scheduled-rotation.md) is set up for 1Password.

keypin signs in through the 1Password desktop app. On a server or in CI, use a
[service account](../../guides/service-accounts.md). A team shares one 1Password account, and each member signs in
to it.

The provider is in [secretspec.toml](../../reference/secretspec-toml.md). 1Password's **Copy Secret Reference** gives
`op://<vault>/<item>/<field>`; write it as `ref = { vault = "<vault>", item = "<item>", field = "<field>" }`.

## Rotated date

Add a Date field named `rotated` to the item, with the day the value last changed. `keypin rotate` sets it to today.
