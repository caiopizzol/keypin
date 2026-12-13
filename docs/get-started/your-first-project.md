# Your first project

This page takes one project from `secretspec init` to its first publish. Run each command in the project's root
folder.

1. `secretspec init` declares each name in `.env`. Delete the ones that aren't keys, such as `PORT`, and add an
   empty `[profiles.production]`: keypin publishes from it.

   ```sh
   secretspec init
   ```

2. Run `keypin check` and do its steps in order. Run it again after each change.

   ```sh
   keypin check
   ```

3. Once `secretspec.toml` names your vault, copy the values in `.env` into it, remove the lines `secretspec import`
   copied, and run your app with them. For `wrangler dev`, see
   [Troubleshooting](../reference/troubleshooting.md#wrangler-dev).

   ```sh
   secretspec import dotenv:.env
   secretspec run -- npm run dev
   ```

4. Add the TOML `keypin check` prints for your production keys, then save each value in your vault. A secret that is
   only in GitHub or Cloudflare can't be read back, so make a new key at the provider for it.

   ```sh
   secretspec set STRIPE_API_KEY --profile production
   ```

5. Publish, and answer `y`.

   ```sh
   keypin publish --all
   ```

To rotate a key, see [Rotating a key](../guides/rotating-a-key.md) and
[Scheduled rotation](../guides/scheduled-rotation.md).
