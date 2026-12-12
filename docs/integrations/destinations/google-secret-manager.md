# Google Cloud Secret Manager

keypin publishes keys to [Secret Manager](https://cloud.google.com/secret-manager) secrets, where Cloud Run and
other Google Cloud services read them.

## The destination

```toml
[profiles.production]
STRIPE_KEY = { description = "Stripe live key" }

[[tool.keypin.production.STRIPE_KEY.publish]]
to = "google-secret-manager"
project = "acme-prod" # project ID or number
secret = "stripe-key"
```

`secret` is the secret's name in Secret Manager, which doesn't have to match the key's. Each publish adds a version.
When the secret doesn't exist, keypin creates it with automatic replication; if an organization policy needs other
locations or your own encryption key, create the secret first. keypin doesn't publish to regional secrets, which
Cloud Run can't read. It never disables or destroys a version, and leaves the secret's IAM alone.

## Sign in

Set `KEYPIN_GOOGLE_CREDENTIALS` to the path of one of these files, or to the file's JSON:

- A service account's JSON key.
- A workload identity federation config that reads its token from a file or a URL, with or without service account
  impersonation, such as the one `gcloud iam workload-identity-pools create-cred-config` writes.

keypin doesn't read `GOOGLE_APPLICATION_CREDENTIALS` or the gcloud login. It refuses a gcloud user login, an
impersonation config, a workforce pool, and a federation config that reads AWS credentials or runs a program.

## Permissions

The Secret Manager Editor role (`roles/secretmanager.editor`) on the project lets keypin create secrets and add
versions, and can't read a value. To publish only to secrets that already exist, grant Secret Manager Viewer and
Secret Manager Secret Version Adder on each secret instead. The Secret Manager API must be on in the project.

## Signing in from GitHub Actions

[google-github-actions/auth](https://github.com/google-github-actions/auth) signs a job in with workload identity
federation, so the repo stores no key. Pass the file it writes to keypin:

```yaml
permissions:
  id-token: write
steps:
  - id: auth
    uses: google-github-actions/auth@7c6bc770dae815cd3e89ee6cdf493a5fab2cc093 # v3.0.0
    with:
      workload_identity_provider: projects/123456789/locations/global/workloadIdentityPools/github/providers/acme
      service_account: keypin@acme-prod.iam.gserviceaccount.com
  - run: keypin publish --all
    env:
      KEYPIN_GOOGLE_CREDENTIALS: ${{ steps.auth.outputs.credentials_file_path }}
```

The file works only in that job. The workload identity pool's principal needs the Workload Identity User role on
the service account.

## Running services

Cloud Run sets an environment variable from a secret when an instance starts, so deploy a new revision after
publishing; keypin doesn't. A service pinned to a version number keeps that version until you deploy one that
names the new version. A secret mounted as a file at `latest` gets the new version on its next read.
