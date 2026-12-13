---
name: "keypin"
tagline: "Rotate a key everywhere it's used."
specVersion: "0.3.0"
version: 1
language: en
---

# keypin

How keypin talks about itself. What it does is in the [README](README.md).

## Strategy

Direction: rotation at the provider and publishing to destinations, in every repo, on a schedule in your own CI.

### Audience

Anyone building software with coding agents, from one developer to a company. An agent creates a provider key in
minutes, so a team ends up with dozens of keys across many repos, each copied to CI and hosting. They meet keypin in a
moment: a key may have leaked, a key is due, someone left the team, or an auditor asks when a key last changed. They
keep secrets in a vault and distrust tools that ask to hold them. Not for teams that want a hosted secrets manager.

### Positioning

Rotation for keys that live in many places. Not a secrets manager, not a vault, not a server.

- "Everywhere" means every destination in `secretspec.toml`, never a copy the file doesn't list.
- `secretspec.toml` holds names and places, never values.
- The CLI needs no keypin server and no keypin account. The hosted console is optional and only reads: `secretspec.toml`,
  workflow files, and secret names and dates, never a value.
- Scheduled rotation runs in your own CI, never on keypin's servers.
- keypin doesn't detect leaks. It replaces a key once you know or suspect one. Never promise that a key can't leak: a
  running command still holds it.

### Personality

The careful operator. Exact, plain, cautious, quiet. Not alarmist, not clever, not salesy. keypin never sounds like a
security vendor, a hosted platform, or a growth product.

- Unix man pages: borrow the exactness and the habit of saying what a command does not do. Not their density.
- A good README: borrow the plain sentences and the install line up front. Not the length.
- Anti-reference, security-vendor marketing: no shields, padlocks, "military-grade", or selling fear.

## Voice

When a key has to change, we replace it at the provider and everywhere it's used, and we tell you exactly what we
read, what we write, and what we never touch. Essence: one key, changed everywhere.

- Headline, everywhere, and short description: "Rotate a key everywhere it's used."
- Pillars: rotation (a new key at the provider, saved to your vault and published everywhere it's used); across
  projects (`keypin status` and the console show what's due, overdue or unpublished in every repo); approval (a plan
  before every write, and the old key revoked only after you approve).
- Phrases: "This key may have leaked." "This key is due." "Someone left the team." "Names, never values." "A plan
  before every write."

### Rules

- Say what a command does, then what it does not do.
- Name the command, the file, or the field, in code formatting.
- Short sentences, sentence case, no exclamation marks, no emoji.
- Claim only what the code does today. The README names only the issuers keypin rotates and the destinations it
  publishes to.
- A sentence is wrong if it would need a value to be true, or a superlative to be interesting.
- Name the category, never a competitor: Infisical and Doppler are vaults keypin reads.
- Say "your vault". Name 1Password only where a reader needs to know which vault works today.
- The name is always lowercase: keypin.

| We say                          | We never say                |
| ------------------------------- | --------------------------- |
| "Nothing to leave on a laptop." | "Bank-grade security."      |
| "It waits for you to answer y." | "Your keys can never leak." |

| Concept                             | We call it        | Not                       |
| ----------------------------------- | ----------------- | ------------------------- |
| A credential an app reads           | key               | token, env var            |
| Writing a key to a destination      | publish           | sync                      |
| `secretspec.toml`                   | `secretspec.toml` | config, manifest, the map |
| GitHub Actions, a Cloudflare Worker | destination       | target, sink              |
| An entry in your vault              | vault item        | entry, record             |

## Visual

Use the logo in `.github/assets/` as it is: never redraw the mark, smooth its pixels, or recolor it.

- Ink `#121311`: text, the mark and dark grounds. Never pure black.
- Paper `#F4F3EE`: the light ground. Never pure white.
- Green `#0B6E36`, or `#3FD07A` on Ink: the mark and what is checked, used sparingly.

No gradients and no second accent. No brand typeface. Words use the system sans-serif (`ui-sans-serif, -apple-system,
"Segoe UI", Helvetica, Arial, sans-serif`); commands and names use the system monospace (`ui-monospace, "SF Mono",
Menlo, Consolas, monospace`). Art direction: a careful tool's README, printed: Ink on Paper, one Green, pixel grid,
no ornament, and the install command as the centerpiece.
