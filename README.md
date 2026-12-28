# Fxd system

Manual top-down FX trading workflow suite (Bias Matrix, Risk Guard, Journal & Audit, TradingView HTF/ADR indicator, and Excel workbook).

## Contents

- `index.html` (+ `css/styles.css`, `js/matrix.js`, `js/risk.js`, `js/journal.js`): Self-contained offline/static web suite:
  1. **Bias Matrix (`-6 to +6`)**: 21-pair (or 28-pair with CHF) D1/H4/H1 currency strength scoring, TradingView watchlist `%` bulk paste, 4-of-6 uniformity badge, and Strong-vs-Weak pair matcher (`Gap >= 5`, `Gap >= 8`).
  2. **Risk Guard**: Lot size calculator, 50-pip TP floor & R:R bracket check (`1:2` / `1:3` / `1:4` after spread friction), 10-day ADR feasibility gate, PH Time (`UTC+8`) rollover/triple-swap alert, and per-currency correlation exposure cap (`1.5%–2.0%`).
  3. **Journal & Audit**: Live PH-time session clock, Sunday Weekly & Daily PST checklists, 9-point pre-trade gate, Van Tharp Expectancy / SQN analytics, half-sample stability, drawdown recovery math, and 100-trade forward-test tracker with UTF-8 CSV export.
- `pinescript/wagfx_htf_mobile.pine`: Phone-safe (`0`-indent) TradingView Pine Script v5 indicator plotting non-repainting PMH/PML, PWH/PWL, PDH/PDL (with auto-merging close labels), left-aligned `.000`/`.500` round numbers, 10-day ADR remaining pips, and D1/H4/H1 closed-candle bias.
- `excel/WagForex_Manual_Replica_System.xlsx` & `excel/build_wagfx_workbook.py`: Formula-driven Excel/LibreOffice workbook covering Bias Matrix, Position & Correlation, Journal & SQN, and Weekly Macro/COT/Calendar.

## Usage

- **Local (No Server Needed):** Open `index.html` directly in any browser, or host via **GitHub Pages** (Settings → Pages → Deploy from `main` branch `/ (root)`).
- **Cross-Device Sync:** Data is stored locally in `localStorage`. Use **Backup All** / **Restore All** in the header to transfer data between desktop and mobile.
- **TradingView Mobile:** Copy the full contents of `pinescript/wagfx_htf_mobile.pine` into Pine Editor → Add to Chart.
