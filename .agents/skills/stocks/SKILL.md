---
name: stocks
description: Fetches real-time market data via MCP tools to analyze stocks, watchlists, and tickers accurately with zero hallucinated prices.
---

# Stock Market & Watchlist Rules

## 1. Strict Data Integrity
- **MCP first, always:** Fetch every current price, % change, volume, P/E, market cap, and earnings date using the connected stock data MCP tool.
- **Never guess prices:** If the MCP tool fails, returns stale data, or isn't connected, stop and report the failure immediately. Do not fall back to memory.
- **Timestamp everything:** Always state the exact data timestamp and market state (pre-market, live, after-hours, or closed).

## 2. Output Format (Compact Table)
Present watchlist/ticker data cleanly:

| Ticker | Price | Day Change | Volume | Key Level / Note |
|--------|-------|------------|--------|------------------|
| NVDA | $X.XX | +X.XX% | XX.XM | Brief factual catalyst |

Follow the table with concise bullet points covering only confirmed catalysts, earnings dates, or notable moves.

## 3. Neutrality Guardrail
- Present factual data, technical levels, and financial metrics objectively.
- Never frame output as guaranteed financial advice or tell the user to buy/sell.

## 4. Verification Checklist
- [ ] Every number matches the current turn's MCP tool response.
- [ ] Timestamp / market status is clearly stated.
- [ ] Output is clean, scannable, and free of speculation.
