# makefun-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/bidonyou/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/bidonyou/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a sealed DefiLlama snapshot of 758 protocols, ranks the 200 pre-token protocols with the strongest implied value — every one of the 40 watchlist protocols plus the 160 strongest early rows below the floor — and shows a reader how to farm each one. Implied value comes from the snapshot's own figures: a category-relative peer multiple (median market-cap-to-TVL of the token-bearing protocols in the same category), sublinear TVL elasticity, dampened seven-day growth, a saturating maturity factor for how long a protocol has run with no token, and chain breadth. Protocols whose token already trades are set aside with their market caps, never ranked as pre-token. The dashboard is static, sortable and filterable, with a detail view for every protocol.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot>
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=qkznvbsy&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
