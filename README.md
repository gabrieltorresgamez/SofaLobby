# Sofa Lobby

![An island in the golden hour: a wooden house with a red roof by the sea casts a long shadow. One player jumps off the roof, lands dizzy and climbs back up the ladder, while two others sit on a sofa in the garden and two round a campfire on the beach.](docs/preview.gif)

A small blocky island that 2–10 friends build together in the browser. One person creates the island and shares its link. The others join from any device. The full plan is in [PLAN.md](PLAN.md).

There is no database. The server keeps each running island in memory only. The host keeps the island as a save file, and the host's browser also keeps an autosave.

Islands come in four sizes, from small to huge, as one island or several, with hills, rivers and little islands to reach by bridge. On the island, players build with blocks, water and furniture, walk on the roofs they build and climb up by ladder (a fall off one only makes them dizzy), tidy a patch of land to make their home, swim in shallow water, sit together on sofas, on the ground, at a ledge, round a campfire or by the water, chat in speech bubbles and keep a pet that makes small wishes. A plot owner has a room behind their door. Gates, switches, teleporters and one-way tiles let players make little games. Villagers visit with a wish for the island and thank everyone with rare golden items, which players trade. The day goes round from morning through the golden hour and dusk to night by each player's own clock, with the sun throwing shadows by day. The host can let the weather follow a real city, and the time of day follow the sun there. While it snows, a light dusting of snow lies on the land. Everyone can turn the view and switch sound and music on or off.

## Run it

```sh
docker compose up
```

The game is then on <http://localhost:8080>, and `/healthz` answers `ok`. Restarting the container ends all running islands. Hosts continue from their save file or the autosave on the start screen.

Without Docker you need Node 24 or newer:

```sh
npm ci
npm run build
npm start          # PORT=8080 by default
```

## Settings

All settings are environment variables. Every one is optional.

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | 8080 | Port for the page, `/healthz` and the game socket `/ws` |
| `MAX_PLAYERS` | 10 | Players on one island. An island never takes more players than it has homes: 4 on a small island, 6 on a medium or large one, 10 on a huge one |
| `MAX_ISLANDS` | 20 | Islands running at once, to protect the server's memory |
| `ISLAND_EXPIRY_SECONDS` | 600 | How long an island stays after the last player leaves |
| `AUTOSAVE_SECONDS` | 60 | How often the host's browser gets an autosave |
| `IDLE_SECONDS` | 120 | When a quiet player shows "zzz" |
| `RATE_PER_SECOND` | 15 | Messages per second one connection may send, on average |
| `RATE_BURST` | 40 | Messages one connection may send in a burst |
| `PET_WISH_SECONDS` | 120 | How long a pet waits after a wish comes true before it wishes again |
| `VILLAGER_SECONDS` | 300 | Time between villager visits. The first one comes after a fifth of this |
| `PUBLIC_URL` | none | The address people open, such as `https://sofa.example.com`. Link previews in chat apps need it. Without it, the preview and search links stay relative, and many apps then show no picture |

The server log holds events only: start, island created, island dropped, rejected messages and failed weather lookups. It never holds names, mottos, chat, cities or addresses.

Weather is off unless the host turns it on in the menu. Then the server, and never a browser, asks [Open-Meteo](https://open-meteo.com/) about the host's city: once to find it, then for the current weather, with the sunrise and sunset there, every 15 minutes while someone plays. The free Open-Meteo API is for non-commercial use, with credit to "Weather data by Open-Meteo.com" and "Location data based on GeoNames". The menu shows both credits. The container needs outbound HTTPS for this. Without it, the weather just stays off.

## Pangolin

Sofa Lobby needs one HTTPS resource in Pangolin. Steps:

1. Add an HTTP resource with a subdomain, for example `sofa.example.com`.
2. Point its target at the container: the Docker host and port 8080, over plain HTTP.
3. Turn off Pangolin authentication for this resource. Friends open the island link without a Pangolin login. If the resource requires a login, the link does not work for them.
4. Optional: add a passcode or a share link in Pangolin as an extra gate in front of the game. Chat apps then cannot load the page, so shared links show no preview.
5. Set `PUBLIC_URL` to the resource's address, for example `https://sofa.example.com`.

WebSockets pass through Pangolin with no extra setup. The server counts rate limits per connection, so it does not depend on proxy headers.

Confirm the exact names of these options in your installed Pangolin version. They were not checked against a live Pangolin.

## Privacy

The privacy notice is at `/privacy/`, from `client/public/privacy/index.html`. It describes this deployment: the Pangolin logs and country check, the server in Switzerland, the optional weather lookups at Open-Meteo and the operator's contact. If you run the game somewhere else, or change what it stores, update the notice.

## Develop

```sh
npm run dev        # Vite on :5173; run `npm start` too, Vite passes /ws to it
npm test           # unit tests (Vitest)
npm run test:e2e   # browser tests (Playwright), against a fresh build
npm run test:all   # typecheck, unit and browser tests
```

To run the browser tests against the Docker image instead of local Node, build the image as `sofa-lobby:test` and set `E2E_DOCKER=1`.

The link preview, `client/public/preview.png`, comes from `node scripts/preview.mjs` while the game runs on port 8080. With `--gif` it also makes the loop at the top, `docs/preview.gif`, which needs ffmpeg. Run it again when the look changes. Link previews stay a still picture, because most chat apps show no animation there.

Layout:

- `shared/`: content lists, island rules, message list and save file layout, used by both sides
- `server/`: the game server: running islands and every server check
- `client/`: the game page: canvas drawing, screens and input
- `tests/unit/`, `tests/e2e/`: the tests
- `scripts/preview.mjs`: renders the link preview picture and the README's loop

Content is data. To add a block, item, hat, request, pet, pet wish, villager or villager wish, add one entry to its list in `shared/content.ts`. Saves store blocks and items by name, so old saves still load after you add new ones.

When the save format itself changes, raise `SAVE_VERSION` in `shared/save.ts` and, if older files need a change, add one step to `UPGRADES` that lifts the previous version. Older files then go through each step before they are checked. The save is at version 6: version 1 had no rooms, version 2 had a yes-or-no pet and no bags, version 3 wrote every block out instead of packing runs as `stone*40`, version 4 had no gaps (`air`) under overhangs, and version 5 had no planting days (`tree@20426`), so its trees load grown.
