# Arena Rewards on Onyx

The realm uses native ugnot (1 GNOT = 1,000,000 ugnot). Onyx Quick Play costs 2 GNOT per seat. For a paid private room, select **Monetise room** under **Private Rooms**, select **Host Room**, and set the price in GNOT. The host pays the same fixed price as every entrant. `OpenPaid` accepts the price in ugnot, from 1 to 1,000,000,000,000. Players can enter the 12-character code under **Join Room** and see the on-chain price before paying.

Upon settlement, Quick Play puts 40% of each entry into the community pool. Paid private rooms send 3% of the combined entries directly to the deployer's wallet. The community share per Quick Play entry and the private room fee are rounded down to whole ugnot. The rest funds ranked prizes. An expired match returns the full entry price to each wallet and releases any reserved Quick Play boost.

Reward matches lock 3–10 wallets. Quick Play uses a shared public match with a minimum of three. A seated player can start a ready public match. Private matches use a 12-character code and only the match creator can start. Once started, the roster is fixed and the round lasts 60 seconds. The game sends the peer-reported kills and deaths to the end screen. Each wallet can approve one table by transaction. The realm computes a strict majority against the frozen roster and credits 60%, 30%, and 10% of the prize pool to the top three. Earlier roster seats break kill ties. Integer rounding remainder goes to first place.

Call `Expire` after ten minutes without launch or ten minutes after the round ends without a majority. Expiry and settlement allocate balances for users to withdraw using `ClaimRewards`. Claims are available even if the host or PeerJS lobby is gone. Reopen the match by code under **Onyx Matches**.

## Deploy and test

Use Gno and gnokey v1.8.1. Run `gno lint .` and `gno test .` in this directory with the matching Gno source tree available.

From the repository root, copy `.env.example` to `.env` and set `GNO_DEPLOYER_KEY` to your funded Onyx gnokey key alias. Use a package path in a namespace that key controls. If the package path is already deployed, choose a fresh path. Keep `GNO_PKG_PATH` and the module path in `contracts/rewards/gnomod.toml` identical. Your private key stays in the local gnokey keybase.

In PowerShell, run a dry run and use the output to confirm the gas settings and storage cost. [Gno deployment and fees](https://docs.gno.land/resources/gas-fees/)

```powershell
$deploy = Get-Content -Raw .env | ConvertFrom-StringData
$addPkg = @(
  '-pkgpath', $deploy.GNO_PKG_PATH,
  '-pkgdir', $deploy.GNO_PKG_DIR,
  '-remote', $deploy.GNO_RPC_URL,
  '-chainid', $deploy.GNO_CHAIN_ID,
  '-gas-wanted', $deploy.GNO_GAS_WANTED,
  '-gas-fee', $deploy.GNO_GAS_FEE
)
gnokey maketx addpkg @addPkg -simulate only $deploy.GNO_DEPLOYER_KEY
```

When the dry run succeeds, deploy and query the realm.

```powershell
gnokey maketx addpkg @addPkg $deploy.GNO_DEPLOYER_KEY
gnokey query vm/qrender -data ($deploy.GNO_PKG_PATH + ':') -remote $deploy.GNO_RPC_URL
```

Once the realm is enabled and the query returns **Arena Rewards**, paste its package path into the `arena:rewards-realm` meta tag in `game/index.html`. GitHub Pages serves static files, so this meta tag supplies the browser configuration. Serve the game over HTTPS for a live Adena test.

Test with three separate funded Adena wallets. Open a private match at a custom price such as 0.002501 GNOT and verify that all three wallets send exactly `2501ugnot`. Repeat with Onyx Quick Play at `2000000ugnot`. Start each round and enter the arena. Review the same score table with two wallets, select **Sign to approve result**, and confirm each transaction in Adena. Verify a winning wallet's claim on Onyx. Use another match to test expiry and refund at the custom price.

## Automatic Quick Play boosts

When a Quick Play match starts, the realm locks the roster and checks the available community pool. The base prize pool is **1.2 GNOT per seated player**, so the threshold is 3.6 GNOT for three players, 6 GNOT for five, and 12 GNOT for ten. If the community pool covers that amount, the realm reserves the full bonus and doubles the prizes. A match that falls below the threshold starts with its usual prizes.

Reservations reduce the balance available to other matches immediately. The current match's 40% contribution enters the community pool only when its result settles. Expiry releases the reserved bonus and refunds every entry in full. Paid private rooms are outside the boost system. The start transaction handles the check automatically.

PeerJS reports are unverified gameplay claims, and a colluding majority can approve inaccurate scores. Keep stakes testnet-only and use independent replay verification before sponsoring prizes.
