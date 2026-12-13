# Troubleshooting

Fixes for problems that keypin's errors don't cover.

## `wrangler dev`

`wrangler dev` gives the Worker an environment variable only when its name is in the config's `secrets.required`,
and only when there's no `.dev.vars` file. To use the keys from your vault:

1. List each secret under `secrets.required` in the wrangler config.
2. Move the secrets in `.dev.vars` to your vault and give each plain setting a new home, then delete the file. Pass
   a plain setting with `wrangler dev --var NAME:value`, never a secret: the value would show in the process list
   and shell history.
3. Run `secretspec run -- wrangler dev`.

## Signing in to Cloudflare

keypin signs in with `wrangler login`, or with `KEYPIN_CLOUDFLARE_API_TOKEN` set to a token with the
[Workers role](https://developers.cloudflare.com/workers/authorization/workers/) Editor, which older tokens call
Workers Scripts Edit. keypin never signs in with `CLOUDFLARE_API_TOKEN`: that stays a key `secretspec.toml` can
declare.
