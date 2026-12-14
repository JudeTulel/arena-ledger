#!/usr/bin/env bash
# Top up gnodev wallets to 100 GNOT so testing can continue after a restart.
#
# Usage:
#   dev/fund.sh --known                  # every wallet known to have played
#   dev/fund.sh g1address [g1address...] # specific wallets
#   TARGET_GNOT=250 dev/fund.sh --known  # different target
#
# gnodev is memory-only: every restart (including a contract hot-reload) wipes
# balances. Run this after the devnet comes back up.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(dirname "$here")"
rpc="${RPC:-http://127.0.0.1:26657}"
key="${KEY:-p1}"
pass="${DEVNET_PASSPHRASE:-arena1234}"
target_ugnot=$(( ${TARGET_GNOT:-100} * 1000000 ))
export PATH="$PATH:$HOME/.hermes/tools/gopath/bin"

balance() {
  curl -s -m 6 "$rpc/abci_query?path=%22auth/accounts/$1%22" |
    python3 -c 'import sys,json,base64
d = json.load(sys.stdin)["result"]["response"]["ResponseBase"]
data = d.get("Data")
if not data:
    print(0)
    exit()
acc = json.loads(base64.b64decode(data).decode())
coins = acc.get("BaseAccount", {}).get("coins", "") or "0ugnot"
print(int("".join(ch for ch in coins if ch.isdigit()) or 0))'
}

fund() {
  local addr="$1" have need
  have=$(balance "$addr")
  if [ "$have" -ge "$target_ugnot" ]; then
    printf '%-46s %8.3f GNOT  ok\n' "$addr" "$(echo "scale=3; $have/1000000" | bc)"
    return
  fi
  need=$(( target_ugnot - have ))
  if echo "$pass" | gnokey maketx send -to "$addr" -send "${need}ugnot" \
      -gas-fee 20000000ugnot -gas-wanted 2000000 \
      -broadcast -chainid dev -remote "tcp://${rpc#http://}" \
      -insecure-password-stdin "$key" >/dev/null 2>&1; then
    printf '%-46s %8.3f GNOT  +%.3f\n' "$addr" "$(echo "scale=3; $have/1000000" | bc)" "$(echo "scale=3; $need/1000000" | bc)"
  else
    printf '%-46s FAILED (is the devnet up and %s unlocked?)\n' "$addr" "$key" >&2
    return 1
  fi
}

if [ "${1:-}" = "--known" ]; then
  mapfile -t wallets < <(grep -vE '^\s*(#|$)' "$here/known-wallets.txt")
else
  wallets=("$@")
fi

[ ${#wallets[@]} -gt 0 ] || { echo "usage: dev/fund.sh --known | dev/fund.sh <address>..." >&2; exit 2; }

for addr in "${wallets[@]}"; do
  fund "$addr"
  sleep 1
done
