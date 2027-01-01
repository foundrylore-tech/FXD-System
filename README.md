# FXD System

Offline-capable static FX workspace. Open index.html directly or serve the repository root on GitHub Pages. No build, API keys or account required. Install the PWA over HTTPS. Data stays in the browser. Use **Backup All** before switching devices, then **Restore All**. The browser does not fetch live quotes, subscribe to TradingView or place orders.

## TradingView · FXD Bias + Lines

**Isang indicator lang ang ikabit.** Open [FXD-Bias-Lines.txt](pinescript/FXD-Bias-Lines.txt) on Android. The [Pine v6 source](pinescript/fxd_bias_lines.pine) is identical. Replace the old Live, Lines, Planner and audit overlays with this single indicator. Remove any old alerts you no longer need in TradingView.

1. Copy the whole file into a blank Pine Editor tab. Save and add it to a standard OANDA EURUSD 1H chart. Keep **Data feed** matched to the chart. A 4H or 1D chart also displays the latest H1 snapshot.
2. Start with **Confirmed H1**, **Minimum gap 5** and **Dashboard → Pairs**. When all 21 pairs are synchronized and the chart pair qualifies, read BUY and SELL at the bottom. Each row includes the pair, gap and dominant score timeframe. The gap is a score difference. The list does not check for an entry, a 50-pip target or a tradeable risk budget.
3. Switch the chart to a listed pair. The **>** marks it in the list. The top panel shows its two currency scores and bias. **NO BIAS** replaces both panels when the chart pair falls below the minimum gap, both currencies are neutral, or a currency is invalid. Its tooltip gives the reason. Neutral levels stay visible. Switch to a qualifying pair to see the boards again. **Both** adds all seven currency rows. **Chart only** hides the lists and scorecard. The three scoring boxes default off for mobile.
4. Inspect the previous completed broker day (dashed PDH and PDL), week (solid PWH and PWL) and month (thick PMH and PML). Green highlights levels strictly below a BUY reference close. Red highlights levels strictly above a SELL reference close. Other levels keep their period colors. A level exactly at the close stays neutral. A pair can have a bias with no highlighted level.
5. Choose **Line labels → Name + price** for prices or **Off** to clear space. All six values are available in the Data Window when enabled. **Zone radius in pips** defaults to 0. A radius of 2 shades two pips on each side of each pullback level. This is a visual aid you control. No zone width or pullback probability was inferred from the historical audit.
6. Decide for yourself whether a reaction at a level is worth reviewing. Choose entry, stop, target and size manually. No order placement, suggested execution prices or automatic management on TradingView. For example, EURUSD SELL 11 stays on the shortlist even when the optional web Planner finds no target.

**Comparing charts.** Use the same broker, Confirmed H1, Manila close and minimum gap. All 21 votes use the selected feed’s EURUSD H1 clock. A pair can supply the exact closed hour from either of its latest two bars as its next bar opens. Live Preview uses only the current bar. If a required vote is missing, **Sync** identifies the first missing pair. On another broker’s chart the selected feed still supplies the scores, reference close, levels and highlights. Its name appears in the header or the NO BIAS tooltip. Prices can differ from chart candles. Match feeds to enable alerts and export. The web app reads only the saved snapshot. A dropped or excluded Planner pair now stays selected with the reason until you select a different one.

**Timing.** H1 close times use Manila time. The first hour after a session gap waits for consecutive closes. WAIT suppresses the shortlist. A missing D/W/M range hides only its own lines and pauses optional export. LAST is an old snapshot and has no directional highlights or alerts. Live Preview changes with price and does not send alerts.

**Alerts.** On Confirmed H1, create an **Any alert() function call** alert. Bias changes uses the initial snapshot as a baseline, then reports NEW, FLIP and REMOVED across all 21 pairs. Optional Hourly export on 1H sends a single FXD2 data row for the chart pair and all seven scores. Recreate an alert after changing the chart or settings. [TradingView alert behavior](https://www.tradingview.com/pine-script-docs/concepts/alerts/).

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

## Optional web Trade Planner (demo)

The web calculator remains available separately for comparison. It has no effect on which pairs appear in TradingView. You can skip the calculator and use FXD Bias and Risk Guard with your own levels.

**Working execution assumptions.** The planner uses the nearest level strictly below the close for a BUY limit and strictly above it for a SELL limit. Any of the six levels can serve either role. Choose the first level beyond the close in the target direction at least 50 pips from the entry. If no target meets the floor, try the next deeper entry and repeat. Wait if none qualify. Divide target distance by 2, 3 or 4 starting at 50, 100 or 200 pips. Round risk down to a tenth of a pip. At 300+ pips use manual review. Check actual price, costs and structure separately. These mechanical choices approximate discretionary examples.

For a retry after a stop, confirm the same direction and enter the original **Stopped entry price**. The next entry must be strictly lower for BUY or higher for SELL. Check the +1R price and any earlier obstacle. At +1R review a protective stop accounting for costs. Check your actual fill and never widen the stop. All changes at the broker are manual.

**Web handoff**

1. Use the optional **Hourly export** alert above or enter your inputs manually.
2. In Trade Planner, open **Paste TradingView alert**. Paste the alert with its FXD2 line, then confirm the snapshot replacement. The app recalculates the bias from seven FINAL values. It rejects older imports. Only the selected symbol carries prices. For manual use, save scores in FXD Bias, tap a pair and enter the H1 close and all six prior prices from the same broker and hour. The price draft clears when the selected pair or snapshot changes or the page reloads.
3. **Review in Risk Guard** transfers a fresh plan. At one hour old, the snapshot becomes preview-only. Supply balance, risk, costs, ADR, distance traveled and any required USD conversion rate. Risk Guard in both manual and Planner modes rounds down to 0.01 lots, includes friction in sizing and caps size at 0.01 lot per full $1,000. Trade setup reserves the estimated cost-inclusive USD risk of the capped lot when sizing is available. New Planner tickets require complete gates, no failures, no duplicate pending pair and room under the selected risk mode. Check warnings. Editing trade side, pair, distances or order type switches back to manual mode. Journal records use the capped estimated loss with costs as their dollar risk. Correct the fill and outcome manually.
4. **Pending review** compares local tickets to the latest saved bias and flags changes or stale data. Check actual pending orders and fills at your broker. Update tickets manually in Risk Guard.

**Calibration.** With the September 2024 EURUSD scores, the observed OANDA ranges and an illustrative H1 close of 1.11695, expect entry 1.11020, stop 1.10636 and target 1.11788. January 2025 uses an illustrative 1.02900 close and the opposite bias. These examples check arithmetic only. The tests use mock controls and Pine source checks. They do not compile Pine.

## Risk Guard and Journal

### Order manager on Android

Enter your USD balance in **Risk Guard**. The budget is 2% of that balance across simultaneous positions. It does not reset each day or limit realized losses. All amounts are estimates. The app has no connection to the broker and cannot detect fills, move stops or cancel orders.

- **Strict** is the default. Open and pending orders share the 2% budget. Save additional ideas on the **Watchlist** until there is room. Check a watchlist idea again before moving it to pending.
- **Rulebook v0.1 · Demo** adds an experimental filter to Strict. Reserve each currency once across pending and open orders, regardless of side. Protected positions still occupy the currency. This conservative reservation avoids relying on cancelling a second order before it fills. New reservations require a fresh matching H1 snapshot.
- In Rulebook mode enter the sum of realized losses after costs as a positive percentage of Monday’s starting balance, without offsetting wins. Enter 0 if none. The week starts Monday 00:00 Manila. Enter it again after closing a ticket and when the week changes. At 4% or above, pause new entries and review pending orders at the broker. The app cannot read broker P&L.
- Mark **Re-entry after SL** manually on Quick add or Trade setup. A stopped entry supplied through Planner marks it automatically. One marked retry fill per pair per PH week is allowed, based on local log time. Keep history intact. Deleted or unmarked entries are outside this check. Bias changes are review notices. Check pending cancellations at the broker and review exits for open trades.
- **Coach · Demo** checks whether each pending ticket could fit alongside current open risk if it fills next. The potential total can exceed 2%. Multiple orders can fill before you can cancel them. Watch **If all fill** and check the account directly.
- **Quick add order** records a pair, side and risk at the stop including estimated costs. Input USD or percent. The app saves the dollar amount using the current balance. Subsequent balance edits change its displayed percentage. Legacy percent-only tickets retain their saved percentage until edited. Quick add is for tracking and does not run the full trade setup checks.
- Use **Already placed at broker** only to reconcile a real ticket when a limit or duplicate check blocks logging it. Confirm the warning. A recorded fill remains visible even if it breaches a limit.
- Tap **Triggered** on the original pending ticket after a fill. Tap **Edit** to reopen the same ticket in Quick add order. Check the saved bias hint, adjust pair, side or risk, then use **Save changes** or **Cancel edit**. Corrections to pair, side or risk clear the previous sizing estimate and linked plan. Use the dedicated ticket actions to release risk. Same-direction exposure on either currency prompts a review, even below the default 1.5% per-direction cap. A ticket that no longer fits the remaining budget is also flagged. At 2% open risk, review all remaining pending entries for cancellation.
- Cancel at the broker first. Tap **Confirm cancelled** only after verifying that it did not fill. If it filled instead, record it as triggered. **SL protected** excludes a position from reserved risk after broker confirmation. Slippage and costs can still cause loss. **Restore risk** puts it back. Use **Closed** after exit. History retains closed, cancelled and archived tickets. **Delete** asks for confirmation and removes only the selected history record from this device. Update the separate Journal manually.
- **Backup All** includes local exposure, history and mode. Back up before changing devices.

Example with a $6,000 balance in Coach demo mode. The limit is $120. Two fills of $30 and $42 leave $48 of open risk capacity. A further $48 fill reaches the limit. Remaining pending entries stay in potential exposure until you confirm their status.

### Sizing and setup checks

Position size is the smaller of the risk-based size (including spread and slippage) and 0.01 lot per full $1,000 of balance. In manual setups a blank SL follows the TP: TP ÷ 2 (50–99 pips), ÷ 3 (100–199), or ÷ 4 (200–299). At 300+ pips enter the stop manually. The suggested ÷ 5 step remains unverified. A $6,000 balance with 1% risk and a 40-pip EURUSD stop is capped at 0.06 lots. Below one micro lot the setup fails. A setup added from Trade setup uses the estimated loss of the capped lot, costs included, against the 2% budget, and the journal records the same amount. Quick add records the amount you type.

ADR14 uses the mean high minus low over 14 complete sessions. The intraday check gives a warning above 70% of the remaining range, including when no range remains. A pending order may take several days. Check overnight costs and the holding period. ADR is optional: leave both fields blank to skip it. TP distance, nominal R:R, currency exposure and the combined Planner budget retain their separate checks.

For a manual setup, choose the Pair and Long or Short in Trade setup. Changing the pair resets the SL, TP and ADR inputs. The FXD FINAL gate checks the choice against the saved snapshot. New setups use the 21 FXD pairs. Previously saved CHF exposures and journal records remain readable. FXD records the FINAL gap and snapshot metadata in the journal. A missing or opposite FXD direction fails its gate. A matching stale snapshot triggers a warning. Risk Guard checks nominal reward relative to risk at TP distances of 50, 100 and 200 pips (2, 3 and 4 respectively). At 300+ it flags manual review. Net R:R after friction is displayed separately. Each ticket counts once. Exposure and journal records are manual. Planner tickets with a FAIL verdict stay blocked. In manual mode, a second tap can record an existing trade after a failed setup check. For a blocked exposure limit or duplicate, use Quick add with explicit broker confirmation to reconcile an existing order. The app does not enforce broker limits.

## Optional ADV experiment

Use Dashboard **Scores** or **Both**. Enable **Show ADV 1+2 (experimental)**. On a phone select Tiny if space is tight. The lower seven rows default off.

BASIC uses completed periods 2 and 3 back. ADV uses periods 1 and 2, with the same selected price. D1 uses months, H4 uses weeks, H1 uses days. A single rollover moves that row's ADV box into the next BASIC position. Its score carries over only if the votes stay the same. The three rows roll on different schedules. The main boxes, FINAL, shortlist and bias-change alerts stay on BASIC.

With Show ADV enabled, the chart header also shows ADR14 in pips, the pair’s driving timeframe and **H1→**. This is the projected pair direction with only H1 shifted, holding higher timeframes and price constant. OFF means the projected pair drops out, while ? means unavailable. For a qualifying chart with complete data, Hourly export adds an optional `|R1|ADR14|driver|projection` suffix. Old FXD2 rows still work. Recreate existing alerts to include it.

In the optional web Planner, compare the full route (close to entry plus entry to target) with ADR14. This ratio does not measure elapsed days. The experimental SKIP applies only if the route exceeds ADR14, H1 drives the bias and the projected direction disappears or flips. Missing inputs stay unknown. For H4 review the weekly shift on Thursday and Friday. For D1 review the monthly shift in the final week. Yearly levels stay out of the setup pending independent verification.

The 3 Jan 2020 OANDA audit compared five currencies across three timeframes. Its daily-close result matched 15/15 ADV cells for 1+2, 5/15 for 2+3, 9/15 for 1 alone and 3/15 for 2 alone. NZD and USD are outside that denominator. This is one close with linked observations. The [WagForex FAQ](https://wagforex.com/faq) distinguishes live chart scoring from hourly Telegram updates and makes no guarantee about D1 persistence.

**Additional checks** in tests/adv.test.js use rounded published daily ranges. Each checks individual pair contributions, without treating a pair as the total score for a currency.

- On 3 Jan 2020 AUDJPY near 75.098 sits below the prior week low of 75.41, inside the combined low of 74.85 and high of 76.54. ADV H4 for AUD shows zero, which rules out a negative AUDJPY vote for that frame under the separate-count model.
- The September 2024 EURUSD screenshot near 1.11695 gives ADV pair votes 0, +1, 0 using [July](https://volachecker.com/EURUSD/2024_07), [August](https://volachecker.com/EURUSD/2024_08) and [September](https://volachecker.com/EURUSD/2024_09). The January 2025 frame near 1.03011 gives −1, 0, 0 using [November](https://volachecker.com/EURUSD/2024_11), [December](https://volachecker.com/EURUSD/2024_12) and [January](https://volachecker.com/EURUSD/2025_01). The visible currency counts allow those votes. These checks cannot identify a unique formula.
- Keep live frames separate. For example a pure CAD −4 requires four distinct currencies with positive H1 counts. Across the January 2025 frames only AUD, EUR and the unseen NZD can contribute if GBP, JPY and USD are all zero. Treating the frames as one hour-close card would produce an impossible test.

## Calendar levels audit · Research only

The retired audit compared 34 visible line readings for EURUSD on 2 Sep 2019 and five crosses on 3 Jan 2020. In the OANDA screenshots the latest completed D/W/M periods matched 28 of 34 within 2 pips and 29 of 34 within 5 pips. One period older matched 6 and 9 respectively. The 34 readings live only in the Node tests. This is evidence for calendar levels in a limited sample. It does not establish an exact reconstruction of Wag Lines or profitability.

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

## EURUSD calibration references

These are historical test inputs only. The mobile script always draws the current previous-period levels.

| EURUSD reference | PDH | PDL | PWH | PWL |
| --- | ---: | ---: | ---: | ---: |
| Sep 2024 screenshot estimates | 1.11789 | 1.10687 | 1.11019 | 1.10021 |
| Published ranges | 1.1178 | 1.1067 | 1.1102 | 1.1002 |
| Jan 2025 screenshot estimates | 1.03300 | 1.02650 | 1.03544 | 1.01772 |
| Published ranges | 1.0330 | 1.0264 | 1.0354 | 1.0177 |

Daily references come from UOB FX Insights, EUR/USD tables for [20 September 2024](https://www.uobgroup.com/assets/web-resources/research/pdf/FXI_240920.pdf) and 20 January 2025 (FXI_250120, page 3). Weekly ranges come from Mizuho's [17 September 2024](https://www.mizuhobank.co.jp/forex/pdf/weekly/frx240917.pdf) and [20 January 2025](https://www.mizuhobank.co.jp/forex/pdf/weekly/frx250120.pdf) reports. These two known examples are calibration checks. Monthly levels have no benchmark in these samples.

## Android APK

Open **Actions → Build APK → Run workflow** on GitHub, then download `FXD-System-<run>.apk` from the finished run. The web app is bundled, so it works offline. Browser data does not carry over: use **Backup All** there, then **Restore All** in the app.

Each run signs the APK with a new debug key, so Android will not install it over an older build. Use **Backup All** first, uninstall the old app, install the new one, then **Restore All**.

## Verification

Run `node --test tests/*.test.js` with Node 22+. When updating the source, refresh the phone copy with `cp pinescript/fxd_bias_lines.pine pinescript/FXD-Bias-Lines.txt`.

For a TradingView check, confirm that the current chart bias agrees with the list, changing Zone radius leaves the list unchanged, and prior highs and lows update at their broker session rollovers. Check 1H, 4H and 1D views using the same feed and snapshot. The tests verify the scoring and source contracts with limited historical samples. They do not verify live broker data, execution or long-term performance.

The separate workbook and its Python generator remain in `excel/`. Update the service worker cache name when changing the web shell.
