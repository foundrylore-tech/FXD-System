# FXD System

Offline-capable static FX workspace. Open index.html directly or serve the repository root on GitHub Pages. No build, API keys or account required. Install the PWA over HTTPS. Data stays in the browser. Use **Backup All** before switching devices, then **Restore All**. The browser does not fetch live quotes, subscribe to TradingView or place orders.

## FXD Bias

Enter the Manila H1 close and feed for one snapshot. Confirm all pairs come from the same time and broker. Choose one input method.

| Input | Rows | Format per row |
| --- | ---: | --- |
| FINAL | 7 | Select a score from −6 to +6 or invalid (i). No dominant timeframe is inferred. |
| Scorecard | 7 | `AUD +1/-1 +1 +3` in D1, H4, H1 order. Labeled rows such as `AUD D1: +1/-1 \| H4: +1 \| H1: +3` also work. |
| Pair votes | 21 | `AUDCAD 0 +1 +1` in D1, H4, H1 order. Use the base currency vote. |
| Box levels | 21 | Symbol, one H1 closing price, then high and low for each of M2, M3, W2, W3, D2, D3. Alternatively give three combined high/low pairs for monthly, weekly and daily. |

Use one symbol per line, no column headers, decimal points for prices and comma or whitespace separators. **Insert blank rows** provides the expected symbol list. Box levels use actual broker candles two and three periods back. Within each timeframe use the higher high and lower low. Above is +1 for base, −1 for quote. Below reverses. Inside and exact edges are zero. Raw scores retain both counts. Opposing extremes of at least four invalidate a currency. See js/fxd.js for tie handling.

**Save snapshot** recalculates all 21 pairs. The minimum gap defaults to 5 and at least one currency needs magnitude 4 or more. The display TF comes from the larger absolute score, ties favor D1 then H4 then H1. Changes compare the last two H1 closes using the current gap threshold. Saving the same close again replaces it and keeps the earlier one for comparison. Data older than one hour needs review. A bias is a direction to investigate, not an entry instruction.

FXD is the only scoring source. Old backups still retain the original matrix records as an archive. Restoring a backup with the former mode selected opens the saved FXD snapshot if present. There is no conversion from net scores. The historical examples now live in `tests/cards.json`.

## Phase 2 · Trade Planner (demo)

**On Android** open [FXD-Trade-Planner-v1.txt](pinescript/FXD-Trade-Planner-v1.txt), copy the entire file into a new empty Pine Editor tab, save and add it to a standard OANDA EURUSD 1H chart. It works independently of Live and Lines. Hide those overlays if the chart is crowded. Use Live separately for the all-pairs list. The panel uses one symbol at a time. Only entry (blue), stop (red) and target (green) get lines. For manual price comparisons use Lines with labels off and its table on.

**Data and timing.** The script reuses the 21-pair score formulas, with one selected broker and the previous completed H1 close. Daily, weekly and monthly highs/lows come from the immediately preceding native broker candles in the active hour. Scores still use ranges 2 and 3 periods back. The first hour after a session gap waits for consecutive hours. Missing pairs or incomplete ranges suppress plans. 4H and 1D are optional dashboard views. Use 1H for hourly testing. This is a last-bar display, not a historical strategy tester.

**Working execution assumptions.** The planner uses the nearest level strictly below the close for a BUY limit and strictly above it for a SELL limit. Any of the six levels can serve either role. Choose the first level beyond the close in the target direction at least 50 pips from the entry. Skip closer levels. With no qualifying level, wait. There is no invented fallback target. Divide target distance by 2, 3, 4 or 5 starting at 50, 100, 200 or 300 pips. Round risk down to a tenth of a pip. At 400+ pips require manual review. Check actual price, costs and structure separately. These mechanical choices approximate discretionary examples.

**Web handoff**

1. Choose Hourly export, then create a TradingView alert on the planner for “Any alert() function call”. Recreate the alert after changing its inputs. Changes mode seeds a baseline, then sends only when the displayed plan or watch summary changes. It can miss an hourly refresh if nothing changes. See [TradingView alerts](https://www.tradingview.com/pine-script-docs/concepts/alerts/).
2. In Trade Planner, open **Paste TradingView alert**. Paste the alert with its FXD2 line, then confirm the snapshot replacement. The app recalculates the bias from seven FINAL values. It rejects older imports. Only the selected symbol carries prices. For manual use, save scores in FXD Bias, tap a pair and enter the H1 close and all six prior prices from the same broker and hour. The price draft clears when the selected pair or snapshot changes or the page reloads.
3. **Review in Risk Guard** transfers a fresh plan. At one hour old, the snapshot becomes preview-only. Supply balance, risk, costs, ADR, distance traveled and any required USD conversion rate. Risk Guard in both manual and Planner modes rounds down to 0.01 lots, includes friction in sizing and caps size at 0.01 lot per full $1,000. Pending and open exposure reserve the full requested risk percentage even when the lot cap reduces size. New planned tickets require complete gates, no failures, no duplicate pending pair and at most 2% total planned exposure. Check warnings. Editing trade side, pair, distances or order type switches back to manual mode. Journal records use the capped estimated loss with costs as their dollar risk. Correct the fill and outcome manually.
4. **Pending review** compares local tickets to the latest saved bias and flags changes or stale data. In Pine, optionally set the pending side and price for one chart to flag a prior H1 range reaching that price, a changed level or a lost bias. Reset those inputs on symbol changes. A price touch does not establish a fill. Neither component places, cancels or modifies broker orders. No automatic web sync, Telegram integration, Planner ADV filter, discretionary re-entry, guaranteed returns or multi-year backtest is included.

**Calibration.** With the September 2024 EURUSD scores, the observed OANDA ranges and an illustrative H1 close of 1.11695, expect entry 1.11020, stop 1.10636 and target 1.11788. January 2025 uses an illustrative 1.02900 close and the opposite bias. These examples check arithmetic only. Run the Node suite and separately verify in TradingView that the panel matches FXD Live on Confirmed H1, the FXD2 import agrees with the panel and a bias change flags the saved pending ticket. The Node tests use mock controls and Pine source checks. They do not compile Pine.

## Risk Guard and Journal

Position size is the smaller of the risk-based size (including spread and slippage) and 0.01 lot per full $1,000 of balance. A $6,000 balance with 1% risk and a 40-pip EURUSD stop is capped at 0.06 lots. Below one micro lot the setup fails. The journal records estimated loss at the capped size. Exposure reserves the requested percentage, including pending tickets.

ADR is an intraday warning above 70% of the remaining range, including when no range remains. A pending order may take several days. Check overnight costs and the holding period. Missing ADR inputs still need completion for Planner tickets. TP distance, nominal R:R, currency exposure and the combined Planner budget retain their separate checks.

For a manual setup, use the FXD shortlist dropdown inside Risk Guard. This resets pair-specific SL, TP and ADR inputs. New setups use the 21 FXD pairs. Previously saved CHF exposures and journal records remain readable. FXD records the FINAL gap and snapshot metadata in the journal. A missing or opposite FXD direction fails its gate. A matching stale snapshot triggers a warning. Risk Guard checks nominal reward relative to risk at TP distances of 50, 100, 200 and 300 pips (2, 3, 4 and 5 respectively). At 400+ it flags manual review. Net R:R after friction is displayed separately. Combined planned exposure warns above the 2% example budget and counts pending and open tickets once each, excluding those marked risk-free. Exposure and journal records are manual. The app does not enforce broker limits.

## FXD Live v1.2 · ADV experiment

Copy [FXD-Live-v1.2.txt](pinescript/FXD-Live-v1.2.txt) into a new Pine editor tab. Use a standard 1H chart, the same feed, Confirmed H1 and Dashboard **Scores**. Enable **Show ADV 1+2 (experimental)**. On a phone select Tiny if space is tight. The lower seven rows are optional and default off. Keep the [source](pinescript/fxd_live.pine) and mobile copy identical.

BASIC uses completed periods 2 and 3 back. ADV uses periods 1 and 2, with the same selected price. D1 uses months, H4 uses weeks, H1 uses days. A single rollover moves that row's ADV box into the next BASIC position. Its score carries over only if the votes stay the same. The three rows roll on different schedules. The preview is descriptive. The main boxes, FINAL, shortlist, alerts and Trade Planner all stay on BASIC.

The 3 Jan 2020 OANDA audit compared five currencies across three timeframes. Its daily-close result matched 15/15 ADV cells for 1+2, 5/15 for 2+3, 9/15 for 1 alone and 3/15 for 2 alone. NZD and USD are outside that denominator. This is one close with linked observations. The [WagForex FAQ](https://wagforex.com/faq) distinguishes live chart scoring from hourly Telegram updates and makes no guarantee about D1 persistence.

**Additional checks** in tests/adv.test.js use rounded published daily ranges. Each checks individual pair contributions, without treating a pair as the total score for a currency.

- On 3 Jan 2020 AUDJPY near 75.098 sits below the prior week low of 75.41, inside the combined low of 74.85 and high of 76.54. ADV H4 for AUD shows zero, which rules out a negative AUDJPY vote for that frame under the separate-count model.
- The September 2024 EURUSD screenshot near 1.11695 gives ADV pair votes 0, +1, 0 using [July](https://volachecker.com/EURUSD/2024_07), [August](https://volachecker.com/EURUSD/2024_08) and [September](https://volachecker.com/EURUSD/2024_09). The January 2025 frame near 1.03011 gives −1, 0, 0 using [November](https://volachecker.com/EURUSD/2024_11), [December](https://volachecker.com/EURUSD/2024_12) and [January](https://volachecker.com/EURUSD/2025_01). The visible currency counts allow those votes. These checks cannot identify a unique formula.
- Keep live frames separate. For example a pure CAD −4 requires four distinct currencies with positive H1 counts. Across the January 2025 frames only AUD, EUR and the unseen NZD can contribute if GBP, JPY and USD are all zero. Treating the frames as one hour-close card would produce an impossible test.

## Calendar levels audit · Research only

[FXD-Lines-Audit-v2.txt](pinescript/FXD-Lines-Audit-v2.txt) is a standalone Pine check. Run on a standard 1D chart. The summary reuses 34 visible line readings for EURUSD on 2 Sep 2019 and five crosses on 3 Jan 2020. It queries the native D/W/M candles before each date. Compare the latest completed period (Prior) with the second completed period (Older). The Detail selector shows the reference, matching level, price and absolute error in pips for Prior. A dash means unpaired or padding. Missing history suppresses totals. The price list is used only for evaluation.

The test sorts screenshot readings from high to low and consumes the highest unused in-band candidate. Equal feed prices collapse into one slot. At most six distinct predictions per pair are available. The default tolerance is two pips, with 0.01 per pip for JPY quotes and 0.0001 for the other tested pairs. A match measures coverage of visible levels. A clipped chart can hide other predictions. The older window is a timing control, not a probability of chance agreement.

For the three January JPY charts, a separate calculation on Volachecker daily quotes used Jan 2, Dec 23–27 and December. The control used Dec 31, Dec 16–20 and November. Dates follow the published sessions. No broker offsets were fitted.

| Tolerance | Prior / 18 | Older / 18 |
|---|---:|---:|
| 1 pip | 15 | 1 |
| 2 pips | 16 | 1 |
| 5 pips | 17 | 2 |
| 10 pips | 17 | 3 |

At 2 pips the misses are AUDJPY 75.376 (3.4 pips from 75.41) and GBPJPY 148.873. The latter resembles the [2019 high](https://www.poundsterlinglive.com/history/gbp-jpy-2019). Yearly levels remain an exploratory hypothesis outside the test and trading rules. Rounded source prices and broker sessions can differ from TradingView. The table covers 18 readings, not an OANDA result for all 34.

| Pair | November 2019 | December 2019 | January 2020 |
|---|---|---|---|
| AUDJPY | [OHLC](https://volachecker.com/AUDJPY/2019_11) | [OHLC](https://volachecker.com/AUDJPY/2019_12) | [OHLC](https://volachecker.com/AUDJPY/2020_01) |
| EURJPY | [OHLC](https://volachecker.com/EURJPY/2019_11) | [OHLC](https://volachecker.com/EURJPY/2019_12) | [OHLC](https://volachecker.com/EURJPY/2020_01) |
| GBPJPY | [OHLC](https://volachecker.com/GBPJPY/2019_11) | [OHLC](https://volachecker.com/GBPJPY/2019_12) | [OHLC](https://volachecker.com/GBPJPY/2020_01) |

## FXD Lines v1 for TradingView

Open [FXD-Lines-v1.txt](pinescript/FXD-Lines-v1.txt) on Android. Copy the entire file into a **new, empty** Pine Editor tab, save and add it to the chart. Leave FXD Live installed separately. The [Pine source](pinescript/fxd_lines.pine) and mobile copy are identical. When editing, refresh the copy with `cp pinescript/fxd_lines.pine pinescript/FXD-Lines-v1.txt`.

Start on a standard EURUSD H1 chart with the same feed as FXD Live (default OANDA). Standard intraday and daily FX charts are supported. The overlay uses the last completed broker candle in each period. It leaves candles 2 and 3 in the scoring engine untouched. Treat these levels as a reconstruction for research. Some lines in the original examples remain unexplained.

| Levels | Previous completed period | Style |
| --- | --- | --- |
| PDH / PDL | Day | Dashed |
| PWH / PWL | Week | Solid |
| PMH / PML | Month | Thick solid |

**Current** draws six levels. Adjust visibility, colors, label content, width and the optional table in settings. The displayed width is visual only. Use the Data Window for the levels in force at a historical bar. The table time is the chart bar open in Manila. A missing daily session suppresses the levels. At a market closure the last chart bar can still be visible.

**Sep 2024** and **Jan 2025** show a historical table at 14:00 Manila on 20 September 2024 and 11:00 Manila on 20 January 2025 respectively. **Custom** accepts a timestamp inside a broker trading session. The picker follows chart time. The table reports Manila time. Use a standard 1D chart for older dates. Historical views suppress current price drawings and never substitute today's values when data is missing. The lookup requests up to 3,500 candles per timeframe, subject to available history.

On EURUSD presets only, **Diff p** shows the absolute pip distance from approximate screenshot readings. A dash means there is no comparison. Native broker D/W/M candles, session boundaries and rounding can differ from reconstructed H1 bars. No reference price participates in a level calculation.

| EURUSD reference | PDH | PDL | PWH | PWL |
| --- | ---: | ---: | ---: | ---: |
| Sep 2024 screenshot estimates | 1.11789 | 1.10687 | 1.11019 | 1.10021 |
| Published ranges | 1.1178 | 1.1067 | 1.1102 | 1.1002 |
| Jan 2025 screenshot estimates | 1.03300 | 1.02650 | 1.03544 | 1.01772 |
| Published ranges | 1.0330 | 1.0264 | 1.0354 | 1.0177 |

Daily references come from UOB FX Insights, EUR/USD tables for [20 September 2024](https://www.uobgroup.com/assets/web-resources/research/pdf/FXI_240920.pdf) and 20 January 2025 (FXI_250120, page 3). Weekly ranges come from Mizuho's [17 September 2024](https://www.mizuhobank.co.jp/forex/pdf/weekly/frx240917.pdf) and [20 January 2025](https://www.mizuhobank.co.jp/forex/pdf/weekly/frx250120.pdf) reports. These two known examples are calibration checks. Monthly levels have no benchmark in the presets.

For a TradingView smoke test, switch back to Current, check one day/week/month transition against the feed's previous candles and reload the chart. Confirm the six values stay unchanged within their respective periods. The indicator sends no orders and has no return simulation.

## Other components

- `pinescript/fxd_live.pine` is the current TradingView indicator, FXD Live v1.2 (Pine v6). Its **Data feed** setting (default OANDA) applies to all pairs. **Confirmed H1** shows the last closed H1 candle. The optional manual alert import belongs to Trade Planner.
- [WagScore Test v2](archive/WagScore-Test-v2.pine) is archived because it uses a different tie rule. Both the archived indicator and FXD Live use Pine Script v6. Use [FXD Live v1.2](pinescript/FXD-Live-v1.2.txt) for current scores.
- `excel/` contains the separate workbook and Python generator.
- `js/fxd.js` and `js/fxd-ui.js` implement the new engine and interface. Bump the service worker cache name when deploying shell changes.

## Verification

Run `node --test tests/*.test.js` with Node 22+. The Lines tests check source structure, prior-bar selection on synthetic session boundaries, reference arithmetic and mobile copy parity. They do not compile Pine or verify broker execution. The two historical cards test scoring and pair eligibility. Pair votes were reconstructed from counts. Price inputs in tests are synthetic boundary cases. These checks do not establish profitability or validate a live market feed.
