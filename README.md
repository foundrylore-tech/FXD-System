# FXD System

Offline-capable static FX workspace. Open index.html directly or serve the repository root on GitHub Pages. No build, API keys or account required. Install the PWA over HTTPS. Data stays in the browser. Use **Backup All** before switching devices, then **Restore All**. The browser does not fetch live quotes, subscribe to TradingView or place orders.

## Bias Matrix

**FXD scores** is the default. Try the September 2024 and January 2025 samples without changing your saved inputs. Enter the Manila H1 close and feed for one snapshot. Confirm all pairs come from the same time and broker. Choose one input method.

| Input | Rows | Format per row |
| --- | ---: | --- |
| FINAL | 7 | Select a score from −6 to +6 or invalid (i). No dominant timeframe is inferred. |
| Scorecard | 7 | `AUD +1/-1 +1 +3` in D1, H4, H1 order. Labeled rows such as `AUD D1: +1/-1 \| H4: +1 \| H1: +3` also work. |
| Pair votes | 21 | `AUDCAD 0 +1 +1` in D1, H4, H1 order. Use the base currency vote. |
| Box levels | 21 | Symbol, one H1 closing price, then high and low for each of M2, M3, W2, W3, D2, D3. Alternatively give three combined high/low pairs for monthly, weekly and daily. |

Use one symbol per line, no column headers, decimal points for prices and comma or whitespace separators. **Insert blank rows** provides the expected symbol list. Box levels use actual broker candles two and three periods back. Within each timeframe use the higher high and lower low. Above is +1 for base, −1 for quote. Below reverses. Inside and exact edges are zero. Raw scores retain both counts. Opposing extremes of at least four invalidate a currency. See js/fxd.js for tie handling.

**Save snapshot** recalculates all 21 pairs. The minimum gap defaults to 5 and at least one currency needs magnitude 4 or more. The display TF comes from the larger absolute score, ties favor D1 then H4 then H1. Changes compare the last two saved snapshots using the current gap threshold. Data older than one hour needs review. A bias is a direction to investigate, not an entry instruction.

**Legacy matrix** retains the independent net-scored D1/H4/H1 workflow with optional CHF, percent-change paste and local records. Switching modes changes the source for Risk Guard. Legacy matrix JSON and FXD snapshots are separate. Full backup includes both when present.

## Risk Guard and Journal

Tap a saved pair to load its direction into Risk Guard. This resets pair-specific SL, TP and ADR inputs. The checklist uses the selected source. FXD records the FINAL gap and snapshot metadata in the journal. A missing or opposite FXD direction fails its gate. A matching stale snapshot triggers a warning. Risk Guard checks nominal reward relative to risk at TP distances of 50, 100, 200 and 300 pips (2, 3, 4 and 5 respectively). At 400+ it flags manual review. Net R:R after friction is displayed separately. Combined planned exposure warns above the 2% example budget and counts pending and open tickets once each, excluding those marked risk-free. Exposure and journal records are manual. The app does not enforce broker limits.

## Other components

- `pinescript/wagfx_htf_mobile.pine` is the separate WagScore Test v2 indicator (Pine v6). There is no web data bridge.
- `excel/` contains the separate workbook and Python generator.
- `js/matrix.js` runs Legacy. `js/fxd.js` and `js/fxd-ui.js` implement the new engine and interface. Bump the service worker cache name when deploying shell changes.

## Verification

Run `node --test tests/fxd.test.js` with Node 22+. The two historical cards test scoring and pair eligibility. Pair votes were reconstructed from counts. Price inputs in tests are synthetic boundary cases. These checks do not establish profitability or validate a live market feed.
