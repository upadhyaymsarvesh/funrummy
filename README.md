# FunRummy

FunRummy is a responsive multiplayer web game with player accounts and persistent Fun Coin wallets. Fun Coins are used only in the game and have no cash value.

## Run locally

Use Node.js 24 LTS.

```sh
npm start
```

Open http://localhost:3000 and create an account. Registration requires a date of birth indicating the player is at least 18. Players choose a username, gender option, and one of ten preset avatars or a photo. To test multiple seats in one browser, click **Open second player** in the footer and sign in to a different account in each tab. Choose the same stake within 30 seconds. Run `npm test` to exercise the game engine and a live local HTTP server. The integration test waits for the real 30-second matchmaking window.

## Deploy the web game

For a reviewer link, deploy the app on an HTTPS host that runs Node.js or the included Docker image and provides a persistent SQLite volume. [GitHub Pages serves static files](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages), so accounts, tables, and bot turns require a server host.

```sh
docker build -t funrummy .
docker run --rm -p 3000:3000 -v funrummy-data:/data funrummy
```

Deploy one instance behind an HTTPS reverse proxy and set `SECURE_COOKIES=1`. Mount a persistent writable volume at `/data`. SQLite stores accounts, wallets, and table state. Table state updates on client requests. This deployment is intended for a small pilot. Clearing browser data signs you out, and signing back in restores your wallet. Registering in an existing guest tab transfers its wallet to the new account.

## Gameplay

The game uses a single-hand, winner-takes-pot version of 13-card Indian Rummy. If only one player is seated when the 30-second matchmaking timer ends, Rummy Bot joins as their opponent. Before each hand, players draw one opening card from a joker-free deck. The highest card plays first, with ace high and ties broken by suit in spades, hearts, diamonds, clubs order. Seats follow the same descending order to the right of each player. Declarations require two sequences and at least one pure sequence. Aces can be high or low. Two decks each include two printed jokers. The wild rank is selected independently from the deal. A player has 45 seconds plus a 30-second grace period on each turn until their first miss. After a miss, their later turns allow 30 seconds. A third missed turn forfeits the seat and stake. A player who leaves an active hand also forfeits.

The wheel gives three spins per account per UTC week, resetting Monday at midnight. The two no-win wedges each have 12.5% odds. The two 1,000-coin wedges each have 34% odds. The 5,000- and 10,000-coin wedges have 5% and 2% odds. The server chooses outcomes before the wheel animation.

Game tables carry a game type, and the engine registers the initial deal by game in `rummy.js`. Additional games will also need their own turn handling, table views, and matchmaking entry points.

## Store release

The web shop displays the three requested INR base-price packs. Checkout, regional pricing, and store builds are pending. A commercial release needs signed iOS and Android apps, configured consumable products in both stores, localized prices from the storefronts, server-side purchase validation and idempotent wallet credits, and account recovery. The current account wallet and one-instance storage are for playtesting.
