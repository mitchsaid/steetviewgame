# Street Chase

**One of you runs. One of you hunts. Real streets, secret moves.**

Street Chase is a two-player, turn-based hide-and-chase game played inside Google Street View. Each player joins a room from their own device. Each turn you both secretly choose a move, then the moves are revealed together, like the old *Ace of Aces* gamebooks. Street View is the game board: every panorama is a square you can stand on, and the arrows on the road are the moves you can make.

## How to play

- **Runner:** only you know where the escape point is (the green **E** on your map). Reach it to win.
- **Chaser:** you don't know where the Runner is going. Find them and tag them. If the Runner hasn't escaped after 30 turns, you win.

Each turn you pick one action and lock it in:

| Action | What it does |
| --- | --- |
| **Walk** | Step to the next panorama along one of the streets from where you stand. You end up facing that way. |
| **Wait** | Stay put, facing wherever your camera points when you lock in. |
| **Tag** (Chaser only) | Stay put and grab. It lands if the Runner *ends the turn* within 18 m of you on the same street. |

**Sight.** You see your opponent when they're within 50 m and on a fairly straight street between you, whichever way you're looking: turn the camera to find them. Go round a corner and you vanish. When you're seen, your opponent sees you as a figure in their Street View, drawn from the front, side or back depending on which way you're facing.

**Other senses.**
- *Footsteps:* within 80 m but out of sight, you hear which side they're on.
- *Last known position:* a faded **?** on your map marks where you last saw them.
- *Tip-offs:* every 5 turns, a witness gives the Chaser a rough fix on the Runner (a red circle on the map), and the Runner is told it happened.

**Catches.** Besides a tag, the Chaser also wins if both players end up on the same spot or run through each other on the same street. Outguessing beats reflexes: if the Runner waits or steps towards you, the tag lands. If they step away, it misses.

At the end you both get a replay of the whole chase on a map.

**Experiments.** Four switches on the home screen change the rules for a new game. All four are on by default, and both players get the same settings:

- *Directional clues:* footsteps tell you roughly how far away they are and in which compass direction. The edge of the screen glows towards the sound, and each move gets a *closer* or *further* tag (green when it's good for your role).
- *5-second turns:* lock in within 5 seconds of the turn starting. If you don't, you lock in whatever you'd picked, or you wait where you are.
- *Story lines:* a line of gamebook-style commentary after every turn, chosen by what just happened ("Safe for now...", "A dog starts barking behind you."). They live in [`src/ui/narration.js`](src/ui/narration.js).
- *Exit compass + more tip-offs:* the Runner gets a compass needle to the exit, and the Chaser gets a tip-off every 3 turns instead of every 5.

**Playtest aid.** The **👁 Always show opponent** button at the top of the game screen draws your opponent (faded) wherever they are, even out of sight. It only changes your own screen.

All the numbers above are in [`src/engine/rules.js`](src/engine/rules.js), so balancing after a playtest is a one-file change.

## Duel mode

Pick **⚔️ Duel** on the home screen (it works in solo too). Both players hunt each other with the same moves as the chase. The moment you can see each other, it's a **standoff**: you both secretly pick **Shoot**, **Dodge**, **Charge** or **Flee**, and a dramatic close-up shows what happened.

- Shoot beats Charge, Charge beats Dodge, Dodge beats Shoot.
- Shots can miss from far away: they always hit within 15 m, and the chance drops to 35% at 60 m. The Shoot button shows your odds.
- Charge only tackles from the same spot or the next one. From further away it spends the round running at them, one spot closer.
- Flee steps you away down a street. If they don't hit you that round, you're out of the standoff and back to hunting, with one turn's head start before they can corner you again.
- Shoot against Shoot or Charge against Charge hurts both of you. Dodge against Dodge means you both dive for cover and go back to hunting.
- You can only Shoot if you're facing your opponent. If they appear behind you, you must Dodge or Charge that round; after the first exchange you've both turned to face each other.
- Catch your opponent from behind and your first strike hits twice as hard.

**🔪 Knife duel** is a variation: pick it on the home screen instead of the gun duel. The hunt is the same, but when you spot each other you **stalk**. Each round you both secretly pick:

- **Creep in:** step one spot closer.
- **Hold:** stay put. If they walk into reach while you wait, you get the edge: when you'd both draw blood next round, only your blade lands.
- **Slip off:** step one spot away. If they didn't creep after you, you're out of the standoff and back to hunting.

Once you're on the same spot or the next one, it's blades: **Slash** beats Lunge, **Lunge** beats Parry, **Parry** beats Slash. Slash against Slash or Lunge against Lunge cuts you both. Or **Break away**: against a Parry you get away clean (back to hunting); against a Slash or Lunge you take a cut but still get a step away, back to stalking. If you both break away, you split up. Three cuts and you're out. Until the knife art is made, the knife poses borrow the closest gun-sheet poses.
- Three hits and you're out. After 40 turns, whoever has more health left wins.
- Every 4 turns, a radar sweep gives both of you a rough fix on the other.

The rules are in [`src/engine/duel.js`](src/engine/duel.js), and the numbers are under `duel` in `rules.js`. The AI duellist reads your habits and counters your favourite pick about half the time.

## Solo play against the AI

On the home screen, pick an arena and a role, then choose **Solo vs AI** or **Solo vs sneaky AI**. Solo games run entirely in your browser, so they work without Firebase (Street View still needs your Maps key, or you'll play on the practice grid).

The AI only knows what its role is allowed to know: what it sees, hears and gets tipped off about. The exception is the *sneaky* AI Chaser, which has a hunch where the escape point is and lies in wait near it. The AI code is in [`src/engine/bot.js`](src/engine/bot.js).

## Quick start (no setup, practice mode)

You need Node.js 20.19 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:5180. With nothing configured, the game runs in **practice mode**: a made-up street grid instead of Street View, and rooms that live in your browser, so open the invite link in a second tab of the same browser to play the other side. That's enough to try the rules, but for the real thing set up the two services below.

## Setup

Your keys go in a file called `.env.local`, which is gitignored and never committed:

```bash
cp .env.example .env.local
```

Then fill it in as you go through the steps below, and restart `npm run dev`.

### 1. Google Maps API key (Street View)

1. Go to [console.cloud.google.com](https://console.cloud.google.com), sign in and create a project.
2. Under **Billing**, link a billing account. Google requires a card, but there's a free monthly allowance (see *Costs* below).
3. Under **APIs & Services → Library**, enable the **Maps JavaScript API**.
4. Under **APIs & Services → Credentials**, choose **Create credentials → API key**.
5. Restrict the key:
   - **Application restrictions → Websites**: add `http://localhost:5180/*` now, and your deployed address later (for example `https://your-project.web.app/*`).
   - **API restrictions**: *Maps JavaScript API* only.
6. Cap the spend:
   - **APIs & Services → Maps JavaScript API → Quotas**: lower the per-day request limit (500 a day is plenty for playtesting).
   - **Billing → Budgets & alerts**: add a budget of $1 with email alerts.
7. Put the key in `.env.local` as `VITE_GOOGLE_MAPS_API_KEY=...`.

The key ends up inside the web page, which is normal for Maps browser keys. The website restriction in step 5 is what stops anyone else from using it.

### 2. Firebase Realtime Database (online rooms)

Firebase syncs the two players. Its free **Spark** plan is plenty and never bills.

1. Go to [console.firebase.google.com](https://console.firebase.google.com) and **create a new project** (keep it separate from the Maps project, so it stays on the free Spark plan). You can turn Google Analytics off.
2. Go to **Build → Realtime Database → Create database**, pick a location and start in **locked mode**.
3. Open the **Rules** tab, paste in the contents of [`database.rules.json`](database.rules.json) and click **Publish**. This allows reading and writing single game rooms only.
4. Go to **Project settings → General → Your apps**, click the web icon (`</>`) and register an app. You don't need Firebase Hosting yet.
5. Copy the values from the `firebaseConfig` it shows into `.env.local`:
   ```
   VITE_FIREBASE_API_KEY=...
   VITE_FIREBASE_AUTH_DOMAIN=...
   VITE_FIREBASE_DATABASE_URL=...   (looks like https://xxx-default-rtdb.firebaseio.com)
   VITE_FIREBASE_PROJECT_ID=...
   VITE_FIREBASE_APP_ID=...
   ```

The Firebase web config isn't a secret either: it identifies the project, and the database rules decide what's allowed.

### Testing on your phone while developing

Run `npm run dev -- --host` and open the "Network" address it prints on your phone (same Wi‑Fi). Add that address (for example `http://192.168.1.20:5180/*`) to the Maps key's website restrictions first.

Two flags help when testing: add `?practice` to use the practice grid even with a Maps key, or `?local` to use in-browser rooms even with Firebase set up.

## Deploy for free (Firebase Hosting)

Hosting the game on the same Firebase project is free on the Spark plan.

```bash
npx firebase-tools login
npx firebase-tools use --add          # pick your Firebase project
npm run deploy                        # builds, then deploys the site and the database rules
```

Your game is then live at `https://<project-id>.web.app`. **Add that address to your Maps key's website restrictions**, or Street View won't load there.

Any static host works too (Netlify, Cloudflare Pages, Vercel): build with `npm run build` and upload the `dist` folder. Set the same `VITE_*` variables in the host's build settings.

## Costs

- **Street View:** Google bills the Maps JavaScript API per use, with a free monthly allowance for each product (at the time of writing, 5,000 Dynamic Street View and 10,000 Dynamic Maps events a month; see [Google's usage page](https://developers.google.com/maps/documentation/javascript/usage-and-billing)). A game opens one Street View and one mini-map per player, plus a replay map at the end. After your first test game, check **APIs & Services → Metrics** to see what a game actually used. The daily quota cap from setup step 6 means you can't be surprised.
- **Firebase:** free on the Spark plan. A room is a few kilobytes.

Google's terms don't allow storing or caching Street View imagery, so the game streams it live and only keeps the links between panoramas in memory while you play.

## Project layout

```
src/
  engine/        Pure game logic, no browser or Google code. Fully unit tested.
    engine.js    State, turn resolution, sight, footsteps, tags, wins
    rules.js     Every tuning number
    geo.js       Distance, bearing and angle helpers
  net/
    transport.js Firebase Realtime Database, or localStorage for practice
    room.js      Create/join rooms, start, submit moves, resolve turns, rematch
  maps/
    google.js    Street View viewer, panorama links, mini-map, replay, pin picker
    practice.js  The same interface on a made-up grid (no key needed)
    gridWorld.js The grid's street graph (also used by the tests)
  ui/
    game.js      In-game screen: actions, HUD, reveal cards, end screen + replay
    sprite.js    Places and draws the opponent inside your panorama
  arenas.js      The curated arenas
  main.js        Home, invite link, lobby, routing
test/            Engine and sprite tests (npm test)
```

**How a turn works without a game server.** Each player writes their locked-in action to the room. When both actions are in, whichever player's browser notices first looks up the destination panoramas, resolves the turn with the engine, and writes the result inside a database transaction that checks the turn number. That way a turn is applied exactly once even though both browsers try.

## Known limits of v1

- **Secrecy is on trust.** Both browsers can technically read the whole room, including the other player's position and locked-in move, using developer tools. Fine for friends; a server-side resolver (Cloud Functions) would fix it later.
- **Arena quality varies.** The curated arenas have dense coverage, but a pin dropped somewhere with sparse coverage may fail to find start points, or put players on disconnected stretches. The lobby tells you if it can't start.
- **Line of sight is approximate.** It's worked out from street directions, not buildings, so a sighting can occasionally feel generous or stingy on curved streets.
- **Rooms aren't cleaned up.** Old rooms stay in the database. They're tiny, but you can delete the `rooms` node from the Firebase console now and then.

## Ideas for v2

- Combat mode in the style of *Ace of Aces* (three hits, attacks from behind can't be answered)
- Sprint and stamina, decoys, dice events
- Server-side turn resolution for real secrecy
- Spectator links and shareable replays
- More than two players (one Runner, several Chasers)
