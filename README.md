# FunRummy

FunRummy is a responsive multiplayer web game with guest sessions and a persistent Fun Coin wallet. Fun Coins are used only in the game and have no cash value.

## Run locally

Use Node.js 24 LTS.

```sh
npm start
```

Open http://localhost:3000 and click **Open second player** in the footer to open a separate guest in the same browser. Choose the same stake in both tabs within 30 seconds. The second player keeps their seat and wallet on refresh in that tab. Run `npm test` to exercise the game engine and a live local HTTP server. The integration test waits for the real 30-second matchmaking window.

## Deploy the web game

```sh
docker build -t funrummy .
docker run --rm -p 3000:3000 -v funrummy-data:/data funrummy
```

Deploy one instance behind an HTTPS reverse proxy and set `SECURE_COOKIES=1`. Mount a persistent writable volume at `/data`. The current SQLite snapshot stores guest wallets and table state in one database. Table state updates on client requests. This deployment is intended for a small pilot. Guest access is tied to a browser cookie, so clearing browser data or switching browsers loses access to the guest wallet.

## Gameplay

The game uses a single-hand, winner-takes-pot version of 13-card Indian Rummy. Declarations require two sequences and at least one pure sequence. Aces can be high or low. Two decks each include two printed jokers. The wild rank is selected independently from the deal. A player has 45 seconds plus a 30-second grace period on each turn until their first miss. After a miss, their later turns allow 30 seconds. A third missed turn forfeits the seat and stake. A player who leaves an active hand also forfeits. A lone waiting player gets their stake back when the queue expires.

The wheel gives three spins per guest per UTC week, resetting Monday at midnight. The two no-win wedges each have 12.5% odds. The two 1,000-coin wedges each have 34% odds. The 5,000- and 10,000-coin wedges have 5% and 2% odds. The server chooses outcomes before the wheel animation.

Game tables carry a game type, and the engine registers the initial deal by game in `rummy.js`. Additional games will also need their own turn handling, table views, and matchmaking entry points.

## Store release

The web shop displays the three requested INR base-price packs. Checkout, regional pricing, and store builds are pending. A commercial release needs signed iOS and Android apps, configured consumable products in both stores, localized prices from the storefronts, server-side purchase validation and idempotent wallet credits, and player accounts with wallet recovery. The current guest wallet and one-instance storage are for playtesting.
