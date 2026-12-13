# Infisical

keypin reads and rotates keys in [Infisical](https://infisical.com) projects. `check`, `status`, `publish` and
`rotate` work.

keypin signs in as a machine identity, with
[Universal Auth](https://infisical.com/docs/documentation/platform/identities/universal-auth) in
`INFISICAL_UNIVERSAL_AUTH_CLIENT_ID` and `INFISICAL_UNIVERSAL_AUTH_CLIENT_SECRET`, or an access token. secretspec reads
`INFISICAL_CLIENT_ID` and `INFISICAL_CLIENT_SECRET` instead; only `INFISICAL_TOKEN` works for both.
Add the identity to each project keypin reads, with read access to its environments. `keypin rotate` also needs
write access. keypin doesn't create folders, so a secret's folder must exist before keypin first saves to it. The
provider is in [secretspec.toml](../../reference/secretspec-toml.md).

## Signing in from GitHub Actions

A job, such as [scheduled rotation](../../guides/scheduled-rotation.md), can sign in with OIDC, with no client secret
stored in the repo:

1. Create a machine identity with [OIDC Auth](https://infisical.com/docs/documentation/platform/identities/oidc-auth/github)
   and add it to the project. Set the discovery URL and issuer to `https://token.actions.githubusercontent.com`, the
   audience to `https://github.com/<owner>`, and the subject to your repo's branch, such as
   `repo:owner@123456/repo@456789:ref:refs/heads/main`, or, for a job with an `environment` like scheduled
   rotation's, `repo:owner@123456/repo@456789:environment:rotation`
   ([subject formats](aws-secrets-manager.md#signing-in-from-github-actions)). Set **Access Token TTL** and **Access
   Token Max TTL** to a few minutes; both default to 30 days.
2. Give the job `permissions: id-token: write`, and set `KEYPIN_INFISICAL_IDENTITY_ID` to the identity's ID.
