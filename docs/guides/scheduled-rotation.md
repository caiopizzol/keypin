# Scheduled rotation

GitHub Actions rotates due keys from 1Password or [another vault](#other-vaults) and waits for approval to revoke.

## Setup

1. Move each key and its issuer's `admin` item into a vault for this project alone, as
   [Service accounts](service-accounts.md) says.
2. In Settings → Environments, create the environment `rotation`, and limit its deployment branches to the default
   branch. A private repository on GitHub Free has no environment secrets: save the secrets and variable in the
   repository, and delete `environment:` from the workflow, `--env rotation` from the command below, and
   `environment = "rotation"` from the publish targets.
3. Create a service account and save its token in `rotation`. By default, only 1Password owners and administrators can
   create one; anyone else needs them to
   [grant access](https://www.1password.dev/service-accounts/manage-service-accounts#manage-who-can-create-service-accounts).
   1Password shows the token only once; this saves it without printing it:

   ```sh
   op service-account create "acme-web rotation" --vault "Acme:read_items,write_items" --expires-in 89d --raw |
     gh secret set OP_SERVICE_ACCOUNT_TOKEN --env rotation -R acme/web
   ```

   1Password allows `--expires-in` only under 90 days. Without it, the token keeps write access until you delete it.
   [Set a reminder](service-accounts.md#expiry) to replace it.

4. [Register a GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app)
   with no webhook and the repository permission Secrets set to Read and write, and install it on this repository
   only. Keys published to an environment also need Environments set to Read and write. In `rotation`, save its
   Client ID and a private key it generates under the names the workflow reads. The workflow's own `GITHUB_TOKEN`
   can't write secrets.
5. Add the workflow below as `.github/workflows/rotate-keys.yml`, pinned to the keypin version you run on your
   laptop, 0.49.0 or later: earlier versions don't have `--require-adoption`.
6. Every run pushes `.keypin/` to the default branch with the workflow's `GITHUB_TOKEN`, which a rule requiring a pull
   request or a status check rejects. Keep the branch free of such a rule, or keep `.keypin/` on
   [a branch of its own](#a-protected-default-branch).
7. `keypin check` asks for the workflow's two secrets. [Ignore](../reference/secretspec-toml.md#toolkeypin) them:

   ```toml
   [tool.keypin]
   ignore = ["KEYPIN_APP_PRIVATE_KEY", "OP_SERVICE_ACCOUNT_TOKEN"]
   ```

   Or declare them in a profile no app runs with, so `keypin publish --all --profile rotation` writes them and
   `keypin status` shows when they're due. `inherit = false` keeps other profiles' keys out of it, not their vault:
   keep these two in a vault the service account can't read, through a provider of their own, or it can read
   `KEYPIN_APP_PRIVATE_KEY`. In step 3, pipe the token to `secretspec set OP_SERVICE_ACCOUNT_TOKEN --profile rotation`,
   and give each item a [rotated date](../integrations/vaults/1password.md#rotated-date).

   ```toml
   [providers]
   bootstrap = "onepassword://Bootstrap"
   
   [profiles.rotation]
   KEYPIN_APP_PRIVATE_KEY = { description = "GitHub App private key for scheduled rotation" }
   OP_SERVICE_ACCOUNT_TOKEN = { description = "1Password service account for scheduled rotation" }
   
   [profiles.rotation.defaults]
   inherit = false
   providers = ["bootstrap"]
   
   [tool.keypin.rotation.KEYPIN_APP_PRIVATE_KEY]
   publish = [{ to = "github-actions", repo = "acme/web", environment = "rotation" }]
   
   [tool.keypin.rotation.OP_SERVICE_ACCOUNT_TOKEN]
   publish = [{ to = "github-actions", repo = "acme/web", environment = "rotation" }]
   ```

8. Run the workflow with **check setup** checked. `keypin rotate --check` can't see the App's Secrets permission
   without writing a secret, so check that one yourself.

```yaml
name: rotate keys

on:
  schedule:
    - cron: "17 6 * * *"
  workflow_dispatch:
    inputs:
      check_setup:
        description: Check the setup, and rotate nothing
        type: boolean
        default: false
      approve_revoke:
        description: Revoke the old keys waiting for approval
        type: boolean
        default: false
      require_adoption:
        description: Require a workload adoption check before revoking
        type: boolean
        default: false
      key:
        description: With approve revoke, only this key; empty for every key that waits
        type: string

permissions:
  contents: write

concurrency: rotate-keys

jobs:
  rotate:
    runs-on: ubuntu-latest
    environment: rotation
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          ref: ${{ github.event.repository.default_branch }}
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 24
          package-manager-cache: false
      - run: npm install -g keypin@0.49.0 # x-release-please-version
      - id: app
        uses: actions/create-github-app-token@f418cff399f7aef4c2f0ad47e25ca7a6abbdd6fc # v3.4.0
        with:
          client-id: ${{ vars.KEYPIN_APP_CLIENT_ID }}
          private-key: ${{ secrets.KEYPIN_APP_PRIVATE_KEY }}
      - run: gh auth login --hostname github.com --with-token --insecure-storage <<< "$TOKEN"
        env:
          GH_CONFIG_DIR: ${{ runner.temp }}/gh
          TOKEN: ${{ steps.app.outputs.token }}
      - run: |
          if [ "$CHECK" = true ]; then
            keypin rotate --check
          elif [ "$APPROVE" = true ]; then
            ADOPTION=
            [ "$REQUIRE_ADOPTION" = true ] && ADOPTION=--require-adoption
            keypin rotate --approve-revoke ${KEY:+"$KEY"} $ADOPTION
          else
            keypin rotate --due --yes
          fi
        env:
          CHECK: ${{ inputs.check_setup }}
          APPROVE: ${{ inputs.approve_revoke }}
          REQUIRE_ADOPTION: ${{ inputs.require_adoption }}
          KEY: ${{ inputs.key }}
          GH_CONFIG_DIR: ${{ runner.temp }}/gh
          KEYPIN_1PASSWORD: service-account
          OP_SERVICE_ACCOUNT_TOKEN: ${{ secrets.OP_SERVICE_ACCOUNT_TOKEN }}
      - if: always()
        run: |
          git add -- $(git ls-files --others --modified -- .keypin/rotation.json .keypin/status.json)
          git diff --cached --quiet && exit 0
          git config user.name keypin
          git config user.email keypin@users.noreply.github.com
          git commit -m "chore: record key rotation"
          for try in 1 2 3; do git pull --rebase && git push && exit 0; sleep 10; done
          exit 1
```

## A protected default branch

When a rule on the default branch rejects the workflow's push, keep `.keypin/` on a branch no rule covers, such as
`keypin/state`. In the workflow, add `STATE_BRANCH` to the job, restore `.keypin/` after checkout, and replace the
last step:

```yaml
jobs:
  rotate:
    env:
      STATE_BRANCH: keypin/state
    steps:
      # checkout, then:
      - name: Restore keypin state
        run: |
          git fetch --no-tags origin "$STATE_BRANCH"
          git update-ref refs/keypin/state FETCH_HEAD
          git checkout refs/keypin/state -- .keypin
          git reset --quiet -- .keypin
      # setup-node through keypin rotate, then:
      - name: Save keypin state
        if: always()
        run: |
          git worktree add --quiet --detach "$RUNNER_TEMP/state" refs/keypin/state
          cp .keypin/rotation.json .keypin/status.json "$RUNNER_TEMP/state/.keypin/"
          cd "$RUNNER_TEMP/state"
          git add .keypin
          git diff --cached --quiet && exit 0
          git -c user.name=keypin -c user.email=keypin@users.noreply.github.com commit --quiet -m "chore: record key rotation"
          git push origin "HEAD:refs/heads/$STATE_BRANCH"
```

When `keypin rotate --check` asks you to commit `.keypin/`, push it to that branch in place of the default branch:

```sh
git switch -c keypin/state
git add .keypin
git commit -m "chore: record key rotation"
git push -u origin keypin/state
git switch -
```

Before a later `keypin rotate` on your laptop, restore `.keypin/` with
`git fetch origin keypin/state && git checkout FETCH_HEAD -- .keypin`, and afterward commit it to that branch. Don't
run it while the workflow runs: the save step commits on the state it restored, so a run that changed state then
fails to push rather than overwrite yours.

## Other vaults

With Infisical or AWS Secrets Manager, the job signs in with GitHub Actions OIDC in place of step 3's service account,
so the repo stores no vault token. Set up the identity or role on the vault's page
([Infisical](../integrations/vaults/infisical.md#signing-in-from-github-actions),
[AWS Secrets Manager](../integrations/vaults/aws-secrets-manager.md#signing-in-from-github-actions)), with write
access to the keys and their admin keys, and set its variable in the workflow in place of the 1Password ones. Because
the job sets `environment: rotation`, trust the OIDC subject that ends in `:environment:rotation`, not the branch.

With [Bitwarden](../integrations/vaults/bitwarden.md), save the machine account's token in `rotation` as
`BWS_ACCESS_TOKEN`. Set it in the workflow in place of the 1Password variables, and ignore it in place of
`OP_SERVICE_ACCOUNT_TOKEN`.

## Runs

After a successful request with the consumer job's own `<VARIABLE>`, run `keypin verify <VARIABLE> --check <name>` in
that job with the latest `.keypin/rotation.json`. Commit it before approving. Use
`keypin rotate --approve-revoke --require-adoption` when that check gates the revoke.

One recorded check is enough for `--require-adoption`, even when other consumers still use the old key. Check each
consumer separately, using the same `--check` name, and approve only after every one passes. keypin records only the
latest check, so keep track of the others yourself.

`.keypin/` holds short hashes of keys, never their values. In a public repository, anyone can read those, key and
profile names, provider IDs, destinations and their accounts, check names, rotation dates and whether keypin revoked
the old key.
