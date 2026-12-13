# Publishing

`keypin publish` writes a key from your vault to each of its destinations, and a CI job can read keys from the
vault instead.

## Destinations

List a key's destinations under `publish` in its `[tool.keypin.<profile>.<KEY>]` table. `keypin check` prints the
table to add for each secret a workflow or Worker needs. For another destination, add `publish = [{ to = "<...>" }]`
and run `keypin check`: it lists the `to` values, then the fields the one you pick needs. Set each field to `"<...>"`,
and `check` says what goes in it.

keypin can't seal a Railway variable. Seal it once in Railway, and later writes keep it sealed.

For Google Cloud, see [Google Cloud Secret Manager](../integrations/destinations/google-secret-manager.md).

## Reading keys in CI

A job that runs `secretspec run` reads its keys from your vault at job time. The job needs secretspec, the
1Password CLI for a 1Password provider, and the vault's credentials, such as a
[1Password service account](service-accounts.md) token. See secretspec's
[GitHub Actions guide](https://secretspec.dev/ci/github-actions/).

```yaml
- run: secretspec run --profile production -- <command>
  env:
    OP_SERVICE_ACCOUNT_TOKEN: ${{ secrets.OP_SERVICE_ACCOUNT_TOKEN }}
```

To move a key to `secretspec run`, change the workflow and check that it runs, then remove the key's GitHub
destination. keypin doesn't delete the old secret: run `gh secret delete API_TOKEN --repo owner/repo`, with
`--env <environment>` for an environment's secret.
