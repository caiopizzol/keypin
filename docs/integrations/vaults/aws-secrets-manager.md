# AWS Secrets Manager

keypin reads and rotates keys in [AWS Secrets Manager](https://aws.amazon.com/secrets-manager/), whole secrets or one
key of a JSON secret.

## Addresses

The provider is in [secretspec.toml](../../reference/secretspec-toml.md). With `ref`, `item` is the secret's name, and
`field` is one key of a JSON secret. secretspec only reads such a key. To change it by hand, keep the secret's other
keys, and set the tag `keypin-rotated:<key>` on the secret to the day, as `YYYY-MM-DD`.

## Permissions

keypin needs `secretsmanager:GetSecretValue`, `DescribeSecret` and `ListSecretVersionIds` to read, and
`PutSecretValue` and `TagResource` to rotate, plus `kms:Decrypt` and `kms:GenerateDataKey` on the secret's key if
it isn't the AWS managed one.

## Signing in from GitHub Actions

A job, such as [scheduled rotation](../../guides/scheduled-rotation.md), can sign in with OIDC, so the repo stores no
AWS keys:

1. Add GitHub as an identity provider, once per AWS account:

   ```sh
   aws iam create-open-id-connect-provider --url https://token.actions.githubusercontent.com \
     --client-id-list sts.amazonaws.com
   ```

2. Create a role that only your repo's branch can assume, with the permissions above. Its trust policy names the
   branch:

   ```json
   "Condition": {
     "StringEquals": {
       "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
       "token.actions.githubusercontent.com:sub": "repo:owner@123456/repo@456789:ref:refs/heads/main"
     }
   }
   ```

   Repos created after July 15, 2026, and older repos that opted in or were renamed or transferred since, include
   the owner and repo IDs, which `gh api repos/owner/repo --jq '"\(.owner.id) \(.id)"'` prints. Other repos use
   `repo:owner/repo:ref:refs/heads/main`. For a job with a GitHub `environment`, replace `:ref:refs/heads/main` with
   `:environment:<name>`, and limit the branch with the environment's deployment rules.

3. Give the job `permissions: id-token: write`, and set `KEYPIN_AWS_ROLE_ARN` to the role's ARN.

For another audience, set `KEYPIN_AWS_AUDIENCE`, and add it to both the trust policy and the identity provider
(`aws iam add-client-id-to-open-id-connect-provider`). If other steps need AWS credentials too, sign the job in with
[`aws-actions/configure-aws-credentials`](https://github.com/aws-actions/configure-aws-credentials) and leave
`KEYPIN_AWS_ROLE_ARN` unset.
