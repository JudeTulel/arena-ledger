#!/usr/bin/env bash
# Arena Ledger local dev environment — shared helpers.
# Sourced by the scripts in this directory; not meant to be run directly.

set -euo pipefail

GNO_DEV_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export GNO_DEV_DIR
REPO_DIR="$(cd "$GNO_DEV_DIR/.." && pwd)"
export REPO_DIR
WORKSPACE="$GNO_DEV_DIR/workspace"
export WORKSPACE
GNOKEY_HOME="${GNOKEY_HOME:-$HOME/.config/gno}"
export GNOKEY_HOME
RPC="${GNO_LOCAL_RPC:-http://127.0.0.1:26657}"
WEB="${GNO_LOCAL_WEB:-http://127.0.0.1:8888}"
CHAIN_ID="${GNO_LOCAL_CHAIN_ID:-dev}"
PASS="${ARENA_DEV_PASSPHRASE:-arena1234}"
ONYX_RPC="${GNO_REMOTE_RPC:-https://rpc.onyx.testnets.gno.land:443}"
PID_FILE="$GNO_DEV_DIR/.gnodev.pid"
LOG_FILE="$GNO_DEV_DIR/.gnodev.log"

# Realm paths. The onyx address is deliberately reused so that the shipped
# game client, docs and deployment scripts see identical paths locally.
ONYX_ADDR="${ARENA_REALM_ADDR:-g16aehkv63k62ege7z7c7g5zc58mljklvtdkxd3u}"
ARENA_PKG="gno.land/r/$ONYX_ADDR/arena"
REWARDS_PKG="gno.land/r/$ONYX_ADDR/arena_rewards"

export PATH="$HOME/.gno/bin:$PATH"

die() { echo "error: $*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "'$1' not found on PATH"; }

# --- chain / node -----------------------------------------------------------

node_up() {
  local i
  for i in 1 2 3; do
    curl -fsS -o /dev/null --max-time 2 "$RPC/status" 2>/dev/null && return 0
    sleep 0.4
  done
  return 1
}

wait_node() {
  local i
  for i in $(seq 1 60); do
    node_up && return 0
    sleep 0.5
  done
  return 1
}

# --- keys -------------------------------------------------------------------

# keylist — one "name address" line per key in the dev keybase.
keylist() {
  printf '%s\n' "$PASS" |
    gnokey list -insecure-password-stdin -home "$GNOKEY_HOME" 2>/dev/null |
    sed -n 's/.*[0-9]\+\. \([a-z0-9_-]*\) (local) - addr: \([a-z0-9]*\).*/\1 \2/p'
}

make_key() {
  local name="$1"
  if keylist | awk '{print $1}' | grep -qx "$name"; then
    return 0
  fi
  printf '%s\n%s\n' "$PASS" "$PASS" |
    gnokey add "$name" -insecure-password-stdin -nobackup -force \
      -home "$GNOKEY_HOME" >/dev/null 2>&1 || die "could not create key $name"
}

# addr <key-name> -> bech32 address (empty when the key is missing)
addr() {
  local a
  a=$(keylist | awk -v k="$1" '$1 == k {print $2; exit}')
  printf '%s' "$a"
}

# --- transactions -----------------------------------------------------------

# tx <key> <pkgpath> <func> [args...]
# Optional env: SEND (e.g. 5000ugnot), GAS_FEE, GAS_WANTED.
tx() {
  local key="$1" pkg="$2" fn="$3"; shift 3
  local args=() a
  for a in "$@"; do args+=("-args" "$a"); done
  local extra=()
  if [ -n "${SEND:-}" ]; then extra+=("-send" "$SEND"); fi
  local out attempt
  # gnodev restarts its in-process node on every file reload, so a tx that
  # lands mid-reload sees 502/connection refused. Retry those, never a revert.
  for attempt in 1 2 3; do
    if out=$(printf '%s\n' "$PASS" | gnokey maketx call \
        -home "$GNOKEY_HOME" -remote "$RPC" -chainid "$CHAIN_ID" \
        -pkgpath "$pkg" -func "$fn" "${args[@]}" "${extra[@]}" \
        -gas-fee "${GAS_FEE:-1000000ugnot}" -gas-wanted "${GAS_WANTED:-10000000}" \
        -insecure-password-stdin -broadcast=true "$key" 2>&1); then
      return 0
    fi
    case "$out" in
      *502*|*"connection refused"*|*"unable to send request"*|*EOF*)
        sleep 2
        ;;
      *)
        printf '%s\n' "$out"
        return 1
        ;;
    esac
  done
  printf '%s\n' "$out"
  return 1
}

# tx_fails <key> <pkg> <func> [args...] — succeeds only if the call reverted.
tx_fails() {
  local out
  if out=$(tx "$@"); then
    echo "UNEXPECTED SUCCESS"
    return 1
  fi
  printf '%s\n' "$out" | tr '\n' ' ' | sed 's/  */ /g'
  return 0
}

# --- queries ----------------------------------------------------------------

# qeval <pkgpath> <expr> -> bare result, e.g. "(12000 int64)"
# The node wants "<pkgpath>.<expression>".
qeval() {
  gnokey query vm/qeval -remote "$RPC" -data "$1.$2" 2>&1 |
    sed -n 's/^data: //p' | head -5 || true
}

# qint <pkgpath> <expr> -> integer result only (empty when the call errors)
qint() {
  qeval "$1" "$2" | sed -n 's/^(\(-\{0,1\}[0-9][0-9]*\)[^)]*).*/\1/p' | head -1
}

qrender() {
  gnokey query vm/qrender -remote "$RPC" -data "$1:" 2>&1 | sed -n '/^data:/,$p'
}

# bank_ugnot <bech32> -> balance in ugnot as an integer
bank_ugnot() {
  local raw amount denom total=0
  # Balances are queried by path, e.g. bank/balances/g1...
  raw=$(gnokey query "bank/balances/$1" -remote "$RPC" 2>/dev/null |
    sed -n 's/^data: //p' | tr -d '"' || true)
  for amount in $raw; do
    case "$amount" in
      *ugnot) total=$((total + ${amount%ugnot})) ;;   # check ugnot before gnot
      *gnot)  total=$((total + ${amount%gnot} * 1000000)) ;;
    esac
  done
  printf '%s' "$total"
}

# render_row <pkgpath> <address>
# The leaderboard row for an address: level xp kills wins balance.
render_row() {
  qrender "$1" |
    sed -n '/^data:/,$p' | sed '1s/^data: //' |
    awk -F'|' -v a="$2" '$3 ~ a {for (i = 4; i <= 8; i++) gsub(/ /,"",$i);
      print $4, $5, $6, $7, $8; exit}'
}

# realm_addr <pkgpath> — bech32 address the chain derives for the package.
realm_addr() {
  python3 "$GNO_DEV_DIR/lib/pkgaddr.py" "$1"
}

# wait_realm <pkg> <cheap-getter> — block until the VM answers a query, so a
# suite never starts while gnodev is still replaying or reloading.
wait_realm() {
  local i
  for i in $(seq 1 30); do
    [ -n "$(qeval "$1" "$2" 2>/dev/null)" ] && return 0
    sleep 1
  done
  return 1
}

# --- assertions -------------------------------------------------------------

PASSED=0
FAILED=0
FAIL_NAMES=()

check_eq() { # check_eq <label> <expected> <actual>
  if [ "$2" = "$3" ]; then
    PASSED=$((PASSED + 1))
    printf '  ok   %-52s %s\n' "$1" "${3:-<empty>}"
  else
    FAILED=$((FAILED + 1))
    FAIL_NAMES+=("$1")
    printf '  FAIL %-52s got %s, want %s\n' "$1" "${3:-<empty>}" "${2:-<empty>}"
  fi
}

check_contains() { # check_contains <label> <needle> <haystack>
  case "$3" in
    *"$2"*) PASSED=$((PASSED + 1)); printf '  ok   %-52s %s\n' "$1" "$2" ;;
    *) FAILED=$((FAILED + 1)); FAIL_NAMES+=("$1")
       printf '  FAIL %-52s missing "%s" in: %.90s\n' "$1" "$2" "$3" ;;
  esac
}

# check_fail <label> <key> <pkg> <func> [args...] — asserts the call reverts.
check_fail() {
  local label="$1"; shift
  local out
  if out=$(tx_fails "$@"); then
    PASSED=$((PASSED + 1))
    printf '  ok   %-52s reverted\n' "$label"
    printf '       %s\n' "$(printf '%s' "$out" | sed 's/^.*panic: //' | cut -c1-110)"
  else
    FAILED=$((FAILED + 1))
    FAIL_NAMES+=("$label")
    printf '  FAIL %-52s expected a revert, call succeeded\n' "$label"
  fi
}

summary() {
  local total=$((PASSED + FAILED))
  echo
  echo "$PASSED/$total assertions passed"
  if [ "$FAILED" -gt 0 ]; then
    printf 'failed: %s\n' "${FAIL_NAMES[*]}"
    return 1
  fi
  return 0
}

# --- misc -------------------------------------------------------------------

# chain_now — the node's block time in unix seconds. The local chain can lag
# wall clock when empty blocks are disabled, so always gate on this.
chain_now() {
  curl -s --max-time 3 "$RPC/status" |
    python3 -c 'import sys, json, datetime; d = json.load(sys.stdin)["result"]["sync_info"]["latest_block_time"]; print(int(datetime.datetime.strptime(d[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=datetime.timezone.utc).timestamp()))'
}

# wait_chain_time <unix-seconds> [max-seconds]
wait_chain_time() {
  local target="$1" limit="${2:-180}" start
  start=$(date +%s)
  while :; do
    [ "$(chain_now)" -ge "$target" ] && return 0
    [ $(( $(date +%s) - start )) -ge "$limit" ] && return 1
    sleep 2
  done
}

now_hour_utc() { date -u +%H | sed 's/^0*//'; }

is_boost_hour() {
  case "$(now_hour_utc)" in 6|12|18) return 0 ;; *) return 1 ;; esac
}
