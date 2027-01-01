#!/bin/sh
found=$(git ls-files --cached --others --exclude-standard -- '*.js' '*.mjs' '*.cjs' '*.jsx' '*.tsx' '*.mts' '*.cts')
[ -z "$found" ] && exit 0
echo 'Every check here matches .ts files only, so other extensions escape them. Rename these to .ts:' >&2
echo "$found" >&2
exit 1
