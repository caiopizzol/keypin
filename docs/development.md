# Development

```sh
git clone https://github.com/caiopizzol/keypin.git ~/keypin
cd ~/keypin
bunx --package vite-plus@1.5.1 vp install
alias keypin='bunx bun@1.4.4 --no-env-file ~/keypin/apps/cli/src/main.ts'
```

## Guardrails

`bun run check` fails when code breaks a guardrail, and its error says what to do. Two need more:

- Errors are classified by type, because message wording changes and breaks a text match silently. Match a
  third-party error's text only where you translate it into a typed error, and list that file in
  `TEXT_MATCH_ALLOWED` in `lint-plugin.ts`.
- Fix a knip finding by removing the `export`, the file or the dependency, not by ignoring it in `knip.json`.

### Files keypin reads back

Another keypin version may read the state, registry, rotation and status files this one writes. When a field is no
longer needed, keep writing it, with a value older readers accept such as `[]`, until the oldest keypin you support
reads the file without it. Only then delete it from `packages/core/tests/formats/`. After each release, run
`bun packages/core/tests/formats.ts` to record the files.

## Binary

The binary refuses `BUN_OPTIONS`, `BUN_INSPECT` and `BUN_INSPECT_CONNECT_TO` to catch a setting left in a shell
profile. It isn't a security boundary: anyone who can set your environment can already run code as you.
