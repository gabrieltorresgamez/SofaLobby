# Sofa Lobby

A small blocky island that 2–6 friends build together in the browser. One person creates the island and shares its link. The others join from any device. The full plan is in [PLAN.md](PLAN.md).

There is no database. The server keeps each running island in memory only. The host keeps the island as a save file, and the host's browser also keeps an autosave.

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
| `MAX_PLAYERS` | 6 | Players on one island |
| `MAX_ISLANDS` | 20 | Islands running at once, to protect the server's memory |
| `ISLAND_EXPIRY_SECONDS` | 600 | How long an island stays after the last player leaves |
| `AUTOSAVE_SECONDS` | 60 | How often the host's browser gets an autosave |
| `IDLE_SECONDS` | 120 | When a quiet player shows "zzz" |
| `RATE_PER_SECOND` | 15 | Messages per second one connection may send, on average |
| `RATE_BURST` | 40 | Messages one connection may send in a burst |

The server log holds events only: start, island created, island dropped and rejected messages. It never holds names, mottos, chat or addresses.

## Pangolin

Sofa Lobby needs one HTTPS resource in Pangolin. Steps:

1. Add an HTTP resource with a subdomain, for example `sofa.example.com`.
2. Point its target at the container: the Docker host and port 8080, over plain HTTP.
3. Turn off Pangolin authentication for this resource. Friends open the island link without a Pangolin login. If the resource requires a login, the link does not work for them.
4. Optional: add a passcode or a share link in Pangolin as an extra gate in front of the game.

WebSockets pass through Pangolin with no extra setup. The server counts rate limits per connection, so it does not depend on proxy headers.

Confirm the exact names of these options in your installed Pangolin version. They were not checked against a live Pangolin.

## Develop

```sh
npm run dev        # Vite on :5173; run `npm start` too, Vite passes /ws to it
npm test           # unit tests (Vitest)
npm run test:e2e   # browser tests (Playwright), against a fresh build
npm run test:all   # typecheck, unit and browser tests
```

To run the browser tests against the Docker image instead of local Node, build the image as `sofa-lobby:test` and set `E2E_DOCKER=1`.

Layout:

- `shared/`: content lists, island rules, message list and save file layout, used by both sides
- `server/`: the game server: running islands and every server check
- `client/`: the game page: canvas drawing, screens and input
- `tests/unit/`, `tests/e2e/`: the tests

Content is data. To add a block, item, hat or request, add one entry to its list in `shared/content.ts`. Saves store blocks and items by name, so old saves still load after you add new ones.
