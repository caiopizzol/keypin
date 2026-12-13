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
locations or your own encryption key, create a global secret with user-managed replication first. keypin never disables
or destroys a version.

## Sign in

keypin signs in as the account `gcloud auth print-access-token` uses, such as your `gcloud auth login`, a Compute
Engine VM's service account with the `cloud-platform` access scope, or the one
[google-github-actions/auth](#signing-in-from-github-actions) signs in. Install the
[Google Cloud CLI](https://cloud.google.com/sdk/docs/install) first.

To sign in with a service account key instead, set `KEYPIN_GOOGLE_CREDENTIALS` to the path of its JSON key file, or
to the file's JSON.

## Permissions

The Secret Manager Editor role (`roles/secretmanager.editor`) on the project lets keypin create secrets and add
versions, and can't read a value. To publish only to secrets that already exist, grant Secret Manager Secret Version
Adder (`roles/secretmanager.secretVersionAdder`) on each secret instead.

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

GitHub's Ubuntu runners have gcloud; on macOS runners, add
[google-github-actions/setup-gcloud](https://github.com/google-github-actions/setup-gcloud) after it. On Windows,
keypin can't run gcloud, so use a key file. The pool's principal needs the Workload Identity User role
(`roles/iam.workloadIdentityUser`) on the service account.

## Cloud Run

Cloud Run services keep reading the old version until they use the new one, and keypin doesn't redeploy them. Before
you revoke the old key:

- A secret in an environment variable needs a new revision, with traffic moved to it.
- A version pinned by number, in an environment variable or a file, needs a revision that names the new one, which
  `gcloud secrets versions describe latest --secret=stripe-key --project=acme-prod` shows.
- A file mounted at `latest` gets the new version when the app next reads it.

Cloud Run's service account needs the Secret Manager Secret Accessor role (`roles/secretmanager.secretAccessor`) on
the secret; keypin leaves the secret's IAM alone.
