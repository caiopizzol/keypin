# Rotating a key

`keypin rotate <VARIABLE>` makes a new key at the provider and publishes it to the key's destinations.

Give the key an `issuer` so keypin can make the new key. A Resend key limited to one domain also needs `domain_id`, or
its replacement can send from every domain. This is Resend's table; each section below shows another provider's:

```toml
[profiles.production]
RESEND_API_KEY = { description = "Resend" }

[tool.keypin.production.RESEND_API_KEY.issuer]
kind = "resend"
admin = "op://Acme/resend admin key/credential"
permission = "sending_access"
```

Without an issuer, rotate by hand:

1. Make a new value at the provider.
2. Save it with `secretspec set <VARIABLE> --profile production`, and set its rotated date to today. For a `ref`
   secretspec only reads, such as [AWS Secrets Manager's](../integrations/vaults/aws-secrets-manager.md#addresses),
   change it in the vault, keeping a JSON secret's other keys, and set the date as that page says.
3. Run `keypin publish <VARIABLE>`.
4. Once everything uses the new value, revoke the old one at the provider.

## Neon

Create the two login roles once with SQL, as members of one group role so they keep the same grants:

```sql
CREATE ROLE app NOLOGIN;  -- grant the app's privileges to this role
CREATE ROLE app_a WITH LOGIN IN ROLE app PASSWORD '<password>';
CREATE ROLE app_b WITH LOGIN IN ROLE app PASSWORD '<password>';
```

```toml
[profiles.production]
DATABASE_URL = { description = "Postgres connection string" }

[tool.keypin.production.DATABASE_URL.issuer]
kind = "neon"
admin = "op://Acme/neon api key/credential"
project_id = "quiet-lake-12345678"
branch_id = "br-main-a1b2c3d4"
database = "appdb"
roles = ["app_a", "app_b"]
```

Run migrations after `SET ROLE app`, so tables belong to the group role.

## OpenAI

```toml
[profiles.production]
OPENAI_API_KEY = { description = "OpenAI" }

[tool.keypin.production.OPENAI_API_KEY.issuer]
kind = "openai"
admin = "op://Acme/openai admin key/credential"
project_id = "proj_abc123"
scopes = []
```

OpenAI doesn't show a key's scopes, so set `scopes` to match the old key's, such as `["api.responses.write"]`, or
`[]` for all permissions.

## Supabase

```toml
[profiles.production]
SUPABASE_SECRET_KEY = { description = "Supabase secret key" }

[tool.keypin.production.SUPABASE_SECRET_KEY.issuer]
kind = "supabase"
admin = "op://Acme/supabase token/credential"
project_ref = "abcdefghijklmnopqrst"
```

## Cloudflare

```toml
[profiles.production]
CLOUDFLARE_API_TOKEN = { description = "Cloudflare deploy token" }

[tool.keypin.production.CLOUDFLARE_API_TOKEN.issuer]
kind = "cloudflare"
admin = "op://Acme/cloudflare token maker/credential"
```

A deploy token needs the [Workers role](https://developers.cloudflare.com/workers/authorization/workers/) Admin to
create a Worker, and Editor to deploy one that exists. Once the Worker exists, replace an Admin token with an Editor
one.

### R2

```toml
[profiles.production]
R2_SECRET_ACCESS_KEY = { description = "R2 secret access key" }
R2_ACCESS_KEY_ID = { description = "R2 access key ID" }

[tool.keypin.production.R2_SECRET_ACCESS_KEY.issuer]
kind = "cloudflare-r2"
account_id = "0123456789abcdef0123456789abcdef"
admin = "op://Acme/cloudflare token maker/credential"
key_id = "R2_ACCESS_KEY_ID"
```

`admin` needs **Account API Tokens** Edit on `account_id`. Give `R2_ACCESS_KEY_ID` the same destinations as the
secret. A destination without batch writes, such as GitHub Actions, gets the two one after the other, so pause new
runs there until the rotation finishes.

## OpenRouter

```toml
[profiles.production]
OPENROUTER_API_KEY = { description = "OpenRouter" }

[tool.keypin.production.OPENROUTER_API_KEY.issuer]
kind = "openrouter"
admin = "op://Acme/openrouter management key/credential"
```

## Google Cloud

```toml
[profiles.production]
GOOGLE_MAPS_API_KEY = { description = "Google Maps" }

[tool.keypin.production.GOOGLE_MAPS_API_KEY.issuer]
kind = "google"
admin = "op://Acme/google key maker/credential"
project_number = "481537286014"
```

## Google Cloud service account keys

```toml
[profiles.production]
GOOGLE_APPLICATION_CREDENTIALS = { description = "Service account key file" }

[tool.keypin.production.GOOGLE_APPLICATION_CREDENTIALS.issuer]
kind = "google-service-account"
admin = "op://Acme/google key admin/credential"
```

## ElevenLabs

```toml
[profiles.production]
ELEVENLABS_API_KEY = { description = "ElevenLabs" }

[tool.keypin.production.ELEVENLABS_API_KEY.issuer]
kind = "elevenlabs"
admin = "op://Acme/elevenlabs admin key/credential"
```

The free plan has no service accounts, so keypin can't rotate its keys.

## AWS

```toml
[profiles.production]
AWS_SECRET_ACCESS_KEY = { description = "AWS secret access key" }
AWS_ACCESS_KEY_ID = { description = "AWS access key ID" }

[tool.keypin.production.AWS_SECRET_ACCESS_KEY.issuer]
kind = "aws"
admin = "op://Acme/aws admin/credential"
key_id = "AWS_ACCESS_KEY_ID"
```

## SendGrid

```toml
[profiles.production]
SENDGRID_API_KEY = { description = "SendGrid" }

[tool.keypin.production.SENDGRID_API_KEY.issuer]
kind = "sendgrid"
admin = "op://Acme/sendgrid admin key/credential"
```

## Twilio

```toml
[profiles.production]
TWILIO_API_SECRET = { description = "Twilio API key secret" }
TWILIO_API_KEY = { description = "Twilio API key SID" }

[tool.keypin.production.TWILIO_API_SECRET.issuer]
kind = "twilio"
admin = "op://Acme/twilio admin/credential"
key_id = "TWILIO_API_KEY"
```

## xAI

```toml
[profiles.production]
XAI_API_KEY = { description = "xAI" }

[tool.keypin.production.XAI_API_KEY.issuer]
kind = "xai"
admin = "op://Acme/xai management key/credential"
```

## MongoDB Atlas

```toml
[profiles.production]
MONGODB_URI = { description = "MongoDB connection string" }

[tool.keypin.production.MONGODB_URI.issuer]
kind = "mongodb-atlas"
admin = "op://Acme/atlas service account/credential"
client_id = "mdb_sa_id_..."
project_id = "5f1a2b3c4d5e6f7a8b9c0d1e"
```

A changed password stops the old one at once, so keypin makes a new database user each time: `app`, then `app-b`,
`app-a`, `app-b`.

## random

For a secret your app makes itself, such as `AUTH_SECRET` or `SESSION_SECRET`:

```toml
[profiles.production]
AUTH_SECRET = { description = "Session signing secret" }

[tool.keypin.production.AUTH_SECRET.issuer]
kind = "random"
```

Don't use `random` in a Better Auth app, even for `AUTH_SECRET`: Better Auth encrypts stored data with its secret,
and a new value can't read it. Add a version to
[`BETTER_AUTH_SECRETS`](https://better-auth.com/docs/reference/options#secrets) by hand instead.
