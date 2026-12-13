# Moving off env files

secretspec moves the values in an env file into your vault, and `keypin check` prints the commands to move each
file's keys.

Once a file's keys are in your vault:

- Give each key a rotated date, as `keypin status` says, so it can tell when the key is due.
- Remove the lines you imported, or delete the file when nothing else is in it. A `.dev.vars` file has to go
  entirely: see [`wrangler dev`](../reference/troubleshooting.md#wrangler-dev).
