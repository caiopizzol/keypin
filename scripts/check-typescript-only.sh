#!/bin/sh
found=$(git ls-files --cached --others --exclude-standard -- ':(icase)*.js' ':(icase)*.mjs' ':(icase)*.cjs' ':(icase)*.jsx' ':(icase)*.ts' ':(icase)*.tsx' ':(icase)*.mts' ':(icase)*.cts' ':(exclude)*.ts')
[ -z "$found" ] && exit 0
echo 'Some checks here match .ts files only, so other extensions escape them. Rename these to .ts:' >&2
echo "$found" >&2
exit 1
