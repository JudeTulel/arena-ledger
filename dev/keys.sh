#!/usr/bin/env bash
# Create the throwaway dev keys in the gnokey keybase (idempotent).
# Never put a real key here: the passphrase is a constant in lib.sh.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

for k in p1 p2 p3 p4 p5; do
  make_key "$k"
done

printf 'dev keys in %s (passphrase: %s)\n' "$GNOKEY_HOME" "$PASS"
for k in p1 p2 p3 p4 p5; do
  printf '  %-3s %s\n' "$k" "$(addr "$k")"
done
