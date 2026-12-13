# Bitwarden

keypin reads and rotates keys in [Bitwarden Secrets Manager](https://bitwarden.com/products/secrets-manager/)
projects. `check`, `status`, `publish` and `rotate` work.

A secret's name doesn't include the profile, so profiles on one provider read the same secret. Give each profile
its own project and provider, or production setup overwrites your laptop's value.

Sign in with a [machine account](https://bitwarden.com/help/machine-accounts/)'s
[access token](https://bitwarden.com/help/access-tokens/) in `BWS_ACCESS_TOKEN`. Give the machine account Can read on
each project keypin reads. `keypin rotate` needs Can read, write. The provider is in
[secretspec.toml](../../reference/secretspec-toml.md).
