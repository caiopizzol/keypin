# Google Cloud Secret Manager

keypin publishes keys to [Secret Manager](https://cloud.google.com/secret-manager) secrets, where Cloud Run and
other Google Cloud services read them.

```toml
[profiles.production]
STRIPE_KEY = { description = "Stripe live key" }

[[tool.keypin.production.STRIPE_KEY.publish]]
to = "google-secret-manager"
project = "acme-prod" # project ID or number
secret = "stripe-key"
```

If an organization policy needs other locations or your own encryption key, create a global secret with
user-managed replication first; otherwise keypin creates it with automatic replication. keypin never disables or
destroys a version.

keypin signs in as gcloud's account. On a Compute Engine VM, that's the VM's service account, which needs the
`cloud-platform` access scope.

## Signing in from GitHub Actions

A job, such as [scheduled rotation](../../guides/scheduled-rotation.md), can sign in with
[google-github-actions/auth](https://github.com/google-github-actions/auth), so the repo stores no key. Add
`id-token: write` under `permissions`, and this step after checkout:

```yaml
- uses: google-github-actions/auth@7c6bc770dae815cd3e89ee6cdf493a5fab2cc093 # v3.0.0
  with:
    workload_identity_provider: projects/123456789/locations/global/workloadIdentityPools/github/providers/acme
    service_account: keypin@acme-prod.iam.gserviceaccount.com
```

GitHub's Ubuntu runners have gcloud; on macOS runners, add
[google-github-actions/setup-gcloud](https://github.com/google-github-actions/setup-gcloud) after it. The pool's
principal needs the Workload Identity User role (`roles/iam.workloadIdentityUser`) on the service account.

## Cloud Run

Cloud Run's service account needs the Secret Manager Secret Accessor role (`roles/secretmanager.secretAccessor`) on
the secret; keypin leaves the secret's IAM alone. keypin doesn't redeploy services, so before you revoke the old key:

- A secret in an environment variable needs a new revision, with traffic moved to it.
- A version pinned by number needs a revision that names the new one, which
  `gcloud secrets versions describe latest --secret=stripe-key --project=acme-prod` shows.
- A file mounted at `latest` gets the new version when the app next reads it.
