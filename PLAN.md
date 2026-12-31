# Sofa Lobby: game plan

Dec 3, 2026 · @Gabriel Torres Gamez

## Pitch

Sofa Lobby is a small blocky island that 2–10 friends build together in the browser, with the feel of an old Habbo-style chat room. One person creates the island and the others join by link, from any device. Everyone has a character with a home and pets.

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

The world is a block grid of flat-shaded blocks with a dark ink outline, seen from an angled view that turns in quarter turns on the island. Rooms are always seen from the front.

- The island is one shared outdoor world. The host picks its size when creating it.
- A new island is generated from a random seed, one of about four billion, so no two groups get the same island unless they share a save. It is one island, or two, three or more islands a swim or a bridge apart: a small island is always one, a medium one can be two, a large one up to three, and a huge one one, three or many. The land rolls in terraces one level at a time, from smooth noise, with flat hilltops on medium and larger islands, woods and meadows, beaches of varying width, stretches of rocky shore in stone, and a pond on every island, two on a huge one. The pond is kept before the homes, as far inland as there is room, or the homes would leave none on a small island; a home that does not fit beside it comes first, and the pond is found again after the homes. Where a whole pond does not fit, a little one of 3 by 3 tiles does. On medium and larger islands a river winds from the pond to the sea where low land leads out, with a bridge where it cuts the land in two. Rocks, bushes and reeds stand by the water, the reeds on sandy banks too.
- The village is a 7 by 7 green at ground level with the notice board on a square of path in its middle. Footpaths run from the green to the patches for homes. Large and huge islands have one or more little islands with a chest, out of swimming reach.
- Every new island keeps these rules, and a unit test checks them on every size: the outer ring of the grid is sea, neighbouring tiles differ by at most one level, every patch for a home has a little work left on it and is fit for a home once that is done, and can be walked to from the notice board, every bridge can be reached, and the chests cannot. The test runs four fixed seeds and four new random ones each time, named in its title; SEED=123 runs one again, and SEEDS=500 runs that many at random. An island that breaks a rule is made again from the next seed, and after 30 tries the generator makes a plainer one.
- Each player's home is a plot on the island, and each plot has one room behind a house door. The first version had no rooms. They were the first feature after 1.0 (see Rooms).
- The look uses dark outlines and a small colour palette. All designs are original.

| Island size | Grid | Homes | Land tiles (average of 20 islands) | Suggested players |
| --- | --- | --- | --- | --- |
| Small | 32×32 | 4 | About 600 | 2–3 |
| Medium (default) | 48×48 | 6 | About 1,000 | 3–5 |
| Large | 64×64 | 6 | About 1,400 | 5–6 |
| Huge | 96×96 | 10 | About 3,100 | 6–10 |

The player numbers are a suggestion shown when creating the island, not a limit. The server allows up to 10 players on an island, and never more than the island has homes. A player who joins receives about 14 KB of tiles on a small island and about 116 KB on a huge one. The save files are about 10 KB and 56 KB.

A size of 128 by 128 was tried and left out: it was too large for a group of friends to meet on.

How the world is built:

- The world is made of columns, not free 3D. Each tile is a stack of up to 16 levels with at most one item, and a stack can have gaps: a block can hang in the air, so roofs, porches, lintels over doors and arches are possible. Up a tall build the view climbs along with the character, and a character behind a tower shows through it.
- A block in the air must hold on to another block: beside it at the same level, or directly above or below it. Taking a block out of the middle of a stack leaves a gap; taking the top one also clears any gap under it.
- A gap splits a stack into parts, and a tap works on the part it hits, as a tap on a stack always did: Build puts a block on that part, Remove takes that part's top block, so tapping the same spot again builds a tower or takes it down. Only a tap on a block's side where the spot beside it is in the air builds there instead; a box drawn in the air shows it first. The keyboard cursor reaches any level, a block in the middle of a stack included.
- A tile can have more than one floor: its ground, the top of the blocks from the bottom up to the first gap, and the top of each part above a gap that has two levels of room above it or open sky. People walk on every floor: under an overhang and on top of it, so roof terraces, balconies, upper floors and arches people walk over and under are possible. A tile needs two blocks of room under an overhang to walk on, a thing needs two, and a tree three. Things stand on the ground only, never on top of an overhang.
- A character steps one level up or down, and goes higher by stairs or by a ladder. A ladder leans on a block beside it at least two levels high, and climbs from its own tile to any floor beside it, as high as there is room over the ladder.
- A character also jumps down more than one level when there is room over the landing for the leap. A walk takes stairs or a ladder when there are some, since a jump counts as ten steps.
- When the block under someone is taken away, they fall: to the floor below on the same tile, onto a seat there (sitting), into shallow water, or else to the nearest free tile. A fall never hurts. A block is never built where someone stands, at their feet or head height, but the one under their feet can be taken away.
- An overhang over someone is drawn in front of them, and turns see-through when it covers the player's own character, like a tower in front of them.
- A path built on grass or sand is laid into it, flush with the ground, so it is not a step. A carpet lies in a room floor the same way. The ground stays under it: taking the path or carpet up brings it back. Nothing is built on a laid path or carpet until it is taken up. On any other block they are blocks like the rest.
- The sea's waves go on past the grid to the edge of the view, so the island never sits on a plain blue square.
- A bridge is a plank deck on four posts, a little above the land, with the water showing under it. Where it meets the shore it is lower, so a bridge of three or more arches gently. Characters walk on the deck.
- Blocks stack: grass, sand, stone, path, wood and roof. A house is built by stacking wood and roof blocks. Rooms added a room wall and a floor block.
- Grass, sand, floor and marble are ground. Ground placed on a tile's ground takes its place in one tap: sand turns grass into sand, marble turns a room floor into marble. A tile's bottom block is its ground whatever it is made of, so the path around the notice board can be painted too, and so can a grass or sand block on top of a hill. On its own kind ground stacks, so hills still build up. Other blocks, stone included, always stack. Painting adds no height, so it works on a stack that is full. Undo paints the old ground back. A carpet lies in marble as it does in a floor.
- Water is the lowest level. In the first version it could not be placed or removed. Now the Water entry in the build bar turns a tile with one block and no item into water, and any block built on water fills it. Changing the ground does not need water: ground is painted over ground. Only a bridge goes on water at the edge: the outer ring of the grid stays sea, so the island cannot grow to the border. Rooms have no water. Undo works both ways.
- Items stand on top of a stack: tree, flower, sofa, bench, table, fence, lantern, ladder, parasol and door, plus the game parts and rare items in Goals and play. A sofa is roof coral and seats one player per tile, and sofas placed side by side join into one long sofa. Fences join the fences and gates next to them: in a line either way, around a corner, or where lines meet. A door only goes in a wall: between two wood, stone or room wall blocks at its own height.
- A character can step one level up or down, and down further by jumping. Water and items block the way, except flowers, bridges and ladders.
- Characters swim in shallow water: water within two tiles of land, entered from ground at most one level high. The open sea stays closed, so the little islands need a bridge and nobody swims to the edge of the grid. Each step in water counts as three, so a walk goes round a pond unless swimming is much shorter. Mazes built from fences and gates can be skipped through water next to them.
- Each block type has one base colour. Its top, left and right sides are lighter and darker shades of it.
- On phones the game starts zoomed in, so tiles are large enough to tap, and the player pans around.

## Characters and social

Each player makes a simple blocky character: a body and a head, with no arms, and legs only when sitting, where they show the pose. Chat shows in speech bubbles over heads, with a chat log as the readable backup.

- A character has a name, a skin tone, a colour, a hat and a one-line motto shown when someone taps them.
- Hats: none, cap, straw hat or beanie.
- Limits: a name has up to 16 characters, a motto up to 40 and a chat line up to 120.
- Characters and pets are smaller than a block, and only one stands on a tile at a time.
- The character is remembered on the player's own device, so it travels to any island.
- Speech bubbles drift upward as new lines come in. Players within 8 tiles see them.
- Actions: wave, dance, whisper to one person by tapping them, shout to the whole island.
- A typing bubble shows who is writing, and "zzz" shows who has been idle for 2 minutes.

## Homes and pets

Every player makes one plot on the island their home, and pets live there.

- A plot is 6 by 6 tiles. A player without a home makes one on any flat, empty grass: 36 tiles with a grass top at one height, a hilltop too, with no water, slopes, sand, trees, flowers or building, and at least one tile of space to every other plot, corners included. Saves with homes that touch still load. The plot's edge and the square are drawn at the height of its ground. Standing on such land shows the square in the plot's lighter green, as near the player's middle as the land allows, with "Make your home here". The one who makes it is the owner.
- There are no free plots: a plot is there only while someone owns it. An island holds as many plots as it has homes: four on a small island, six on a medium or large one and ten on a huge one. A small island made before small islands had four keeps its six. A new island has that many patches for homes: half of them around the green, the rest further out, some up on the hills. They are nearly flat, not quite: each has a bump, a dip, a rock, a bush or a flower or two to tidy away first, and so do the flat hilltops, so a home starts with a little work on the land. Standing on a patch that is at most six tiles from being a home shows its corners and a dashed ring on each tile still to do, with "A home could go here. First make the 2 marked tiles flat, empty grass, level with the rest."; when the last one is done, "Make your home here" shows instead.
- The owner can give the plot up from the menu, and the host can free any plot. Either way the square is no plot any more: what was built on it stays as shared land that anyone can change, its room is emptied, and rare items go back into the owner's bag.
- The plot's ground is drawn in a lighter green with a thin dashed line around it, so everyone sees where it is. A plot has no fence.
- Only the owner and friends they allow can build on a plot. The owner builds their house there from normal blocks and decorates with items.
- Everyone can walk onto a plot and see it, like a garden in a village.
- A pet is adopted at the notice board once its request is done. The owner picks a dog, a cat or a bunny, in one of the six character colours or white. It follows its owner around. The dog swims after its owner. A cat or a bunny waits on the shore and hops over when its owner comes out of the water further along.
- When its owner sits down, the pet sits up too: beside them on the same sofa or bench when that seat is free, with a hop, or else where it is. It gets down if someone comes to sit there.
- Now and then a pet wishes for something: a flower, a rest on a sofa or bench, a walk on the beach, a wave or a dance. The wish shows in a thought bubble over the pet and as a message to the owner. When the owner does it, hearts rise and the pet waits two minutes before the next wish. Wishes are of the moment and are not saved.
- When an owner is not on the island, their plot stays protected and their pet sleeps on it.
- The host cannot build on someone's plot. The host can free it, or hand it to a player who has no home, the host included, for example when its owner lost their key or no longer plays.
- A house on a plot can have a working door into the plot's room (see Rooms).

## Rooms

Every plot has one room, a separate view in the spirit of a Habbo room. Only the players inside see it and hear what is said in it.

- A room is 8 by 8 tiles of floor with two cream back walls. Inside, the owner and friends with building rights build and furnish it like their plot. Visitors cannot build in a room.
- A door placed in a wall of a house on a claimed plot leads into that plot's room. Tapping the door walks the character up to it and through. A way out on the room's left wall leads back to where the player stood.
- The owner picks the door in the menu: open (anyone comes in), doorbell (the default) or locked.
- With the doorbell, a visitor rings and everyone inside sees "Let Mika in" and "Not now". Anyone inside can open. With nobody inside, the visitor is told that nobody is home.
- The owner and friends with building rights always get in, even when the door is locked. The host has no key: a locked door stops the host too.
- The owner can send a visitor out of the room. When a plot is freed, everyone in its room is sent out, and the room is emptied with its door back on the doorbell.
- Chat said in a room reaches only the players in it. Shouts and whispers reach everyone, as on the island.
- A room is private: only the players inside get its contents, its changes and where everyone in it stands. The others see a player go through a door and nothing more.
- Coming in, the view fits the room to the screen, and the island's zoom comes back on leaving.
- Doors placed inside a room are decoration only. There is one room per plot.

## Who can do what

There are four roles, and each one adds to the role above it.

| Role | Can do, on top of the role above |
| --- | --- |
| Visitor (everyone) | Walk, sit, chat and use actions. Build and remove on shared land. Make one plot their home, adopt pets and help with requests. Mute another player for themselves. |
| Friend with building rights | Place and remove things on that one plot and in its room. Go into its room even when the door is locked. |
| Plot owner | Build on their plot, and grant or remove building rights for it. Open, ring-only or lock their room's door, and send visitors out of the room. Give the plot up. |
| Host | Save and load the island. Kick or ban players. Switch building off for a player, free a plot or hand it to a player without a home, and replace the island link. No building rights on anyone's plot. |

Everyone can build and remove on shared land, so friends can fix and improve each other's work. The game does not record who placed a block. A ban lasts while the island runs and is tied to the player key. The host's powers stop at room doors: the host cannot open a locked room.

## Goals and play

A notice board in the middle of the island shows gentle requests, and finishing them unlocks new things for everyone.

Requests come in strands. Each strand starts small, and its next request shows, and counts, only once the one before it is done. The first version had the five requests marked with a star, all open at once.

| Strand | Request | Reward for the island |
| --- | --- | --- |
| The garden | Plant 5 flowers ★ | Pink and yellow flowers |
| | Lay 10 path blocks ★ | The fence item |
| | Plant 3 trees on shared land ★ | The pet can be adopted |
| | Plant 20 flowers | Purple flowers and the hedge block |
| | Put up 5 lanterns on shared land | A golden lantern for everyone on the island |
| The water | Build a bridge of 3 blocks ★ | The table item |
| | Dig a pond of 8 water tiles | The brick block |
| | Build a bridge to a little island and open its chest (large and huge islands only) | Rocks, bushes and reeds to build with |
| A home and its room | Tidy a marked tile where a home could go | The campfire item |
| | Make a home on flat, empty grass | The carpet block and the bed |
| | Put a door in a wall | The armchair |
| | Put 2 armchairs in a room | A golden sofa for everyone on the island |
| | Sit by a campfire (comes after the tidying) | The speaker block |
| | Put up 3 lanterns in rooms | A golden tree for everyone on the island |
| Together | Two players sit on a sofa together ★ | A star next to the island's name |
| | Two players dance at the same time, within hearing | The marble block |
| | Two players sit round a campfire (comes after the next one) | A golden campfire for everyone on the island |
| | Visit a room with a friend (comes after the first home) | A golden bench for everyone on the island |
| Up on the roofs | Climb onto a roof | The parasol item |
| | Take 3 tumbles off a roof: a fall when the block under someone goes, or a jump down | A golden ladder for everyone on the island |

- Everyone's building counts towards the requests. The server keeps the count.
- A chest on a little island opens once, for the first player who taps it, and gives them a random rare item.
- A request for two players only shows when at least two players are on the island. When nothing is open but requests are left, the board says that more show up as these are done, or that the next ones need more players.
- A golden reward goes into the bag of every player on the island at that moment.
- Everything else is available from the start: the first version's blocks, the tree, the white flower, the sofa and the bench.
- Villagers visit now and then: white with a coral scarf, they wander shared land and show their own ask on the board, such as "Put up 2 lanterns". There are eleven asks: flowers, lanterns, benches, a pond, paths, trees, roof blocks, windows, a ladder, climbing onto a roof, and lighting a campfire. A villager only asks for what the island can build. When it is done, every player on the island gets a random rare item and the villager leaves. The next one comes five minutes later.
- Rare items are golden versions of the tree, sofa, bench, lantern, ladder and campfire, with a white sparkle. Each player keeps theirs in a bag, which the save holds by key fingerprint. They are built only on the player's own plot or in their own room, and go back into the owner's bag when taken off, or when the host frees the plot.
- Players trade rare items from the player card: give one, ask for one, or both. The offer goes only to that player, who accepts or turns it down. Everyone can see which rare items a player holds.
- Game parts let players make small games: a gate, a switch that opens and closes the gates up to 5 tiles away on the same land, a teleporter (a walk that ends on one goes on to the next free one) and one-way tiles that nobody steps onto against the arrow. They are available from the start.

## Controls

Every action works with touch, mouse and keyboard, and none needs a long press or two fingers.

| Action | Touch | Mouse | Keyboard |
| --- | --- | --- | --- |
| Walk | Tap a tile with the Walk tool. Tap a roof's top to walk onto it | Click a tile or a roof | WASD or arrows: held down, the character keeps walking. With Shift, the step goes to the highest floor of the next tile, such as onto a roof |
| Sit | Tap a sofa or bench | Click a sofa or bench | F when next to it |
| Go through a door | Tap the door | Click the door | F when next to it |
| Switch walking and building | Tool buttons | Tool buttons | B |
| Place a block | Tap a stack to build on it. Tap a block's side where the spot beside it is in the air to build there | Click a stack, or a block's side | Arrows move a tile cursor, Page Up and Page Down raise and lower it, Space places |
| Remove a block | Tap a stack with the Remove tool: its top block comes off | Right click, or the Remove tool | Delete takes the block just under the tile cursor |
| Undo own last action | Undo button | Undo button | Ctrl+Z |
| Pick a block | Toolbar | Toolbar | Number keys |
| Zoom | Plus and minus buttons, or pinch | Buttons, or wheel | Plus and minus keys |
| Turn the view | Turn button | Turn button | Q and E |
| Flip a switch | Tap the switch | Click the switch | F when next to it |
| Trade rare items | Tap a player, then the trade form | Click a player | Tab to the card's form |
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
- The host downloads a save file and loads it later to continue. The save holds blocks, homes, rooms, pets and request progress.
- While the host is connected, their browser receives an autosave every minute. It is kept on the host's device and offered on the start screen. Only the newest autosave is kept, and the host can delete it from the menu.
- When the server is stopped (a restart or a redeploy), it first sends each host who is there a fresh autosave, then tells everyone: the host that the island is saved on their device and can go on from the start screen, the others that the host can open it again and share the new link. It waits for that to go out, at most 3 seconds.
- Each device creates a secret player key on first start and keeps it. The save stores a fingerprint of that key per plot, so a player gets their plot back only with the matching key. The fingerprint is mixed with the island's own random id, so it is different on every island.
- If a player loses their key (new phone, cleared browser), the host can hand the home back to them.
- The save file carries a version number. The game refuses a file with a version it does not know, with a clear message. Blocks and items are stored by name, so a save still loads after new ones are added.
- Version 2 added rooms. Version 3 turned the yes-or-no pet into a kind and a colour, and added bags of rare items. Version 4 packs a run of the same block as name*count, so a tower 256 high stays a short line in the file. Version 5 allows "air", a gap in a column under an overhang, never at either end. Version 6 keeps the day a player planted a tree, as "|tree@20426", in whole days since 1970 (UTC): a day, not a time, and only on trees. Older files go through one upgrade step per version before they are checked, so version 1 to 5 files still load: version 1 gets an empty room on every plot, a version 2 pet becomes an orange dog, and trees from before version 6 are grown.
- One message to the server holds at most 600 KB, and loading sends the whole save in one. A save bigger than that is refused on the device, with a message, before it is sent.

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
| Loaded save file is valid, and nested no deeper than copying it can take | A save file is untrusted input |
| A message that throws closes only its own connection | One bad message cannot take down every island |
| Cap on running islands | Protects the homelab's memory |
| Rare items come from the builder's bag, onto their own plot or room | Nobody builds rare items they do not have, or on someone else's land |
| A trade goes through only if both still hold the items | Nobody trades away what they no longer have |
| Weather lookups only by the host, at most every 10 seconds | Keeps the island within Open-Meteo's fair use |

Other protections:

- Players never see each other's IP addresses, because all traffic goes through the server.
- No player's device receives chat that was not meant for them.
- A room's contents, its changes and where anyone inside stands reach only the players in that room. A player outside learns only that someone went through a door.
- The host's save file holds every room, so the host could read from the file what is built in a locked room. The host still cannot go in, or see who is where inside. This is accepted: the save must keep rooms, and it stays with the host.
- Chat is never written anywhere: not to a file, not to a save and not to the server's log.
- The server's log holds no names, mottos or IP addresses. It records only events such as "island created" and "message rejected".
- The game page loads nothing from other websites: no fonts, no scripts and no usage tracking. Its font files come from this server.
- The page's content security policy enforces Trusted Types: no page code writes HTML from strings, so any such attempt is refused. The page also opens no window that could reach back to it (Cross-Origin-Opener-Policy).
- When the public address is HTTPS, the server tells browsers to come back by HTTPS only, for a year (Strict-Transport-Security), for this address only.
- A save file holds names, mottos, plots and key fingerprints, and no chat. It stays with the host.
- The game does not record who placed or removed a block.
- Island codes are long and random, so they cannot be guessed. The host can replace the island link, which makes the old one stop working.
- The island code is the part of the link after #, which browsers do not send when they load a page. So it is never in the proxy's request logs, and link previews never see it.
- The link preview picture is the same for every island and shows no real island.
- The weather city is the host's choice, stays in the server's memory, and goes only to Open-Meteo, never to players or into the save. Players' browsers never contact Open-Meteo.
- A trade offer reaches only the player it is for. Bags of rare items are visible to the island's players, and the save holds them by key fingerprint.
- Night uses each player's own clock in the browser. The time is never sent.
- Chat is shown as plain text only.
- Traffic is encrypted up to the server. Whoever runs the server could technically read chat while it passes through.
- A banned player who clears their browser gets a new key and can return. This is accepted among friends.

## Sound

Short blips for other players' chat (one each for say, shout and whisper), a soft chime when someone joins or a villager gives a gift, and quiet lounge music: four soft seventh chords, a bass and a sparse tune. There are four pieces. By day two take turns about once a minute: the first lounge piece, and a brighter one a little quicker with a bass that walks up the chord. At night, by the player's own clock, a slow, low one with few notes plays. Inside a room a cosy one plays its chords short on the off beats, as a jazz piano does. The piece changes at the end of a bar, never in the middle of one. Everything is made in the browser with Web Audio, and no sound file is loaded. Browsers allow sound only after the first touch, click or key. The menu has switches for sound effects and for music, kept on the device. A hidden tab is silent. Sound is never the only signal: every sound goes with a message or a change on screen.

## First version and later

The first version is the smallest island where friends can walk, chat, build and save.

First version:

- [x] Generated island in three sizes, with 7 blocks and 6 items
- [x] Tap-to-walk, sitting and speech bubbles with a chat log
- [x] Character with name, skin tone, colour, hat and motto
- [x] Six plot sites, one plot per player, protected by the player key. Later: homes on any flat, empty grass, which the owner can give up
- [x] All four roles
- [x] One pet type
- [x] Notice board with five requests
- [x] Save file with version number, load and autosave
- [x] Server with island links and the server checks
- [x] Start, character and menu screens
- [x] The look, colours, layout, states and motion as described in their sections, including reduced motion
- [x] Three welcome hints on first visit: walk, chat, place a block. They show once and can be skipped.

Later:

- [x] Rooms inside houses, with doorbell, locks and room owner powers (first after 1.0). See Rooms.
- [x] Game parts for player-made mini-games. See Goals and play.
- [x] Trading and rare items. See Goals and play.
- [x] More pets, pet wishes and villagers who post requests. See Homes and pets, and Goals and play.
- [x] Sound. See Sound.
- [x] Night palette, with lanterns and lit windows. See Night palette.
- [x] Real-time weather that follows a city the host picks. See the notes below.
- [x] Rotating the view. Taps, keys and the build cursor follow the turned view. Sofas and fences join along the view, and characters keep facing left or right on screen.
- [x] Placing and removing water. See World.
- [x] Upgrading old save files when the format changes. See Multiplayer and saving.
- [x] New islands with terraces, hilltops, woods, rocky shores, rivers with bridges, and one island or several. See World.
- [x] Swimming in shallow water. See World.
- [x] A huge size with ten homes, little islands with a chest, a picture of the new island before it is made, and an island map. See World, Goals and play, and Interface.
- [x] Space between homes, homes on flat high ground, and sitting down and standing up in 150 ms. See Homes and pets, and Motion.
- [x] Campfires, beds and speakers. See Campfires, beds and speakers.
- [x] A day that goes round: morning, day, golden hour, dusk and night, by the player's clock or the sun where the host lives, and in step with the weather. See A day that goes round.
- [x] Snow that lies on things while it snows. See Snow that lies on things.
- [x] Sitting on the ground, on a ledge or a roof's edge, and on the beach by the water. See Sitting anywhere.
- [x] Requests that teach tidying a patch before the home, and the campfire requests. See Requests for tidying and the campfire.
- [x] Seasons by the player's clock, and touches at dusk: fireflies by reeds, and a rainbow after rain. See A day that goes round.
- [x] Trees that grow: a tree a player plants is a sapling on its first day, young on the next two, and grown from the third, with a shadow to match. Days turn at midnight UTC for everyone, by the server's clock when planted and each player's when drawn. Trees that came with the island, and the golden tree, are grown. Taking a tree up and putting it back starts it again as a sapling; undo puts it back as old as it was. A young tree blocks the way as a grown one does, and blossoms only when grown.
- [x] Photo mode, from the menu: the buttons go away and a small bar stays, with a switch for names and speech bubbles, Save the picture and Done (or Escape). Walking, turning and zooming still frame the shot; the chat, the tools and the build cursor are put away. The picture is a PNG of the island view at the screen's own sharpness, named after the island, made in the browser: it goes nowhere else. The bar is not in it.
- [x] A golden hour that looks like one: sunlight from the morning to the golden hour, with shadows from blocks, trees, furniture and characters, and sides lit warm towards the sun and cool away from it. See A day that goes round.

Notes for real-time weather:

- The island shows the current weather of the host's city: clear, cloudy, fog, rain, snow or storm.
- The host types a city in the menu. The game does not read the device's location, and weather is off until the host switches it on.
- Players see the weather but never the city's name. Weather still hints at where the host lives, so the menu says this next to the city field. The city stays in the server's memory: it is not sent to players and not saved.
- The server, never a browser, asks Open-Meteo (OpenMeteo GmbH, Switzerland; servers in Europe and North America): once to find the city, then for the current weather every 15 minutes while someone plays. The host can look up a city at most every 10 seconds. This is the game's only outgoing connection from the homelab. The free API is for non-commercial use, and the menu credits Open-Meteo and GeoNames as their licence asks.
- When rain or a storm clears to a clear sky, the server sends a rainbow with the weather, until the next reading 15 minutes later. A player who joins meanwhile gets it too.
- Rain and snow fall in steps, eight a second, under the names and bubbles. Fog, clouds and storms dim the terrain, not the characters. The weather's name shows next to the island's name for everyone, which is all that shows with reduced motion.
- Weather is decoration only. It never blocks building or walking.

## Campfires, beds and speakers

Built on 4 December 2026.

- A campfire: an item on the ground, a ring of stones, two crossed logs and a flame in three tiers that flickers in the 800 ms steps the water and trees use, so it costs no more to draw. From dusk it glows like a lantern. It is decoration only: it never spreads and never hurts. People sit round it on the ground, facing it (see Sitting anywhere). With reduced motion the flame stands still. The tidy request unlocks it.
- A bed: one tile, with a headboard, a pillow, the blanket and a lower footboard. Its head is towards the island's north (its -y), whichever way the view is turned. Beds side by side join into one wider bed, as sofas join. F, Sit or a tap on it lies the character down: the head, as wide as when standing, on the pillow with the eyes closed, and the body a bump under the blanket that fills most of the bed. Any walk gets it up. The home request unlocks it. It was two tiles long at first, but a character looked lost in it.
- A speaker: a block, built and taken away like any other, with no owner. It is only for the look: two cones on its two visible sides. It plays nothing, and the normal music goes on as before. Sitting by a campfire unlocks it.

## A day that goes round

- The day has five parts: morning, day, golden hour, dusk and night. Each tints the terrain, the blocks, the furniture and the sea: the morning soft and a little pink, the golden hour warm, dusk violet and darker, the night blue as before. Characters, names, flowers, lanterns, campfires, game parts and rare items keep their colours. Windows, lanterns and campfires light up from dusk. In any tinted light the sides of blocks are shaded more gently, so they stay readable. The night music plays at night only.
- By each player's own clock, which is never sent: morning from 6:00, day from 9:00, the golden hour from 17:45, dusk from 19:15 and night from 20:00 to 6:00, so friends in different time zones each see their own time.
- When the weather follows the host's city, the host can tick "Morning, golden hour and night follow the sun there too". Then the server asks Open-Meteo for sunrise and sunset with the weather and tells everyone only the part of the day, never the times: morning from half an hour before sunrise to two and a half hours after, the golden hour in the hour and a half before sunset, dusk for 45 minutes after it. It hints at where the host lives no more than the weather does, and the menu note says so. Turning the weather off turns this off too.
- It goes with the weather: clouds and storms mute the golden hour halfway to day and darken the dusk, fog pales the morning, and rain at night is darker still.
- The sun is out from the morning to the golden hour, in clear weather or with the weather off: low in the east-north-east in the morning, high in the south by day, and low in the south-west in the golden hour. Blocks, trees, furniture and characters throw shadows away from it onto the ground, the water and the tops of blocks: long in the morning and the golden hour, short by day. A shadow keeps the colour under it, only darker and a little cool. In the morning and the golden hour, a side facing the sun is lit warm and a side turned away from it is cool; by day the sides keep their 85% and 72%. A thing standing in another's shadow is in shade all over. A character's shadow lies only on open ground at their feet, stops at walls and steps, and waits on the ground below during a fall; a swimmer has none. The shadows turn with the view. From dusk, under clouds, in fog, rain, snow or a storm, and in rooms there is no sun.
- The shadows are worked out once and kept. After a change, only those near what changed are worked out again, so a zoom, a pan and the 800 ms steps cost nothing more. Measured with Playwright, a whole new picture takes 1 to 3 ms more on a medium island (6 to 9 ms in all) and 10 to 22 ms more on a huge one (110 to 190 ms in all).
- The seasons go by each player's own clock, as the day does: spring from March, summer from June, autumn from September, winter from December, in the north for everyone. In autumn each tree is still green, turning lime, orange or coral red, chosen by its place on the island so a turn of the view keeps the colours. There is no yellow: the flowers' yellow reads as orange on a tree, and a clear one would pass for the rare golden tree. In spring one grown tree in four is a cherry in full pink bloom with white flecks, half have pink and white blossom scattered over their leaves, a different scatter on each, and the rest stay green. Saplings and young trees do not blossom. Summer and winter keep the green, and winter has its snow when it snows. The rare golden tree stays gold. Every autumn colour keeps the contrast of the other top faces, and a test checks it.
- Fireflies come out at dusk and stay through the night, over a third of the water within two tiles of reeds: reeds grow by ponds and rivers, and where a player plants them. Each drifts slowly and flashes for a second or two, then stays dark for longer, at its own pace. With reduced motion they hang still and lit. There are none in rain, snow or a storm, or in rooms.
- A rainbow after rain shows only in the golden hour: a faint arc of six bands over the side of the screen the shadows point to, away from the sun, behind everyone. It fades in over 3 seconds and out over 1, and fades the same with reduced motion, because it does not move.
- The Look and colour rules hold: every top face keeps 3:1 against the ink at every part of the day in every weather (the lowest is dusk under clouds), every side 2.45:1 (roof coral's side on a rainy night), a top in a shadow 3:1, or 2.45:1 in the golden hour (the water, 2.56), and a sunlit side 2.45:1 (the lowest is 2.87). A test checks each one. Colours do not animate: the tint changes in one step when the part of the day changes.

## Snow that lies on things

- While it snows, a light dusting lies on the top faces where snow would settle: the ground, block tops, roofs, trees, bushes, fences, beds and the backs of sofas and benches. Each top is frosted a little (snow white at 20%) with two small drifts on a tile and one on a small top, at places fixed for each tile, so what is under it still shows. A full white cover looked too thick. None lies on water, under an overhang, in rooms, on flowers, lanterns, ladders or game parts, or on a campfire's tile. At dusk and night it goes halfway to the tint, so it stays pale.
- It is drawn into the terrain picture, so it costs nothing a frame. It goes when the snow stops. The snow has no outline of its own, and the frost stops short of the tile's edge, so the grid lines are not doubled or lightened.

## Requests for tidying and the campfire

- The home strand starts with tidying: "Tidy a marked tile where a home could go" counts when a marked tile of a home's patch becomes flat, empty grass, and making a home on a patch with nothing left to tidy counts too. It unlocks the campfire. "Make a home on flat, empty grass" comes after it and unlocks the carpet and the bed.
- After the tidying, "Sit by a campfire" unlocks the speaker, and in the together strand "Two players sit round a campfire" gives everyone a golden campfire. Villagers can ask "Light a campfire" once it is unlocked; a villager asks only for what the island can build.
- Falling already has its request: "Take 3 tumbles off a roof", after "Climb onto a roof", gives everyone a golden ladder. It stays as it is.

## Sitting anywhere

- A Sit button next to Wave and Dance, and F with nothing to use nearby, sit the character down where it stands. Any walk stands it up again.
- A player who sends nothing for a minute (no walk, no chat, no building, not even typing) sits down where they stand, as if they had pressed Sit. The server does it, so it works with the tab in the background too. Not in the water, and not someone already sitting. After two minutes the "zzz" shows as before. If the floor under it goes, it falls unhurt as when standing.
- On open ground it sits facing the way it last walked, or towards a campfire in front of it. At a ledge or a roof's edge with a drop of a quarter level or more in front, it sits on the edge facing the drop, with its shins down the side. On a beach next to the water it faces the sea with its legs over it.
- The seated pose is the one used on sofas. Sitting on the ground counts for the pet's wish for a rest.

## Ideas under evaluation

These were proposals from 3 December 2026. Most of them were done the same day and are now part of the sections above: space between homes, sitting down and standing up, generator checks, the new terrain, homes on flat high ground, shore decorations, the new island preview, rivers, swimming, little islands, the huge size and the island map.

Decisions made on the way:

- Swimming is in shallow water only.
- The very big map is the Huge size, 96 by 96 with ten homes. 128 by 128 was too large.
- A new island does not need to be one large island: it can be several small or middle-sized islands.

- Walkable roofs, the ladder and falling are done: see How the world is built.
- Things stay on the ground floor only: a tile holds one thing, and things on upper floors would change the save format. Player positions are not saved, so walkable roofs needed no save change.
- A stack is at most 16 levels high, down from 256: a tower of 256 could not be seen whole on any screen, and 16 levels are room for a house of four floors. A save with a taller tower still loads, with the tower cut down to 16 levels.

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
| World | Speaker | `#aca7bb` | 6.1:1 |
| World | Snow | `#f4f6fb` | 13.2:1 |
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
- Terrain colours have similar brightness (1.0:1 to 2.3:1 between neighbours), so every terrain also carries a pattern: wave ticks on water, dots on sand, brick lines on paths and speckles on stone. Grass stays plain apart from a few small tufts, and water sits just under the grass. A pond then looks filled, not like a pit, and the sea meets the beach as a low shore.
- Plot ground is too close to grass to rely on colour, so a thin dashed ink line on the ground marks a plot's edge. This is a drawn line, not a fence. It runs a little inside the plot, because on the tile edges it would disappear into the ink outlines of the grid.
- Every skin tone passes 3:1 against the ink outline or against every ground colour. Tone 5 is the one that relies on the ground: 5.3:1 on grass, 7.9:1 on sand, 3.6:1 on stone and 6.9:1 on plot ground.
- Heads are shaded more gently than blocks, with the side at 84% brightness. Face details are ink on skin tones 1 to 3 and cream on tones 4 and 5.
- Flowers always have an ink outline. There is no red flower, because red on green is hard to tell apart for many colour-blind players and clashes with the roofs.
- Colour is never the only signal. Names always show over heads, and a tile where placing is not allowed shows a crossed outline instead of a red tint.
- A selected tile or focused control shows a double ring: ink outside, white inside. This stays visible on every colour.
- The coral main button appears at most once per screen. Kick, ban and delete use an ink button with a confirm step.
- Menus and the HUD follow the Diorama design system of TORRES.: title bars, block-like shadows and a recessed hotbar tray. Reading text is Rubik, speech bubbles too. Chat is at least 16 px and name labels at least 14 px. The pixel font Pixelify Sans is only for the logo, window titles and the island's name. Both fonts are served from this server with their licences. The logo sits next to a sofa drawn like the game's own.
- The start and character screens show a made-up island behind their panel, drawn like the real one and drifting slowly (still with reduced motion), so the first screen already looks like the game.
- There is one daytime palette in the first version.

Colours for later versions are fixed now, so later features need no new colour decisions. Contrast is against the ink colour unless stated.

| Feature | Colour | Hex | Contrast |
| --- | --- | --- | --- |
| Rooms | Wall | `#fff3d6` | 12.9:1 |
| Rooms | Floor, also fences | `#e8c48f` | 8.6:1 |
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
- Night is one of five parts of the day: see A day that goes round for the others, their tints and when they come.
- Lanterns and campfires light up from dusk with a soft glow, and window blocks light up in flower yellow. By day their glass is water blue.
- The roof's night top face is 3.49:1, which the test accepts as 3.5:1.

Adding a colour after this:

- A new colour is allowed without review when it passes 3:1 against the ink, or 3:1 against every ground it can stand on, and it also carries a cue that is not colour.
- The palette unit test checks every colour in these tables, so a failing colour stops the build.

## Motion

Motion is small and quick for things players do all the time, and saved up for the rare moments that deserve a little celebration. Nothing ever waits for an animation: input works during every one of them.

| Moment | Why it moves | How often | Motion |
| --- | --- | --- | --- |
| Walking, joining, leaving | Shows where a character went, so nobody teleports | Constant | A plain two-frame hop per tile at 120 ms per tile, with no easing. A joining character drops in from 8 px above over 300 ms. A leaving one fades out over 200 ms |
| Climbing a ladder | Shows how the character got up | Sometimes | Straight up the ladder on its tile at 150 ms a level, then across onto the floor; down is across, then down the ladder |
| Falling and jumping down | Funny, and shows that nobody gets hurt | Rare | The character hops up off the edge and drops along a curve, faster the higher it was, with its hat lifting off and eyes wide. On landing it squashes flat and springs back, dust puffs out, and after a drop of two levels or more three stars circle its head for 1.6 seconds and its eyes are crosses. A slide whistle goes down, and a bump sounds as it lands. Through my own fall the view holds still, so I see myself tumble, and from the landing it glides down after me in 250 ms. With reduced motion the character and the view are there at once, and the stars stand still |
| Sitting down and standing up | Shows the change of pose, so it does not snap | Often | The body lowers onto the seat over 150 ms with the quick ease-out curve, once the walk there is done, and rises the same way. Seated, the character sits back in the seat and faces out of it, away from its back, with its lap along the seat and its shins down the front. A pet sitting with its owner sits up on its haunches. On the ground the lap is on the ground; at a ledge or by the water the character sits further out with its shins down the side. In a bed it lies down the same way, with the head on the pillow |
| Swimming | Shows that the character is in the water | Sometimes | Only the head and shoulders show above the surface. Instead of hops, the swimmer bobs 1 px in the waves' 800 ms steps, and a ring spreads round them every 1.6 seconds. Stepping in throws up four drops for 350 ms. With reduced motion only a still ring shows |
| Placing and removing a block | Confirms the tap was heard | Very often | A placed block drops 4 px and settles from 106% to 100% size in 120 ms. A removed block shrinks to 90% and fades in 100 ms. A path or carpet laid into the ground does the same with its flat face only, and without the drop. A bridge moves as its deck on posts |
| Speech bubbles and typing | Makes new chat noticeable without a sound | Often | A bubble grows from 95% to 100% and fades in over 150 ms. Older bubbles slide up 200 ms. The typing bubble shows three dots that pulse in turn |
| Chat log and name labels | Shows what is new without disturbing reading | Often | A new chat log line fades in and slides up 8 px in 150 ms. Older lines never move on their own. A name label fades in over 150 ms when its character appears, and glides to its new place in 150 ms when labels re-stack |
| Buttons, drawer and messages | Feedback, and showing where a panel came from | Often to sometimes | A pressed button shrinks to 97% in 160 ms. The "More" drawer slides up from the bottom edge in 250 ms and leaves the same way. "Island saved" slides down from the top in 200 ms. The prompt at the bottom (a home, the doorbell, a trade offer) and the photo bar fade in and rise 8 px in 150 ms, and go at once; with reduced motion they only fade. Photo mode puts the buttons away at once |
| Where a home could go | Avoids a sudden change in the world | Sometimes | The square for a home, in the plot's lighter green with its corner marks, fades in over 150 ms when it appears. It does not move when it shifts with the character's walk. The marks on tiles still to tidy come and go at once: the tile's own place or remove motion shows the change |
| View changes | Avoids a sudden jump | Sometimes | The view glides back to the character in 250 ms. Zoom steps take 150 ms. A block that hides the character fades to see-through in 150 ms. Going through a door fades the new view in over 200 ms |
| Water, trees and grass | Makes the island feel alive | Always, but slow | Water's wave ticks shift in a three-frame cycle, one frame every 800 ms. A tree's leaves lean 1 px to each side in a cycle of four 800 ms steps. About one grass tile in eight has a small tuft that leans 1 px the same way. Each tree and tuft starts at a different point, so they never move in step. A campfire's flame changes height in the same steps |
| Fireflies and the rainbow | Makes an evening by the water, and the end of the rain, feel like one | Dusk and night by reeds; rarely after rain | Fireflies drift a third of a tile on slow curves of 10 to 16 seconds and flash for a second or two, then stay dark for longer, each at its own pace. The rainbow does not move: it fades in over 3 seconds and out over 1. With reduced motion the fireflies hang still and lit, and the rainbow still fades |
| Small signs of life | Cute, and shows who is present or idle | Always visible, but tiny | Characters blink every few seconds. The pet wags, hops once when its owner returns and sleeps with a floating "z". Characters have no arms, so a wave is two little hops in place in 600 ms, which stay with reduced motion as they are the only sign of it. Dance is a side-to-side hop until the player walks |
| Rare happy moments | Delight | Rare | A finished request sends a burst of small block-coloured squares from the notice board for 900 ms, and the reward pops out of it. Claiming a plot draws the dashed line around it in 600 ms. When a plot is given up or freed, the line runs back in 300 ms. A golden gift shows a gold sparkle that rises 8 px above my name and fades, 600 ms in all. On joining, the island's tiles rise in a ripple from the middle within 500 ms. Adopting the pet shows three small hearts |

Motion rules:

- Quick motions ease out, using the curve `cubic-bezier(0.23, 1, 0.32, 1)`. The drawer uses `cubic-bezier(0.32, 0.72, 0, 1)`. Only walking is linear.
- Only position, size and see-through level are animated. Colours do not animate.
- Bounce is allowed only in the rare happy moments.
- Moving things are drawn on their own layer above the ready-made terrain picture, so an animation never forces the whole island to be redrawn.
- Water, trees and grass move in slow steps of a few frames, not smoothly, and all on the same 800 ms tick, so the terrain picture is drawn again once a step and not once for each of them. This keeps their cost low on phones: idle frames on a huge island stay at 60 a second.
- The next terrain picture, for the next step of the waves, is drawn behind the one on show, 4 ms a frame, and swapped in when it is done. Drawing it all at once took 50 to 150 ms and made a walk stutter on every step of the waves. Only a changed tile, a zoom, or a view that jumps right off the picture draws it at once.
- A pan or a walk only moves the picture: it is copied over by whole device pixels and only the strip it uncovers is drawn, the same way behind the one on show, or at once when the view nears the picture's edge. A strip is drawn for the time the picture was drawn for, so the waves and trees match across the seam. Before, every 64 pixels of a pan drew the whole picture again, which made fast pans stutter where the browser draws the canvas without the graphics card: in Chromium drawing in software, late frames in a fast pan fell from 33 to 2. A test checks that a moved picture matches the same picture drawn whole, but for the antialiasing of a wave dash where it crosses a seam.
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
| Start | Create an island (name, size with suggested players and homes, a picture of the new island from above with "Another island" to roll a new one), load a save file, continue from the autosave | Create island |
| Character | Name, skin tone, colour, hat and motto. Shown on the first visit and from the menu | Done |
| Island | The game itself. In a room, the title reads "Mika's room" | None |
| Menu | Player list with mute, and kick and ban for the host. The room's door, "Send out" and "Give up your plot" (plot owner). Copy the island link, replace the island link (host), save the island (host), delete the autosave (host), leave. The island map: the land from above with homes, players and the notice board, and me marked with a white ring. A tap on the map, or the button for the notice board or a home, walks there. The privacy notice | None |

Opening an island link skips the start screen. Text is in English in the first version. The character and start screens open with one line that says what Sofa Lobby is, and link the privacy notice.

Tools and layout:

- Three tools are always visible: Walk, Build and Remove. The active tool is marked, so a tap never means two things.
- An Undo button takes back the player's own last action.
- Zoom has on-screen buttons. Pinch and the mouse wheel are shortcuts, not the only way.
- Top edge: the island's name on the left and the menu button on the right.
- Left edge: Walk, Build and Remove, stacked.
- Right edge: zoom in, zoom out and Undo, stacked.
- Bottom edge: the Chat button. With the Build tool active, five block slots and a "More" drawer sit next to it, or four slots on screens narrower than 380 pixels.
- Every button is at least 48 pixels. This layout fits a 390-pixel-wide phone without scrolling, and stays the same on a computer.
- The menu and the start screen are one column on a phone. From 800 pixels wide, the menu has two columns: the players, the map and the plots on the left, and the weather, sound and actions on the right. The start screen shows the island name and size next to a larger preview. A solo host's menu then fits a 1280 by 800 laptop without scrolling.
- On phones the default zoom draws a tile about 56 by 28 pixels, so about 7 tiles fit across the screen.
- The layout works in portrait and landscape and keeps clear of notches. When the on-screen keyboard opens, the player's own character stays visible.
- A block that hides the player's own character turns see-through. This replaces rotating the view in the first version.
- When name labels would overlap, they stack upward instead of covering each other.

Accessibility:

- A chat log lists the lines the player could hear in this session. It lives in memory only and is cleared on leaving, and screen readers announce new lines.
- The prompt at the bottom is a status region: screen readers announce a doorbell, a trade offer, a place for a home and what is left to tidy there. Its text changes only when the message does, so walking on does not repeat it.
- The island's own label names its keys, Shift for climbing included.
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
| Server restarting | The host: "The server is restarting. Your island is saved on this device: continue it from the start screen in a moment." Everyone else: "The server is restarting. The host can open the island again in a moment, and share the new link." |
| Save file invalid or unknown version | "This save file can't be loaded." with the reason |
| Island saved | "Island saved" |
| Link copied | "Link copied" |
| Building on someone's plot | "This is Mika's plot. Ask them for building rights." with the owner's name |
| All homes taken | "All the homes on this island are taken. The host can free one." |
| Home on unfit land | "A home needs flat, empty grass, 6 by 6 tiles, all at one height: no water, slopes, trees or building." |
| A patch nearly fit for a home | "A home could go here. First make the 2 marked tiles flat, empty grass, level with the rest." |
| Home over someone's plot | "That land is part of someone's plot." |
| Home next to another | "Homes keep one tile of space between them. Move a step away from the other home." |
| Chest already open | "Someone opened this chest already." |
| No way to a place on the map | "There's no way there from here." |
| Way blocked | The tile shows a crossed outline and the character stays put |
| No open requests | "All requests are done.", or "More requests show up as you finish these." while a strand goes on |
| Name already on the island | "That name's already taken here. Try another." |
| Door not in a wall | "A door goes in a wall: put wood, stone or room wall blocks on both sides of it first." |
| Door on a free plot | "Only a door on someone's plot leads to a room." |
| Rang the doorbell | "You rang the doorbell. Wait for someone to open." Everyone inside sees "Let Mika in" and "Not now" |
| Nobody in the room | "Nobody is home. Try again later." |
| Nobody opened | "Nobody opened the door." |
| Door locked | "The door is locked." |
| Sent out of a room | "The owner asked you to leave the room." |

Words used in the game:

- Island: the shared outdoor world.
- Plot, also called home: the 6 by 6 patch of the island that belongs to one player. It exists only while someone owns it.
- Shared land: every part of the island that is not a plot.
- Block: a piece that stacks. Item: a thing that stands on top of a stack.
- Request: a small goal shown on the notice board.
- Island link: the address a host shares so friends can join. The word "room" means only a room inside a house.
- Room: the private space behind a plot's house door. Way out: the door inside a room that leads back to the island.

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
| Settings | Environment variables | Port, player cap, island cap, island expiry, rate limits and the public address |

Repo layout: `client/`, `server/`, `shared/`, `tests/`, `scripts/`, `Dockerfile`, `compose.yaml`, `README.md`.

Running it in the homelab:

- `docker compose up` starts the game on one port. A `/healthz` address reports that it is alive.
- Pangolin needs one HTTPS resource that points at the container. WebSockets pass through without extra setup.
- The Pangolin resource must not require a Pangolin login, otherwise friends cannot open the island link. A passcode or share link is possible as an extra gate. To confirm in the installed Pangolin version.
- The server counts rate limits per connection, so it does not depend on proxy headers.
- The server sends text files compressed, in brotli or gzip: the game's script goes as a third of its size. Browsers keep the script and style, whose names change with each build, for a year, and check the other files again on each visit by their tag, which costs a short "not changed" answer. Game messages over 1 KB go compressed too: a huge island's 130 KB of tiles reaches a joining player as about 3 KB.
- Restarting the container ends all running islands. Each host who is there gets a fresh autosave first, and continues from it.
- The game runs at https://sofa.fuet.ch, on the same Pangolin as fuet.ch and arc.fuet.ch, on a server in Switzerland. `PUBLIC_URL` is set to that address, because link previews need absolute links.
- A Pangolin passcode or share link stops chat apps from loading the page, so shared links then show no preview.

Privacy notice, link preview and search:

- A privacy notice at `/privacy/` follows the Swiss Federal Act on Data Protection, in the same form as the notices on fuet.ch. It covers the proxy's request log, country check and 7-day deletion, what the game handles and for how long, the player key, island links, save files and the browser's local storage. It names the operator, and it is linked from the character screen, the start screen and the menu.
- The page has a title, a description, a canonical link and Open Graph tags for link previews. The preview picture is 1200 by 630 pixels, a still of the island in the golden hour with five players, kept sparse so it reads at a glance: two on the sofa, two round a campfire, and Jo caught in the middle of a jump off the roof, with long shadows towards a tree on the green, rendered by `scripts/preview.mjs`. The README shows a 9.6-second loop of the same scene instead, `docs/preview.gif` from the same script with `--gif`: the jump, the dizzy landing and the climb back up the ladder. It loops on a whole number of the water's, trees' and fire's beats, so it has no jump at the seam. Link previews stay a still picture, because most chat apps show no animation there. Both are rendered again when the look changes.
- There is no sitemap, robots.txt or structured data. The site has two pages, and crawlers may read both.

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

- [x] Every item of the first-version checklist has at least one passing automated test.
- [x] All tests pass against a container built from scratch.
- [x] One scripted browser session passes with a host and two joiners, one of them phone-sized with touch: join, walk, chat, build, save, reload, load, same island.
- [x] One scripted session passes with the keyboard only: walk, build, remove, undo and chat.
- [x] Confidentiality tests pass: after a session the server log holds no chat, names or IP addresses, the save file holds no chat, the page made no request to another website, and a whisper reached only its receiver.
- [x] A modifiability test passes: a new item and a new request are added through their lists alone, with no other code changed, and both work in the game. A save made before the addition still loads.
- [x] A unit test checks every colour pair in the palette table against its listed contrast.
- [x] Every screen state in the states table can be reached and shows its message.
- [x] A test confirms that input still works while an animation runs, and that reduced motion switches the listed motions off.
- [x] The server rejects oversized, too-fast, unknown and forged messages, and a full island.
- [x] No errors appear in the browser console during the session.
- [x] A timing test pans a huge island in the golden hour, in Chromium drawing with the graphics card, alone after the other browser tests: no frame over 16 ms, no picture drawn at once, and at most five whole pictures, which the waves' steps draw.
- [x] `docker compose up` starts the game with one command.
- [x] The README covers running it, the settings and the Pangolin setup.

Not covered by automated tests: the real Pangolin route, real phones and real link previews in chat apps. These are the first things to try by hand after version 1.0.

After 1.0, each feature is first checked against confidentiality and then engagement, and it ships only with all tests passing, also against a container built from scratch.

## Risks and open questions

The biggest risk is losing unsaved building, because a running island lives in memory only.

- A server restart ends running islands. A planned one loses nothing while the host is there, because the server sends a fresh autosave before it stops. A crash still loses up to a minute.
- If the host has left and the island then empties, everything built since the host's last autosave is lost.
- Anyone who can reach the address can create an island. The server caps running islands, and a Pangolin passcode can restrict access further.
- A host can load an edited save file. This is accepted for a cozy game among friends.
- There is no chat filter yet. Players can mute each other, but a filter is needed before strangers can join.
- Rooms are the private place to chat, and whispers cover one-to-one talk. As with all chat, whoever runs the server could read it in passing.
- A door shows only partly behind the wall in front of it, and only its visible part answers a tap.
- Art is drawn in code for the first version. Picture assets can replace it later.
- A web search on 3 December 2026 found no game or trademark named Sofa Lobby. This was not a search of the official trademark registers.
