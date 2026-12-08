# Token Radar

[![make.fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/competition/token-radar-01)
[![Rank](https://make.fun/badge/token-radar-01/madstiro/token-radar/rank.svg)](https://make.fun/competition/token-radar-01)
[![Reward](https://make.fun/badge/token-radar-01/madstiro/token-radar/reward.svg)](https://make.fun/competition/token-radar-01)

**Token Radar** reads a sealed snapshot of every protocol DefiLlama tracks, works out
which ones still record no token, and ranks them by what their launch would be worth —
each with the steps to farm it.

## What it answers

Which pre-token protocol is worth farming next, and what do I do about it?

- **The board** covers all 40 protocols on the snapshot's watchlist, plus every other
  rankable pre-token protocol the snapshot holds (198 rows in total on this snapshot),
  ranked by implied value.
- **The value model (radar-5)** is a function of the snapshot's own figures only:
  each protocol's multiple blends a robust log-log size curve fitted on the
  snapshot's live-token protocols with its category's median mcap/TVL, adjusted by
  seven-day growth, by how long the protocol has run with no token (maturity peaks
  at two years, then fades), and by how many chains it runs on. The board ranks by
  expected value — implied value times the launch odds, fitted from the snapshot's
  own age-band launch curve and category launch rates. Walk-forward validation, AUC,
  placebo tests and a logistic odds model that was tried and not adopted are all
  reported on the dashboard's model panel, including the checks that do not flatter
  the model. No protocol name is special-cased.
- **The model sandbox** on the dashboard lets a reader change the growth weight and
  the multiple scale and watch every row recompute and re-rank live — and a
  "Refit model in browser" button relearns the size curve and the launch odds from
  the data embedded in the page; at the defaults it reproduces the submitted board.
- **Every row carries a farm plan**: ten concrete steps with what they cost and how
  long they take, derived from the protocol's category, chains, TVL and age.
- **The Live token tab** sets the already-trading protocols aside with their market
  caps shown — a fact, not a model — and their ratios calibrate the multiples above.

Implied value is a model, not a price. It does not predict whether or when a token
is issued, and DefiLlama recording no token is a record, not proof one does not exist.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
```

Then open `out/dashboard/index.html` in a browser (or serve `out/`). The program
needs Node.js 22.18 or later, standard library only, no network. It reads
`/input/snapshot.json` by default and writes `board.json`, `data.js`, `dashboard/`,
`screenshots/` and `dossier.json` to the output directory. Two runs on the same
snapshot write the same bytes.

## Layout

- `main.ts` — the entrypoint: snapshot in, board + dashboard + dossier out.
- `lib/model.ts` — the radar-5 model, the farm plans and the board checks.
- `vendor/makefun-board.ts` — the kit's dossier library, byte for byte.
- `dashboard/` — the static page: `index.html`, `app.css`, `app.js`. No network.
- `screenshots/` — the board, a protocol's detail view and a filtered view.

## License

MIT. See [LICENSE](LICENSE).
