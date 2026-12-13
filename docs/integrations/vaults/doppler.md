# Doppler

keypin reads and rotates keys in [Doppler](https://www.doppler.com) configs. `check`, `status`, `publish` and
`rotate` work.

Set `DOPPLER_TOKEN` to a [service account](https://docs.doppler.com/docs/service-accounts) token or a
[service token](https://docs.doppler.com/docs/service-tokens). The provider is in
[secretspec.toml](../../reference/secretspec-toml.md).

## Rotated date

Rotate a Doppler key by hand with `keypin rotate <KEY> --profile <name>`, and set a
[secret reminder](https://docs.doppler.com/docs/secrets#secret-reminders) in Doppler so you know when.

## Signing in from GitHub Actions

A job that runs keypin can sign in with OIDC, without a stored `DOPPLER_TOKEN`. This needs Doppler's Team or
Enterprise plan.

1. On a service account that can read and write the config, add a
   [service account identity](https://docs.doppler.com/docs/service-account-identities). Set the discovery URL to
   `https://token.actions.githubusercontent.com`, the `aud` claim to `https://github.com/<owner>`, and the `sub` claim
   to your repo's branch, such as `repo:owner@123456/repo@456789:ref:refs/heads/main`
   ([subject formats](aws-secrets-manager.md#signing-in-from-github-actions)). Keep the identity's token TTL to a few
   minutes.
2. Give the job `permissions: id-token: write`, and set `KEYPIN_DOPPLER_IDENTITY_ID` to the identity's ID.
