# Arena Ledger — quick start

The narrated 31-second walkthrough is at [`demo.mp4`](demo.mp4).

## Play

1. Open the game at https://judetulel.github.io/arena-ledger/.
2. Choose a battlefield, operative and weapon. The starter loadout is rifle-first; no pistols are included.
3. Enter a callsign and choose **Quick Play**, then **Play free**, to enter the shared PeerJS queue. Matches launch when at least three compatible players are visible. Use **Practice vs Bots** to play immediately without waiting.
4. Move with WASD, jump with Space, slide with Shift, dash with E, aim with the mouse, fire with left click, reload with R and switch weapons with 1–6.
5. Kills grant XP and +1.2 local demo tokens. A death removes 1.2 local demo tokens. The game auto-respawns after the short timer only when the token balance was at least 2.0 at the moment of death. If it was lower, use the game-only top-up to reach 2.0, then choose **Respawn Now**, or return to the lobby.

Demo tokens and top-ups are saved locally in the browser. When the Onyx rewards realm is configured, **Onyx Matches** offers wallet-backed play. Onyx Quick Play costs 2 testnet GNOT per seat, and paid private rooms use the host's price.

## Multiplayer limitation

GitHub Pages serves static files only. The current lightweight queue uses PeerJS with a player browser relaying each room; it is suitable for a casual prototype, but it is not authoritative matchmaking. Queue visibility and match start depend on connected clients and the host tab remaining reachable. Competitive or prize-bearing play would need a dedicated authoritative game server.
