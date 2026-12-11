# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/jiangzhang674-a11y/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/jiangzhang674-a11y/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token launch radar: all 758 protocols in the sealed DefiLlama snapshot accounted for, 198 launch rows ranked by expected value — Huber size-curve fitted value multiplied by peer-fitted token odds (leave-one-out AUC 0.708, Brier 0.212) — with a costed farm plan for every row. The valuation multiple is a Huber IRLS + ridge fit on the 128 protocols that record a positive market cap (target log(mcap/TVL)); every term is kept only if it survives two held-out tests (walk-forward blind median miss ×3.31 vs ×5.25 starter, plus 5-fold). Detail view carries the size-curve scatter, same-category peers, Compare-3 and a What-If recompute. Four named lanes: Watchlist, Farmable, Traded, Set aside.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
