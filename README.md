# The Trophy Room

Champions and all-time records for three fantasy football leagues: one on Sleeper, two on ESPN. Each league is a tab.

## How it works

- `leagues.config.json` lists the leagues.
- `node scripts/build-data.mjs` pulls each league and writes:
  - `data/archive/<league>/<year>.json`: the permanent archive. It holds the full raw API responses for that season plus the normalized teams and weekly scores. A finished season is fetched once and never again, so it survives even if Sleeper or ESPN drop the history.
  - `data/leagues.json`: champions and records, computed from the archive only. The page reads this file.
- `.github/workflows/refresh.yml` runs the build every day, commits any new data, and deploys the site to GitHub Pages.

Records count regular-season games only.

The Sacko (last place) is decided differently by platform: on Sleeper it is the team that loses the losers bracket (the bracket is a toilet bowl, so the loser of each game moves on and the loser of its final is the Sacko); on ESPN it is the team with the worst regular-season record, with fewest points scored as the tiebreaker.

The site shows manager names, not team names. Each league's `managers` list in `leagues.config.json` maps a manager's ESPN or Sleeper id to the name to display; edit a name there and rebuild. `firstSeason` leaves earlier years in the archive but out of the site.

## The 3D trophy

A league with a `trophy` entry in `leagues.config.json` (`{"name": "The Lindsay"}`) shows a draggable 3D trophy in place of the champion card and timeline. Champions are engraved on plates around its five-sided base: each side is a column of five years with the newest at the top, and the next five years continue on the next side, each with which title it was for that manager. Clicking a plate opens that season: record, points, playoff run and best players (on ESPN the best players are the end-of-season roster's full-season totals; on Sleeper they are points scored while starting). The model, the portrait on the medallion and the plates are all drawn in code in `assets/trophy.js` using three.js (vendored in `assets/vendor/`, MIT licence). If WebGL isn't available the tab falls back to the champion card and timeline.

## Private ESPN leagues

Both ESPN leagues are private, so ESPN only serves them to a logged-in member. The build reads two cookies from your ESPN session, `espn_s2` and `SWID`:

- Locally: put them in `.espn-cookies.json` (gitignored) as `{"espn_s2": "...", "swid": "{...}"}`.
- On GitHub: add them as repository secrets named `ESPN_S2` and `ESPN_SWID`.

To find them, log in at fantasy.espn.com, open the browser's developer tools, and look under Application > Cookies > espn.com.

Without the cookies the ESPN tabs keep showing whatever is already in the archive.

A season can also be dropped in by hand: save the API's JSON for it as `.espn-import/<leagueId>/<year>.json` (gitignored) and the build uses that file whenever ESPN refuses the live request. The 2014–2025 seasons were loaded this way from a signed-in browser.

## Preview locally

```bash
node scripts/serve.mjs
```

Then open http://localhost:4190.

## Trophies

Each league's `trophy` in `leagues.config.json` sets the trophy's `name` and its `portrait` (`lindsay` or `panda`, both painted in `assets/trophy.js`). The trophies and poops on the Championships and Sackos boards open the same season popup as the plates.

## Manager names

`managers` in `leagues.config.json` maps an account id to the name shown. When a team changes hands, give an object instead: `{ "name": "Billy", "from": { "2025": "Andrew" } }` shows Billy until 2024 and Andrew from 2025 on.

## Co-champions

`"coChampions": { "2022": ["Josh"] }` on a league gives that manager a share of that year's title alongside ESPN's champion. A co-champion is marked with an asterisk on the plate, the Championships board and the popup.

## Trade King

`"tradeKing": { "from": 2016 }` on an ESPN league adds a board under the Sackos for whoever completed the most trades each season (ESPN's per-team trade count), shared when tied.

## League-specific pages

`boston/` shows only Big Tone's (no switcher) and `san-diego/` shows only the two Beat Boys leagues. Each is a copy of `index.html` with `data-only="<league keys>"` on `<html>` and `../` asset paths, so a change to `index.html` needs repeating in both. All league data is still in the one public `data/leagues.json`; the pages only choose what to show.

## Advanced analytics

`analytics/` (plus `boston/analytics/` and `san-diego/analytics/`) is a denser page with one section per topic: Managers (career board, head-to-head, luck, lineups), Seasons, Draft (Auction for Big Tone's), Trades, Waivers, Playoffs and Records. Draft, Trades and Waivers share the same tabs (Leaders, Records, All), and every manager and season has a tab for each. Links from the older layout still open (`MOVED` in `assets/analytics.js`). The build writes `data/analytics.json` and `assets/analytics.js` works out most numbers in the browser. `analyticsAveragesFrom` in the config limits a league's average score and average against to an era.

`scripts/extras.mjs` archives drafts, trades, waiver adds and weekly lineups to `data/archive/<league>/extra/<year>.json` and turns them into the player, draft, trade and dynasty numbers.

- **Trade value**: what a player was worth from the trade to the end of the season, started or not: points above the weekly average of the best player outside the league's starting lineups, never below zero. Big Tone's turns that into dollars at the year's auction price for a point at the position (2018–2019 use the average of the auction years). Redraft stays in points. Waiver pickups in both ESPN leagues are valued the same way, from the pickup until the manager drops him (to the end of the season if he is traded away). In Dynasty, waiver points are points above replacement in the weeks the team started the player, where replacement is that week's average for benched players at the position who scored; positions few teams bench use the weakest third of starters. Kickers and defenses count as zero, and are left out of waiver pickups and add counts. 
- **Trade emails**: ESPN leaves the players off many old trades. `data/archive/espn-806354/extra/confirmed.json` holds what Big Tone's trade emails say, matched to ESPN's own accept times, and overrides anything rebuilt from lineups.
- **Auctions**: graded by edge on the Managers, Seasons, Auction and Records pages. A player his buyer dropped by the end of week 3 (`CUT_WEEK` in `scripts/extras.mjs`) is worth $0, so the full price counts against the buyer. Edge re-prices each auction in hindsight: every player is worth $1 plus a share of the money spent at his position, by season points above the best player outside the league's starting lineups. Edge is that worth minus the price paid. Redraft's snake drafts work the same way in points: worth is season points above that same player, a pick costs what its position usually turned out to be worth at that spot (a log curve over every draft, scaled so costs match worth each year), and early drops are worth zero. Big Tone's 2018–2019 snake drafts still use points above what the pick usually returns.
- **Playoffs**: `scripts/playoffs.mjs` reads every winners-bracket game (and Dynasty's Sacko bracket) from the saved seasons. Consolation games are left out, games still being played don't count, and Big Tone's shared 2022 final counts as a tie with its score left out of the records. Dynasty matchups show Sleeper's official score; averages and weekly records leave out kickers and defenses.
- **All trades and All adds**: every trade and waiver add, filtered by season, manager and player. Waiver adds come from `data/moves.json`, loaded only when that page is opened.
- **Waiver ledger** (Records → Waivers): what every pickup was worth: dollars for Big Tone's, points for Redraft, points above replacement while started for Dynasty. A player re-added later isn't counted twice for the same week. Dynasty adds the market value gained since the pickup.
- **Drafting skill** (Draft → Leaders): in Redraft, what a player turned out to be worth minus what the pick cost, in points (see Auctions). In Dynasty, rookie drafts only: market value now against the slot's value on draft day, marked down by as much as the whole class has been.
- **Dynasty trade value**: ranked by market value today instead. `scripts/market.mjs` saves values from [FantasyCalc](https://fantasycalc.com), which come from real trades, to `data/archive/dynasty/extra/market.json` about twice a week. It asks for the league's own settings (10 teams, full PPR, superflex). FantasyCalc has no tight end setting, so tight ends are raised 12%, which is what KeepTradeCut adds for an extra half point a catch (`TE_PER_POINT`). Each trade shows value on the day, value now, and points since. A used pick becomes the player drafted, and anything later traded or dropped keeps its value from the day it left. FantasyCalc's history starts in January 2026; late 2025 is an estimate that starts from the first January price and partly follows how DynastyProcess's values moved. FantasyCalc drops picks once they are used, so a 2026 pick is priced as the rookie it should have landed (pick 3 is the third most valuable rookie that day), and before that like a 2027 pick a year later. `scripts/backfill-market.mjs` is the one-time loader that built this history.
- **Rebuilt trades**: ESPN often doesn't list who moved in older trades. Those are rebuilt from lineup changes around the trade, and when that is unclear the trade is listed with no players and no value. ESPN has no trade detail before 2018.
- **Confirmed trades**: trades ESPN listed no players for, taken from the league's trade emails instead, are recorded in `data/archive/espn-806354/extra/confirmed.json` and already applied to the saved season.
- **ESPN's activity feed** needs a sign-in. Without one the daily refresh keeps the saved copy and rebuilds any newer trades.

## Sacko Time Machine

`time-machine/` (and `boston/time-machine/`) shows what each Big Tone's Sacko had to do, 2016 on. The Sackos come from `data/leagues.json`. Members sign in with the league password and can add photos, videos and links. Only the owner, who signs in with a second password ("Owner sign-in" at the bottom of the page), can name and describe a punishment or remove anything. The script enforces this, not only the page.

Uploads go to the owner's Google Drive through a small Google Apps Script (`drive-storage/`), which checks the password and passes files on. It only has access to files it made itself. Photos and videos sit in a "Sacko Time Machine" folder, one folder a year. Each file opens for anyone who has its long random link, and the page only hands those out after the password. Removed files go to Drive's trash for 30 days.

To set it up, signed in to the Google account that should hold the files:

1. Open https://script.google.com/create and name the project Sacko Time Machine.
2. Replace everything in `Code.gs` with [drive-storage/Code.gs](drive-storage/Code.gs), and change `CHANGE ME` to the league password and `CHANGE ME TOO` to a different one that only you know.
3. In Project Settings, tick "Show appsscript.json manifest file in editor". Back in the editor, replace that file with [drive-storage/appsscript.json](drive-storage/appsscript.json). Save both files.
4. Choose Deploy, New deployment, type Web app, then Deploy, and allow access when asked.
5. Put the web app address in `STORE` at the top of `assets/timemachine.js`.

After changing the script, use Deploy, Manage deployments, Edit, New version, so the address stays the same. Never commit the passwords.

To test without Google, run `node drive-storage/mock.mjs` beside the local site and use the password `test`, or `boss` for the owner.
