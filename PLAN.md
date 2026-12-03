# Sofa Lobby: game plan

Dec 3, 2026 · @Gabriel Torres Gamez

## Pitch

Sofa Lobby is a small blocky island that 2–6 friends build together in the browser, with the feel of an old Habbo-style chat room. One person creates the island and the others join by link, from any device. Everyone has a character with a home and pets.

It is a chill game: no timer, no enemies and no way to lose. There is no database. The server keeps a running island in memory only, and the host keeps it as a save file.

## Quality goals

These seven qualities are listed in order of importance, and the build focuses most heavily on the top two. The order changes once version 1.0 works: until then the game is built to be easy to extend, and after that making it more engaging takes second place. The names follow the ISO/IEC 25010:2023 quality model.

| Quality | Rank until 1.0 | Rank after 1.0 | What it means for Sofa Lobby |
| --- | --- | --- | --- |
| Confidentiality | 1 | 1 | Nothing about players is kept or passed on beyond what the game needs while it runs |
| Modifiability | 2 | 5 | New blocks, items, pets, requests and features can be added without reworking what exists |
| Operability | 3 | 3 | Equally easy by touch, mouse and keyboard, on a phone and a computer |
| Testability | 4 | 4 | Every feature can be proven by an automated test, because nobody watches the build |
| User engagement | 5 | 2 | The island is pleasant to be on, with chat, pets, requests and small motions |
| Integrity | 6 | 6 | Players cannot change what is not theirs. Some griefing among friends is tolerable |
| Recoverability | 7 | 7 | A restart or closed tab should lose little building, but some loss is acceptable |

How to decide with this list:

- When a decision helps one quality and harms another, the one ranked higher at that time wins.
- A feature that serves a lower quality stays only as long as it does not get in the way of a higher one.
- Until 1.0, engagement content may stay small, as long as adding more later is easy. After 1.0, every new feature is first checked against confidentiality and user engagement.

What modifiability means here:

- Content is data. Blocks, items, pets, hats, requests and colours each live in one list, and adding an entry to a list is all it takes to add one.
- The game rules exist once, in the shared code, and each rule has its own test.
- Blocks and items are stored in a save by name, so an old save still loads after new ones are added.
- This does not mean plug-in systems or layers built for features nobody has asked for. Code for a later feature is written when that feature is built.

Decisions already made by this list:

- The "remove only your own blocks" rule on shared land is dropped. It served integrity, but it meant recording who placed every block, and it stopped friends from fixing each other's building. Plots stay protected.
- A plot's key fingerprint is different on every island, so two hosts cannot compare save files to see that the same player visited both.
- Real-time weather stays off until the host turns it on, because it hints at where the host lives.
- The chat log, which serves operability, lives in memory only and is cleared on leaving.
- The autosave, which serves recoverability, keeps only its newest copy, and the host can delete it.

## World

The world is a block grid of flat-shaded blocks with a dark ink outline, seen from one fixed angled view.

- The island is one shared outdoor world. The host picks its size when creating it.
- A new island is generated from a random seed: a rounded landmass with a beach, one or two hills, a pond, some trees and flowers, six plot sites and a notice board in the middle.
- Each player's home is a plot on the island. There are no separate rooms in the first version.
- The look uses dark outlines and a small colour palette. All designs are original.

| Island size | Grid | Land tiles (estimate) | Suggested players |
| --- | --- | --- | --- |
| Small | 32×32 | About 370 | 2–3 |
| Medium (default) | 48×48 | About 830 | 3–5 |
| Large | 64×64 | About 1,500 | 5–6 |

The player numbers are a suggestion shown when creating the island, not a limit. Every size allows up to 6 players.

How the world is built:

- The world is made of columns, not free 3D. Each tile is a stack of up to 6 blocks with at most one item on top. Caves and overhangs are not possible.
- Blocks stack: grass, sand, stone, path, wood and roof. A house is built by stacking wood and roof blocks.
- Water is the lowest level and cannot be placed or removed in the first version. A bridge block is the only block that goes on water.
- Items stand on top of a stack: tree, flower, sofa, bench, table and fence. A sofa is roof coral and seats one player per tile, and sofas placed side by side join into one long sofa.
- A character can step one level up or down. Water and items block the way, except flowers and bridges.
- Each block type has one base colour. Its top, left and right sides are lighter and darker shades of it.
- On phones the game starts zoomed in, so tiles are large enough to tap, and the player pans around.

## Characters and social

Each player makes a simple blocky character. Chat shows in speech bubbles over heads, with a chat log as the readable backup.

- A character has a name, a skin tone, a colour, a hat and a one-line motto shown when someone taps them.
- Hats: none, cap, straw hat or beanie.
- Limits: a name has up to 16 characters, a motto up to 40 and a chat line up to 120.
- Characters and pets are smaller than a block, and only one stands on a tile at a time.
- The character is remembered on the player's own device, so it travels to any island.
- Speech bubbles drift upward as new lines come in. Players within 8 tiles see them.
- Actions: wave, dance, whisper to one person by tapping them, shout to the whole island.
- A typing bubble shows who is writing, and "zzz" shows who has been idle for 2 minutes.

## Homes and pets

Every player claims one plot on the island as their home, and pets live there.

- Every island has six plot sites, each 6 by 6 tiles of flat land. A player claims a free site by tapping it.
- The plot's ground is drawn in a lighter green with a thin dashed line around it, so everyone sees where it is. A plot has no fence.
- Only the owner and friends they allow can build on a plot. The owner builds their house there from normal blocks and decorates with items.
- Everyone can walk onto a plot and see it, like a garden in a village.
- The one pet type is adopted at the notice board once its request is done. It follows its owner around.
- When an owner is not on the island, their plot stays protected and their pet sleeps on it.
- The host can free a plot, for example when its owner no longer plays.
- Rooms inside houses come after version 1.0. A house on a plot then gets a working door.

## Who can do what

There are four roles, and each one adds to the role above it.

| Role | Can do, on top of the role above |
| --- | --- |
| Visitor (everyone) | Walk, sit, chat and use actions. Build and remove on shared land. Claim one plot, adopt pets and help with requests. Mute another player for themselves. |
| Friend with building rights | Place and remove things on that one plot. |
| Plot owner | Build on their plot, and grant or remove building rights for it. |
| Host | Save and load the island. Kick or ban players. Switch building off for a player, free a plot and replace the island link. |

Everyone can build and remove on shared land, so friends can fix and improve each other's work. The game does not record who placed a block. A ban lasts while the island runs and is tied to the player key.

## Goals and play

A notice board in the middle of the island shows gentle requests, and finishing them unlocks new things for everyone.

| Request in the first version | Reward for the island |
| --- | --- |
| Plant 5 flowers | Pink and yellow flowers |
| Lay 10 path blocks | The fence item |
| Build a bridge of 3 blocks | The table item |
| Plant 3 trees on shared land | The pet can be adopted |
| Two players sit on a sofa together | A star next to the island's name |

- All requests are open at once, and everyone's building counts towards them. The server keeps the count.
- The two-player request only shows when at least two players are on the island.
- Everything else is available from the start: all blocks, the tree, the white flower, the sofa and the bench.
- Later versions add villagers who post requests, rare items and game parts for player-made mini-games.

## Controls

Every action works with touch, mouse and keyboard, and none needs a long press or two fingers.

| Action | Touch | Mouse | Keyboard |
| --- | --- | --- | --- |
| Walk | Tap a tile with the Walk tool | Click a tile | WASD or arrows |
| Sit | Tap a sofa or bench | Click a sofa or bench | F when next to it |
| Switch walking and building | Tool buttons | Tool buttons | B |
| Place a block | Tap a tile with the Build tool | Click a tile | Arrows move a tile cursor, Space places |
| Remove a block | Tap it with the Remove tool | Right click, or the Remove tool | Delete on the tile cursor |
| Undo own last action | Undo button | Undo button | Ctrl+Z |
| Pick a block | Toolbar | Toolbar | Number keys |
| Zoom | Plus and minus buttons, or pinch | Buttons, or wheel | Plus and minus keys |
| Move the view | Drag | Drag | The view follows the character |
| Chat | Tap the chat field | Click the chat field | Enter |

- Dragging always moves the view. Building is one block per tap, so a drag never paints blocks by accident.
- After the view was moved, it returns to the character when they next walk.
- Keyboard shortcuts are off while the chat field is in use. Escape leaves the chat field.
- On a Mac, undo is Cmd+Z.

## Multiplayer and saving

One small server runs the game. It keeps each running island in memory, checks every action and sends the result to everyone. There is no database.

How one action travels:

1. A player taps a tile, and their device sends "walk to this tile" to the server.
2. The server checks it against the island and sends the result to every player.
3. Each device animates the walk itself, so only the destination travels.

Joining and saving:

- The player who creates an island is its host. Hosting works from any device, including phones.
- A joiner gets the current island from the server, with no history. After that only small changes travel.
- The server passes chat only to players standing nearby, and a whisper only to its receiver. Chat is never saved.
- A running island lives in the server's memory only. It is dropped 10 minutes after the last player leaves, and a server restart ends all running islands.
- The island keeps running when the host leaves, as long as someone is on it.
- The host downloads a save file and loads it later to continue. The save holds blocks, homes, pets and request progress.
- While the host is connected, their browser receives an autosave every minute. It is kept on the host's device and offered on the start screen. Only the newest autosave is kept, and the host can delete it from the menu.
- Each device creates a secret player key on first start and keeps it. The save stores a fingerprint of that key per plot, so a player gets their plot back only with the matching key. The fingerprint is mixed with the island's own random id, so it is different on every island.
- If a player loses their key (new phone, cleared browser), the host can hand the home back to them.
- The save file carries a version number. The game refuses a file with a version it does not know, with a clear message. Blocks and items are stored by name, so a save still loads after new ones are added.

## Security

All checks run on the server, in one place. Players' devices are never trusted.

| Server check | Why |
| --- | --- |
| Message size and rate limits | Stops flooding |
| Message is a known type with the right fields | Drops junk before it reaches anyone |
| Length limits on names, mottos and chat lines | Keeps labels and bubbles readable and small |
| Sender stamped on every message | Nobody can pose as another player or the host |
| Player cap and valid island code | Keeps islands small and private |
| Only the host saves, loads, kicks or bans | The server knows who created the island |
| Game rules: tile free, building rights, seat taken | One copy of the rules for everyone |
| Player key matches the plot's fingerprint | A typed name is not proof of identity |
| Loaded save file is valid | A save file is untrusted input |
| Cap on running islands | Protects the homelab's memory |

Other protections:

- Players never see each other's IP addresses, because all traffic goes through the server.
- No player's device receives chat that was not meant for them.
- Chat is never written anywhere: not to a file, not to a save and not to the server's log.
- The server's log holds no names, mottos or IP addresses. It records only events such as "island created" and "message rejected".
- The game page loads nothing from other websites: no fonts, no scripts and no usage tracking.
- A save file holds names, mottos, plots and key fingerprints, and no chat. It stays with the host.
- The game does not record who placed or removed a block.
- Island codes are long and random, so they cannot be guessed. The host can replace the island link, which makes the old one stop working.
- Chat is shown as plain text only.
- Traffic is encrypted up to the server. Whoever runs the server could technically read chat while it passes through.
- A banned player who clears their browser gets a new key and can return. This is accepted among friends.

## Sound

Sound comes after the first version. It is light and can be muted: short blips for chat, a soft chime when someone joins the island, and quiet lounge music.

## First version and later

The first version is the smallest island where friends can walk, chat, build and save.

First version:

- [ ] Generated island in three sizes, with 7 blocks and 6 items
- [ ] Tap-to-walk, sitting and speech bubbles with a chat log
- [ ] Character with name, skin tone, colour, hat and motto
- [ ] Six plot sites, one plot per player, protected by the player key
- [ ] All four roles
- [ ] One pet type
- [ ] Notice board with five requests
- [ ] Save file with version number, load and autosave
- [ ] Server with island links and the server checks
- [ ] Start, character and menu screens
- [ ] The look, colours, layout, states and motion as described in their sections, including reduced motion
- [ ] Three welcome hints on first visit: walk, chat, place a block. They show once and can be skipped.

Later:

- Rooms inside houses, with doorbell, locks and room owner powers (first after 1.0)
- Game parts for player-made mini-games
- Trading and rare items
- More pets, pet wishes and villagers who post requests
- Sound
- Night palette
- Real-time weather that follows a city the host picks
- Rotating the view
- Placing and removing water
- Upgrading old save files when the format changes

Notes for real-time weather:

- The island shows the current weather of the host's place: clear, cloudy, rain, snow or fog.
- The host types or picks a city when turning weather on. The game does not read the device's location, and weather is off until the host switches it on.
- Players see the weather but never the city's name. Weather still hints at where the host lives, so the host is told this when switching it on.
- The server fetches the weather from a public weather service and keeps it for 15 minutes. This is the game's first outgoing connection from the homelab.
- Rain and snow fall in slow steps on the moving layer. Fog and clouds dim the terrain like the night tint does. With reduced motion on, a small weather icon shows instead.
- Weather is decoration only. It never blocks building or walking.

## Look and colour

The look is flat-shaded blocks in warm, sunny colours, with one dark ink colour that separates everything. Contrast figures below are measured against the ink colour unless stated.

| Group | Colour | Hex | Contrast |
| --- | --- | --- | --- |
| World | Grass | `#8fcf5a` | 7.6:1 |
| World | Plot ground | `#b9e58c` | 9.9:1, and 1.3:1 against grass |
| World | Sand | `#f7e6b0` | 11.4:1 |
| World | Water | `#4a9fd8` | 4.9:1 |
| World | Stone and path | `#9c9c92` | 5.1:1 |
| World | Wood and tree trunks | `#d49a5c` | 5.8:1 |
| World | Leaves | `#5cbf68` | 6.2:1 |
| World | Roof coral | `#ee7b6a` | 5.2:1 |
| World | Flower white | `#ffffff` | 14.2:1 |
| World | Flower pink | `#ed93b1` | 6.4:1 |
| World | Flower yellow | `#fac775` | 9.1:1 |
| World | Ink outline | `#2a2a33` |  |
| Characters | Purple | `#8f88e6` | 4.6:1 |
| Characters | Orange, also the pet | `#f2ae45` | 7.4:1 |
| Characters | Pink | `#ed93b1` | 6.4:1 |
| Characters | Cream | `#fff8e7` | 13.4:1 |
| Characters | Aqua | `#5dcaa5` | 7.1:1 |
| Characters | Blue | `#378add` | 4.0:1 |
| Characters | Skin tone 1 | `#fbe0c8` | 11.2:1 |
| Characters | Skin tone 2 | `#e8b88a` | 7.9:1 |
| Characters | Skin tone 3 | `#c68c5c` | 4.9:1 |
| Characters | Skin tone 4 | `#a26a40` | 3.2:1 |
| Characters | Skin tone 5 | `#5e3b24` | 1.4:1, and 3.6:1 or more against every ground |
| Interface | Panels, with a 2 px ink border | `#fff8e7` | Ink text 13.4:1 |
| Interface | Secondary text | `#5f5e5a` | 6.1:1 on panels |
| Interface | Main button | `#b64236` | White text 5.5:1 |
| Interface | Main button, hover | `#9c362c` | White text 7.1:1 |
| Interface | Speech bubbles | `#ffffff` | Ink text 14.2:1 |

Colour rules:

- Each block has one base colour. Its left side is the base at 85% brightness and its right side at 72%.
- With these factors the darkest sides stay near 3:1 against the ink. The lowest are water at 2.7:1, stone at 2.8:1 and roof at 2.9:1.
- The ink outline is never thinner than 1.5 screen pixels. When a tile is drawn smaller than 12 pixels wide, terrain loses its outline and only items and characters keep theirs.
- Terrain colours have similar brightness (1.0:1 to 2.3:1 between neighbours), so every terrain also carries a pattern: wave ticks on water, dots on sand, brick lines on paths and speckles on stone. Grass stays plain apart from a few small tufts, and water sits lower than land.
- Plot ground is too close to grass to rely on colour, so a thin dashed ink line on the ground marks a plot's edge. This is a drawn line, not a fence.
- Every skin tone passes 3:1 against the ink outline or against every ground colour. Tone 5 is the one that relies on the ground: 5.3:1 on grass, 7.9:1 on sand, 3.6:1 on stone and 6.9:1 on plot ground.
- Heads are shaded more gently than blocks, with the side at 84% brightness. Face details are ink on skin tones 1 to 3 and cream on tones 4 and 5.
- Flowers always have an ink outline. There is no red flower, because red on green is hard to tell apart for many colour-blind players and clashes with the roofs.
- Colour is never the only signal. Names always show over heads, and a tile where placing is not allowed shows a crossed outline instead of a red tint.
- A selected tile or focused control shows a double ring: ink outside, white inside. This stays visible on every colour.
- The coral main button appears at most once per screen. Kick, ban and delete use an ink button with a confirm step.
- Reading text uses the device's own interface font. Chat is at least 16 px and name labels at least 14 px. A pixel font is only for the logo.
- There is one daytime palette in the first version.

Colours for later versions are fixed now, so later features need no new colour decisions. Contrast is against the ink colour unless stated.

| Feature | Colour | Hex | Contrast |
| --- | --- | --- | --- |
| Rooms | Wall | `#fff3d6` | 12.9:1 |
| Rooms | Floor | `#e8c48f` | 8.6:1 |
| Rooms | Door, with a cream knob | `#5a3a1c` | 1.4:1, and 3.7:1 or more against wood, stone and room walls |
| Rooms | Furniture | Wood, the six character colours and white | Already in the palette |
| Game parts | Body of gates, switches, teleporters and one-way tiles | `#7c89b0` | 4.1:1, with a cream symbol at 3.3:1 on it |
| Rare items | Gold, always with a white sparkle mark | `#ffd24d` | 9.9:1 |
| Villagers | White body with a roof-coral scarf | `#ffffff` | 14.2:1 |
| More pets | The six character colours, white and cream |  | Already in the palette |
| Lanterns and lit windows | Flower yellow | `#fac775` | 9.1:1 |
| Interface | Success text | `#27703a` | 5.7:1 on panels |
| Interface | Warning text | `#7a5200` | 6.5:1 on panels |
| Interface | Error text | `#b64236` | 5.2:1 on panels |
| Locks, doorbell, trading | Ink icons on cream panels |  | 13.4:1 |

Rules for later features:

- Doors can only be placed in walls of wood, stone or room wall, because the door colour relies on those for contrast.
- Game parts are told apart by the cream symbol on top, not by colour. A switch shows on and off by its lever position.
- Rarity is shown by the sparkle mark, because gold is close to orange, sand and yellow in brightness.
- Villagers always wear a scarf, so they differ from players by shape as well.
- Success, warning and error messages always carry an icon and words.

Night palette:

- At night, terrain and building blocks are tinted: red at 78%, green at 82%, blue unchanged.
- Night sides are shaded more gently, at 92% and 84% brightness.
- With this, every night top face stays at 3.5:1 or more against the ink. The lowest right sides are roof at 2.6:1, water and stone at 2.7:1 and wood at 2.9:1, about the same as by day.
- Characters, pets, flowers, game parts, rare items, name labels and the interface keep their day colours at night, so they stand out.

Adding a colour after this:

- A new colour is allowed without review when it passes 3:1 against the ink, or 3:1 against every ground it can stand on, and it also carries a cue that is not colour.
- The palette unit test checks every colour in these tables, so a failing colour stops the build.

## Motion

Motion is small and quick for things players do all the time, and saved up for the rare moments that deserve a little celebration. Nothing ever waits for an animation: input works during every one of them.

| Moment | Why it moves | How often | Motion |
| --- | --- | --- | --- |
| Walking, joining, leaving | Shows where a character went, so nobody teleports | Constant | A plain two-frame hop per tile at 120 ms per tile, with no easing. A joining character drops in from 8 px above over 300 ms. A leaving one fades out over 200 ms |
| Placing and removing a block | Confirms the tap was heard | Very often | A placed block drops 4 px and settles from 106% to 100% size in 120 ms. A removed block shrinks to 90% and fades in 100 ms |
| Speech bubbles and typing | Makes new chat noticeable without a sound | Often | A bubble grows from 95% to 100% and fades in over 150 ms. Older bubbles slide up 200 ms. The typing bubble shows three dots that pulse in turn |
| Chat log and name labels | Shows what is new without disturbing reading | Often | A new chat log line fades in and slides up 8 px in 150 ms. Older lines never move on their own. A name label fades in over 150 ms when its character appears, and glides to its new place in 150 ms when labels re-stack |
| Buttons, drawer and messages | Feedback, and showing where a panel came from | Often to sometimes | A pressed button shrinks to 97% in 160 ms. The "More" drawer slides up from the bottom edge in 250 ms and leaves the same way. "Island saved" slides down from the top in 200 ms |
| View changes | Avoids a sudden jump | Sometimes | The view glides back to the character in 250 ms. Zoom steps take 150 ms. A block that hides the character fades to see-through in 150 ms |
| Water, trees and grass | Makes the island feel alive | Always, but slow | Water's wave ticks shift in a three-frame cycle, one frame every 800 ms. A tree's leaves lean 1 px to each side in a 3-second cycle. About one grass tile in eight has a small tuft that leans 1 px in a 4-second cycle. Each tree and tuft starts at a different point, so they never move in step |
| Small signs of life | Cute, and shows who is present or idle | Always visible, but tiny | Characters blink every few seconds. The pet wags, hops once when its owner returns and sleeps with a floating "z". Wave is two arm swings in 600 ms, and dance is a side-to-side hop until the player walks |
| Rare happy moments | Delight | Rare | A finished request sends a burst of small block-coloured squares from the notice board for 900 ms, and the reward pops out of it. Claiming a plot draws the dashed line around it in 600 ms. On joining, the island's tiles rise in a ripple from the middle within 500 ms. Adopting the pet shows three small hearts |

Motion rules:

- Quick motions ease out, using the curve `cubic-bezier(0.23, 1, 0.32, 1)`. The drawer uses `cubic-bezier(0.32, 0.72, 0, 1)`. Only walking is linear.
- Only position, size and see-through level are animated. Colours do not animate.
- Bounce is allowed only in the rare happy moments.
- Moving things are drawn on their own layer above the ready-made terrain picture, so an animation never forces the whole island to be redrawn.
- Water, trees and grass move in slow steps of a few frames, not smoothly. This keeps their cost low on phones.
- Only things on screen animate, and everything pauses while the game's tab is hidden.
- With the reduced-motion setting on, water, trees and grass stand still. Hops, drops, the ripple and the burst are replaced by short fades, and a finished request shows a still star instead.

Deliberately not animated:

- The keyboard tile cursor, switching tools and picking blocks with number keys. These are keyboard actions repeated all the time, and any animation would make them feel slow.
- Walking has no bounce or squash. A flourish on every step gets tiring within a minute.

## Interface, accessibility and states

Every action has one clear tool, works without two-finger or long-press gestures, and has a keyboard path.

Screens:

| Screen | What it holds | Main button |
| --- | --- | --- |
| Start | Create an island (name, size with suggested players), load a save file, continue from the autosave | Create island |
| Character | Name, skin tone, colour, hat and motto. Shown on the first visit and from the menu | Done |
| Island | The game itself | None |
| Menu | Player list with mute, and kick and ban for the host. Copy the island link, replace the island link (host), save the island (host), delete the autosave (host), leave | None |

Opening an island link skips the start screen. Text is in English in the first version.

Tools and layout:

- Three tools are always visible: Walk, Build and Remove. The active tool is marked, so a tap never means two things.
- An Undo button takes back the player's own last action.
- Zoom has on-screen buttons. Pinch and the mouse wheel are shortcuts, not the only way.
- Top edge: the island's name on the left and the menu button on the right.
- Left edge: Walk, Build and Remove, stacked.
- Right edge: zoom in, zoom out and Undo, stacked.
- Bottom edge: the Chat button. With the Build tool active, five block slots and a "More" drawer sit next to it, or four slots on screens narrower than 380 pixels.
- Every button is at least 48 pixels. This layout fits a 390-pixel-wide phone without scrolling, and stays the same on a computer.
- On phones the default zoom draws a tile about 56 by 28 pixels, so about 7 tiles fit across the screen.
- The layout works in portrait and landscape and keeps clear of notches. When the on-screen keyboard opens, the player's own character stays visible.
- A block that hides the player's own character turns see-through. This replaces rotating the view in the first version.
- When name labels would overlap, they stack upward instead of covering each other.

Accessibility:

- A chat log lists the lines the player could hear in this session. It lives in memory only and is cleared on leaving, and screen readers announce new lines.
- A speech bubble stays for at least 4 seconds, and longer for long lines.
- With the device's reduced-motion setting on, bubbles appear without drifting and characters move in plain steps.
- All buttons and panels are reachable by keyboard and show the double focus ring.
- Sound is never the only signal for an event.

Drawing speed:

- Only tiles on screen are drawn. Terrain is kept as a ready-made picture and redrawn only where something changes.
- Sharpness is capped at twice the screen's base resolution, to protect phone batteries.

Screen states:

| State | What the player sees |
| --- | --- |
| Connecting | "Joining island…" with the island name |
| Island link invalid | "This island link doesn't work. Ask the host for a new one." |
| Island closed | "This island has closed. Ask the host to open it again." |
| Island full | "This island is full." with the player cap |
| Connection lost | "Reconnecting…", retried automatically, then a "Try again" button |
| Removed by the host | "The host removed you from this island." |
| Save file invalid or unknown version | "This save file can't be loaded." with the reason |
| Island saved | "Island saved" |
| Link copied | "Link copied" |
| Building on someone's plot | "This is Mika's plot. Ask them for building rights." with the owner's name |
| All plots taken | "All six plots are taken. The host can free one." |
| Way blocked | The tile shows a crossed outline and the character stays put |
| No open requests | "All requests are done." |
| Name already on the island | "That name's already taken here. Try another." |

Words used in the game:

- Island: the shared outdoor world.
- Plot, also called home: the 6 by 6 patch of the island that belongs to one player.
- Shared land: every part of the island that is not a plot.
- Block: a piece that stacks. Item: a thing that stands on top of a stack.
- Request: a small goal shown on the notice board.
- Island link: the address a host shares so friends can join. The word "room" is kept for the later rooms inside houses.

## Tech stack and services

The whole game is one repo, one container and one service. The same small server hands out the game page and runs the game, so there is one thing to deploy and one address to share.

| Part | Choice | Why |
| --- | --- | --- |
| Language | TypeScript everywhere | One language for game, server and tests |
| Game in the browser | Plain TypeScript on a 2D canvas, built with Vite | Blocks are drawn in code at a fixed angle, so no game engine is needed |
| Game server | Node.js with the `ws` WebSocket library | Holds running islands in memory, runs the game rules and serves the game files on one port |
| Shared code | One folder with message types, tile maths and game rules | Written once and tested once |
| Unit tests | Vitest | Fast checks of game rules, save files and message checks |
| Browser tests | Playwright | Drives several browsers at once, including a phone-sized touch one |
| Container | One Docker image, runs as a non-root user | No database and no volumes |
| Settings | Environment variables | Port, player cap, island cap, island expiry and rate limits |

Repo layout: `client/`, `server/`, `shared/`, `tests/`, `Dockerfile`, `compose.yaml`, `README.md`.

Running it in the homelab:

- `docker compose up` starts the game on one port. A `/healthz` address reports that it is alive.
- Pangolin needs one HTTPS resource that points at the container. WebSockets pass through without extra setup.
- The Pangolin resource must not require a Pangolin login, otherwise friends cannot open the island link. A passcode or share link is possible as an extra gate. To confirm in the installed Pangolin version.
- The server counts rate limits per connection, so it does not depend on proxy headers.
- Restarting the container ends all running islands. Hosts continue from their save file or autosave.

## Implementation order

The build runs in six steps, and each step ends with automated tests that prove it works. Version 1.0 is the end of step 5 and matches the first-version checklist.

| Step | What gets built | Proven by |
| --- | --- | --- |
| 0. Skeleton | Repo, container, empty page, `/healthz`, both test tools wired up | The container builds from scratch and a browser test loads the page |
| 1. Solo island | Generated island, tap-to-walk with the step rule, stacking and removing blocks, tools and undo, the screen layout, all three input types | Browser tests walk and build with mouse, keyboard and phone-sized touch. The same seed gives the same island |
| 2. Two players | Server holds the island, island links, start screen, joiner gets the world, players see each other, server checks | Two browsers see each other walk and build. The server rejects oversized, too-fast, unknown and forged messages |
| 3. Chat and social | Character screen, speech bubbles within 8 tiles, chat log, motto, sitting, actions, menu with mute and kick | A far-away player does not receive a nearby chat line. Chat with HTML in it shows as plain text |
| 4. Saving and plots | Save file with version, load, autosave, player key, plot sites, all four roles, island expiry | A saved and reloaded island is identical. A wrong key does not get the plot. An empty island is dropped after the set time |
| 5. Pet, requests, welcome | Notice board with five requests and their rewards, the pet, welcome hints | A scripted session finishes a request, gets its reward and adopts the pet |

## Testing and definition of done

The builder tests everything itself and reports back only when version 1.0 is done. It stops earlier only for a decision that cannot be undone.

How the builder works:

- Before step 2, it writes down the list of messages between browser and server. Before step 4, it writes down the save file layout.
- Every step adds its own tests: unit tests for rules, browser tests for what a player sees.
- A step is finished only when all tests of all earlier steps still pass.
- Each shortcut is marked in the code with its limit and when to upgrade.

Version 1.0 is done when all of these are true:

- [ ] Every item of the first-version checklist has at least one passing automated test.
- [ ] All tests pass against a container built from scratch.
- [ ] One scripted browser session passes with a host and two joiners, one of them phone-sized with touch: join, walk, chat, build, save, reload, load, same island.
- [ ] One scripted session passes with the keyboard only: walk, build, remove, undo and chat.
- [ ] Confidentiality tests pass: after a session the server log holds no chat, names or IP addresses, the save file holds no chat, the page made no request to another website, and a whisper reached only its receiver.
- [ ] A modifiability test passes: a new item and a new request are added through their lists alone, with no other code changed, and both work in the game. A save made before the addition still loads.
- [ ] A unit test checks every colour pair in the palette table against its listed contrast.
- [ ] Every screen state in the states table can be reached and shows its message.
- [ ] A test confirms that input still works while an animation runs, and that reduced motion switches the listed motions off.
- [ ] The server rejects oversized, too-fast, unknown and forged messages, and a full island.
- [ ] No errors appear in the browser console during the session.
- [ ] `docker compose up` starts the game with one command.
- [ ] The README covers running it, the settings and the Pangolin setup.

Not covered by automated tests: the real Pangolin route and real phones. These are the first things to try by hand after version 1.0.

## Risks and open questions

The biggest risk is losing unsaved building, because a running island lives in memory only.

- A server restart ends running islands. The host's autosave limits the loss to about a minute.
- If the host has left and the island then empties, everything built since the host's last autosave is lost.
- Anyone who can reach the address can create an island. The server caps running islands, and a Pangolin passcode can restrict access further.
- A host can load an edited save file. This is accepted for a cozy game among friends.
- There is no chat filter yet. Players can mute each other, but a filter is needed before strangers can join.
- Without rooms there is no private place to chat in the first version. Whispers cover one-to-one talk.
- Art is drawn in code for the first version. Picture assets can replace it later.
- A web search on 3 December 2026 found no game or trademark named Sofa Lobby. This was not a search of the official trademark registers.
