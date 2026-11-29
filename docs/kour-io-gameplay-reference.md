# Kour.io gameplay direction for Arena Ledger

Kour.io’s developer describes it as a fast-paced multiplayer FPS and highlights distinct movement, maps, several modes, weapon classes and progression. The developer specifically calls out air-strafing and bunny-hopping, alongside FFA, TDM, Hardpoint, Search & Destroy, parkour and Battle Royale.[1] CrazyGames independently describes the game as an accessible browser FPS with multiple modes and weapon-bearing classes, plus unlocks and map/lobby discovery.[2]

For Arena Ledger, the useful direction is **fast entry into readable combat**, not copying Kour.io’s content or branding. The current game already has three maps, selectable operatives, XP unlocks, slide and dash movement. The interface should make those choices legible, expose multiplayer queue progress, and keep kills, health, weapon and local demo-token changes easy to read during a fight. The initial online mode remains free-for-all; do not imply that Kour-style teams, mission systems, clans or map editor exist here.

Arena Ledger is published as static GitHub Pages and currently uses PeerJS with a browser acting as room host/relay. A shared-room five-player gate can be prototyped over this existing topology, but it is not an authoritative or guaranteed matchmaking service: queue visibility and match start depend on connected clients and the host tab remaining reachable. Ranked or prize-bearing play would need an authoritative game server and server-owned room/referee state; local demo tokens are not wallet balances or on-chain assets.

## References

[1]: https://legionplatforms.itch.io/kour-io "Kour.io developer page by Legion Platforms"
[2]: https://www.crazygames.com/game/kour-io "Kour.io listing on CrazyGames"
