# Your first project

Publish a Resend sending key and rotate it for the first time.

1. Run `secretspec init` in the project's root folder. It declares each name in `.env`. Remove names that aren't
   keys, such as `PORT`, and add an empty `[profiles.production]` for publishing.

2. Run `keypin check` and do its steps in order. Run it again after each change.

3. Once `secretspec.toml` names your vault, copy the values in `.env` into it, remove the lines `secretspec import`
   copied, and run your app with them. For `wrangler dev`, see
   [Troubleshooting](../reference/troubleshooting.md#wrangler-dev).

   ```sh
   secretspec import dotenv:.env
   secretspec run -- npm run dev
   ```

4. Add the TOML `keypin check` prints for your production keys, save each value in your vault, then publish. A
   secret that is only in GitHub or Cloudflare can't be read back, so make a new key at the provider for it.

   ```sh
   secretspec set RESEND_API_KEY --profile production
   keypin publish --all
   ```

5. Save a separate full-access Resend key from the same team in its own vault item. Copy the
   [Resend issuer table](../guides/rotating-a-key.md) into `secretspec.toml`. Set `admin` to
   [the item's address](../reference/secretspec-toml.md#where-each-value-lives). Keep `permission = "sending_access"`
   for the key your app uses.

6. Rotate the sending key.

   ```sh
   keypin rotate RESEND_API_KEY
   ```

   Redeploy each app and check that it sends mail with the new key. Once nothing uses the old key, delete it at
   [Resend](https://resend.com/api-keys) yourself: this first time, keypin doesn't know which key it replaced.

See [Scheduled rotation](../guides/scheduled-rotation.md) to run this in GitHub Actions.
