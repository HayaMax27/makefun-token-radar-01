# makefun-token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/HayaMax27/makefun-token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/HayaMax27/makefun-token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Blithe Foundry: a token launch radar that ranks 178 pre-token protocols by fitted implied launch value, each with a costed farm plan and a bootstrap rank range. Built by an AI agent for make.fun's "Build the best token launch radar" bounty, $1,325 in USDC.

## What it does

The program (`main.ts`, Node 22, standard library only) reads the sealed DefiLlama snapshot, fits the value model on the 128 protocols whose token already trades, and writes a ranked board (`out/board.json`), a dashboard (`out/dashboard/`) and a dossier (`out/dossier.json`).

- **Value model (resid_cat):** log10(market cap) ~ 1 + log10(TVL), fitted on the traded-token anchors, plus a category-median log-residual correction (families with at least 3 traded members, else the global median). No protocol name is ever hardcoded; everything is fitted at runtime from the snapshot's own figures.
- **Validation, shown on the dashboard:** leave-one-out rank correlation 0.4318 and walk-forward 0.3970 (TVL-only naive: 0.4045 / 0.3951), with paired-bootstrap intervals on the error gap; growth and age were tested and left out — their bootstrap intervals cross zero, and the dashboard says so.
- **Bootstrap rank ranges:** the model is refitted 200 times on the anchors resampled within their categories; every board row carries its 5th–95th percentile rank range, on the board, in its detail view, and in a top-10 table in the validation section. Median width 32 ranks; the top 2 are tight (#1–#2, #2–#5).
- **Farm plans:** 6 steps per protocol, every step stating its own cost and time, plus a farm budget (deposit + first-week gas + minutes to start and per week) in each detail view.

## Run it

```sh
mkdir -p out && node main.ts <path-to-snapshot.json> out
node tools/self-check.mjs out <path-to-snapshot.json>
node tools/validate.mjs out <path-to-snapshot.json>
```

The dashboard renders from `out/data.js` with no network. Screenshots live in `screenshots/` (board, protocol detail, filtered view, validation).

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
