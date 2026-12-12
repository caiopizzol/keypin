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

keypin signs in as the account `gcloud auth print-access-token` uses: your `gcloud auth login`, or the service
account gcloud finds where it runs, such as on Compute Engine or in GitHub Actions. Install the
[Google Cloud CLI](https://cloud.google.com/sdk/docs/install) first.

To sign in with a service account key instead, set `KEYPIN_GOOGLE_CREDENTIALS` to the path of its JSON key file, or
to the file's JSON.

## Permissions

The Secret Manager Editor role (`roles/secretmanager.editor`) on the project lets keypin create secrets and add
versions, and can't read a value. To publish only to secrets that already exist, grant Secret Manager Viewer and
Secret Manager Secret Version Adder on each secret instead. The Secret Manager API must be on in the project.

## Signing in from GitHub Actions

A job that runs keypin, such as [scheduled rotation](../../guides/scheduled-rotation.md), can sign in with
[google-github-actions/auth](https://github.com/google-github-actions/auth), so the repo stores no key. Add
`id-token: write` under `permissions`, and this step after checkout:

```yaml
- uses: google-github-actions/auth@7c6bc770dae815cd3e89ee6cdf493a5fab2cc093 # v3.0.0
  with:
    workload_identity_provider: projects/123456789/locations/global/workloadIdentityPools/github/providers/acme
    service_account: keypin@acme-prod.iam.gserviceaccount.com
```

It points gcloud at the file it writes, so a checkout after it would sign keypin out. GitHub's Ubuntu runners have
gcloud; on other runners, add [google-github-actions/setup-gcloud](https://github.com/google-github-actions/setup-gcloud)
after it. The pool's principal needs the Workload Identity User role (`roles/iam.workloadIdentityUser`) on the
service account.

## Running services

Cloud Run sets an environment variable from a secret when an instance starts, so deploy a new revision after
publishing; keypin doesn't. A service pinned to a version number keeps that version until you deploy one that
names the new version. A secret mounted as a file at `latest` gets the new version on its next read.
