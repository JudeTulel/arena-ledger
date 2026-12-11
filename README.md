# Arena Ledger

Arena Ledger is a browser-based Three.js arena FPS with three battlegrounds, three operatives, rifle-first weapon loadouts, slide and dash movement, XP unlocks and animated low-poly soldiers.

## Play

Serve the `game/` directory over HTTP, or open the published [GitHub Pages game](https://judetulel.github.io/arena-ledger/). Choose a loadout and select **Quick Play → Play free** to queue for a shared-room match with at least three compatible players. **Practice vs Bots** starts a local match immediately. Controls include WASD to move, Space to jump, Shift to slide, E to dash, mouse to aim, left click to fire, R to reload and 1–6 to switch weapons.

Demo tokens are local browser progression: kills grant 1.2 and deaths deduct 1.2. Automatic respawn requires a pre-death balance of at least 2.0; otherwise, use the game-only demo top-up to reach 2.0 before choosing **Respawn Now**. These test balances are stored in the browser and are not connected to a wallet, payment service or smart contract.

Onyx Quick Play costs 2 testnet GNOT per seat and supports 3–10 players. When a match starts, the realm doubles its prize pool if the available community pool can cover the full bonus of 1.2 GNOT per seated player. Paid private rooms use custom prices and send a 3% settlement fee to the deployer. [Rewards deployment guide](contracts/rewards/README.md)

## Multiplayer note

The published client is static GitHub Pages and uses PeerJS with one browser acting as the room host and relay. Queue visibility depends on clients sharing a room and the host browser staying reachable. Onyx payouts use player approvals of peer-reported scores. Competitive play calls for an authoritative referee.

Weapon models in `game/models/quaternius/` are selected from the user-supplied Ultimate Gun Pack by Quaternius. Its included notice dedicates the models to the public domain under CC0 1.0 Universal.
