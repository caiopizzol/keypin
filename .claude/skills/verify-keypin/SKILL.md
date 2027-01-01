---
name: verify-keypin
description: Run the keypin CLI in a real terminal with fake outside services, and check what a developer sees and what it writes. Use after changing a command's terminal output, prompts or exit codes.
metadata:
  internal: "true"
---

# Verify keypin in a terminal

Check a command with `apps/cli/tests/terminal/drive.ts`. `OPTIONS` in that file lists its options. Never run the
real `keypin` binary or `apps/cli/src/main.ts` to check output: the 1Password SDK reaches the real desktop app even
with a sandboxed HOME.

```sh
bun apps/cli/tests/terminal/drive.ts --scenario ready --answer y publish STRIPE_KEY
```

Lock it in with a journey in `apps/cli/tests/terminal/journeys.test.ts`, or in `rotations.test.ts` beside it, which
records a full rotation. Undo your source change once and confirm the new test fails, so you know it checks the change.

```sh
bun --bun vp test apps/cli/tests/terminal
```
