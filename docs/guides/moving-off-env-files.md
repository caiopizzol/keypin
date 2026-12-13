# Moving off env files

secretspec moves the values in an env file into your vault, and `keypin check` prints the commands to move each
file's keys.

Once a file's keys are in your vault:

- Give each key a rotated date, so `keypin status` can tell when it's due. See your vault's page, such as
  [1Password](../integrations/vaults/1password.md#rotated-date).
- Remove the lines you imported, or delete the file when nothing else is in it. A `.dev.vars` file has to go
  entirely: see [`wrangler dev`](../reference/troubleshooting.md#wrangler-dev).
