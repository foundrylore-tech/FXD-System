#!/usr/bin/env python3
"""
build_wagfx_workbook.py

Builds WagForex_Manual_Replica_System.xlsx: a formula-driven FX planning and
journaling workbook for Microsoft Excel and LibreOffice Calc.

Usage:
    python build_wagfx_workbook.py [output_path.xlsx]

Requires: openpyxl  (pip install openpyxl)
"""
import sys
from datetime import date

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.formatting.rule import ColorScaleRule, FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.pagebreak import Break

OUTPUT_FILE = "WagForex_Manual_Replica_System.xlsx"

CURRENCIES = ["USD", "EUR", "GBP", "JPY", "AUD", "CAD", "NZD"]
PAIRS = [
    "EURGBP", "EURAUD", "EURNZD", "EURUSD", "EURCAD", "EURJPY",
    "GBPAUD", "GBPNZD", "GBPUSD", "GBPCAD", "GBPJPY",
    "AUDNZD", "AUDUSD", "AUDCAD", "AUDJPY",
    "NZDUSD", "NZDCAD", "NZDJPY",
    "USDCAD", "USDJPY", "CADJPY",
]
JOURNAL_FIRST, JOURNAL_ROWS = 9, 100
JOURNAL_LAST = JOURNAL_FIRST + JOURNAL_ROWS - 1

# Sheet names (the ones containing "&" must be quoted in cross-sheet formulas)
S_BIAS = "Bias_Matrix"
S_POS = "Position_&_Correlation"
S_JRN = "Journal_&_SQN"
S_WK = "Weekly_Macro_&_Routine"
POS = f"'{S_POS}'!"
BIAS = f"{S_BIAS}!"

# ---------------------------------------------------------------- styling
NAVY, BLUE_IN = "1F3864", "0000FF"
FONT = "Arial"
thin = Side(style="thin", color="BFBFBF")
BORDER = Border(left=thin, right=thin, top=thin, bottom=thin)
CENTER = Alignment(horizontal="center", vertical="center", wrap_text=True)
LEFT = Alignment(horizontal="left", vertical="center", wrap_text=True)


def fill(color):
    return PatternFill("solid", start_color=color, end_color=color)


HEADER_FILL, SECTION_FILL = fill(NAVY), fill("D9E1F2")
INPUT_FILL, CALC_FILL = fill("FFF2CC"), fill("F2F2F2")


def put(ws, ref, value=None, *, bold=False, color="000000", bg=None,
        fmt=None, align=CENTER, border=True, size=10, italic=False):
    c = ws[ref]
    c.value = value
    c.font = Font(name=FONT, size=size, bold=bold, color=color, italic=italic)
    c.alignment = align
    if bg:
        c.fill = bg
    if fmt:
        c.number_format = fmt
    if border:
        c.border = BORDER
    return c


def inp(ws, ref, value=None, **kw):
    """Editable cell: blue text on pale yellow."""
    return put(ws, ref, value, color=BLUE_IN, bg=INPUT_FILL, **kw)


def calc(ws, ref, formula, **kw):
    kw.setdefault("bg", CALC_FILL)
    return put(ws, ref, formula, **kw)


def header(ws, row, col, labels, height=30):
    for i, text in enumerate(labels):
        put(ws, f"{get_column_letter(col + i)}{row}", text, bold=True,
            color="FFFFFF", bg=HEADER_FILL)
    ws.row_dimensions[row].height = height


def merged(ws, rng, value, **kw):
    first = rng.split(":")[0]
    for row in ws[rng]:
        for c in row:
            c.border = BORDER
    put(ws, first, value, **kw)
    ws.merge_cells(rng)


def section(ws, rng, text):
    merged(ws, rng, text, bold=True, color=NAVY, bg=SECTION_FILL, align=LEFT, size=11)


def title(ws, text, legend, last_col, legend_height=30):
    ws.merge_cells(f"A1:{last_col}1")
    put(ws, "A1", text, bold=True, size=15, color=NAVY, align=LEFT, border=False)
    ws.merge_cells(f"A2:{last_col}2")
    put(ws, "A2", legend, italic=True, size=9, color="595959", align=LEFT, border=False)
    ws.row_dimensions[1].height = 24
    ws.row_dimensions[2].height = legend_height
    ws.sheet_view.showGridLines = False


def note(ws, ref, text):
    c = Comment(text, "Workbook builder")
    c.width, c.height = 300, 110
    ws[ref].comment = c


def dropdown(ws, rng, source):
    """source: comma-separated literal list, or a range formula starting '='."""
    formula = source[1:] if source.startswith("=") else f'"{source}"'
    dv = DataValidation(type="list", formula1=formula, allow_blank=True)
    dv.showErrorMessage = True
    dv.errorTitle, dv.error = "Invalid entry", "Pick a value from the list."
    ws.add_data_validation(dv)
    dv.add(rng)


def number_rule(ws, rng, low=0, high=None):
    dv = DataValidation(type="decimal", allow_blank=True,
                        operator="between" if high is not None else "greaterThanOrEqual",
                        formula1=str(low),
                        formula2=None if high is None else str(high))
    dv.showErrorMessage = True
    dv.error = f"Enter a number >= {low}" + (f" and <= {high}" if high is not None else "")
    ws.add_data_validation(dv)
    dv.add(rng)


def cf(ws, rng, formula, bg, font_color="000000", bold=False, stop=True):
    ws.conditional_formatting.add(rng, FormulaRule(
        formula=[formula], stopIfTrue=stop,
        fill=PatternFill(bgColor=bg, fill_type="solid"),
        font=Font(color=font_color, bold=bold)))


GREEN, DKGREEN, RED, AMBER = "C6EFCE", "00804C", "FFC7CE", "FFEB9C"


def pass_fail_format(ws, ref):
    top = ref.split(":")[0].replace("$", "")
    for words, bg, fc in (
        (("FAIL", "NO-GO", "BREACH"), RED, "9C0006"),
        (("CAUTION", "GO WITH"), AMBER, "9C5700"),
        (("PASS", "GO", "OK"), GREEN, "006100"),
    ):
        tests = ",".join(f'LEFT({top},{len(w)})="{w}"' for w in words)
        cf(ws, ref, f"OR({tests})", bg, fc, True)


def autofit(ws, minimums=None, maximum=34, skip_rows=(1, 2)):
    """openpyxl has no true auto-fit: estimate width from literal cell text."""
    minimums = minimums or {}
    merged_cells = {(r, c) for m in ws.merged_cells.ranges
                    for r in range(m.min_row, m.max_row + 1)
                    for c in range(m.min_col, m.max_col + 1)}
    for col in range(1, ws.max_column + 1):
        letter = get_column_letter(col)
        longest = 0
        for row in range(1, ws.max_row + 1):
            if row in skip_rows or (row, col) in merged_cells:
                continue
            v = ws.cell(row, col).value
            if v is None or (isinstance(v, str) and v.startswith("=")):
                continue
            longest = max(longest, 10 if isinstance(v, date) else len(str(v)))
        ws.column_dimensions[letter].width = max(
            minimums.get(letter, 8), min(longest + 2, maximum))


def page_setup(ws, last_col, last_row):
    ws.print_area = f"A1:{last_col}{last_row}"
    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.page_margins.left = ws.page_margins.right = 0.3


# ================================================================ Bias_Matrix
def build_bias(ws):
    title(ws, "Currency Bias Matrix",
          "Edit yellow cells only. Rate D1 / H4 / H1 for all 21 pairs (bias of the pair, i.e. of the "
          "first currency against the second). Score = net of a currency's 6 pairs (-6 to +6). "
          "Verdicts stay INCOMPLETE until all 21 pairs are rated on the signal timeframe.", "U")

    for ref, label in (("A4", "Signal TF"), ("C4", "Min Gap"), ("E4", "A+ Gap"),
                       ("G4", "Strong if ≥"), ("I4", "Weak if ≤")):
        put(ws, ref, label, bold=True, bg=SECTION_FILL)
    inp(ws, "B4", "D1")
    dropdown(ws, "B4", "D1,H4,H1")
    for ref, val in (("D4", 5), ("F4", 8), ("H4", 1), ("J4", -1)):
        inp(ws, ref, val)
    note(ws, "H4", "Strong-vs-Strong is rejected when BOTH scores are at or above this value. "
                   "Weak-vs-Weak is rejected when both are at or below J4. Defaults +1 / -1 "
                   "reject any pair whose currencies sit on the same side of zero.")

    section(ws, "A5:J5", "1. Pair bias input")
    section(ws, "L5:U5", "3. Matchup matrix (Gap = base score minus quote score)")
    header(ws, 6, 1, ["Pair", "Base", "Quote", "D1", "H4", "H1",
                      "D1 Pts", "H4 Pts", "H1 Pts", "TF Alignment"])
    header(ws, 6, 12, ["Pair", "Score A", "Score B", "Gap A−B", "Abs Gap",
                       "D1 Gap", "H4 Gap", "H1 Gap", "Direction", "Verdict"])

    # currency score table occupies rows 32-38
    cur_rng = "$A$32:$A$38"
    tf_idx = "MATCH($B$4,$B$31:$D$31,0)"
    rated = f"COUNT(INDEX($G$7:$I$27,0,{tf_idx}))"

    for i, pair in enumerate(PAIRS):
        r = 7 + i
        put(ws, f"A{r}", pair, bold=True)
        put(ws, f"B{r}", pair[:3])
        put(ws, f"C{r}", pair[3:])
        for col in "DEF":
            inp(ws, f"{col}{r}")
        for src, dst in zip("DEF", "GHI"):
            calc(ws, f"{dst}{r}",
                 f'=IF({src}{r}="Bullish",1,IF({src}{r}="Bearish",-1,IF({src}{r}="Flat",0,"")))')
        calc(ws, f"J{r}",
             f'=IF(COUNT(G{r}:I{r})<3,"-",IF(AND(D{r}=E{r},E{r}=F{r},D{r}<>"Flat"),"ALIGNED","MIXED"))')

        calc(ws, f"L{r}", f"=A{r}", bold=True)
        calc(ws, f"M{r}", f"=INDEX($B$32:$D$38,MATCH(B{r},{cur_rng},0),{tf_idx})", fmt="+0;-0;0")
        calc(ws, f"N{r}", f"=INDEX($B$32:$D$38,MATCH(C{r},{cur_rng},0),{tf_idx})", fmt="+0;-0;0")
        calc(ws, f"O{r}", f"=M{r}-N{r}", fmt="+0;-0;0", bold=True)
        calc(ws, f"P{r}", f"=ABS(O{r})")
        for src, dst in zip("BCD", "QRS"):
            calc(ws, f"{dst}{r}",
                 f"=INDEX(${src}$32:${src}$38,MATCH(B{r},{cur_rng},0))"
                 f"-INDEX(${src}$32:${src}$38,MATCH(C{r},{cur_rng},0))", fmt="+0;-0;0")
        calc(ws, f"U{r}",
             f'=IF({rated}<21,"INCOMPLETE ("&{rated}&"/21)",'
             f'IF(AND(M{r}>=$H$4,N{r}>=$H$4),"REJECT: Strong v Strong",'
             f'IF(AND(M{r}<=$J$4,N{r}<=$J$4),"REJECT: Weak v Weak",'
             f'IF(P{r}>=$F$4,"A+ SETUP",IF(P{r}>=$D$4,"TRADEABLE","NO TRADE")))))')
        calc(ws, f"T{r}",
             f'=IF(OR(U{r}="A+ SETUP",U{r}="TRADEABLE"),IF(O{r}>0,"BUY","SELL"),"-")', bold=True)

    dropdown(ws, "D7:F27", "Bullish,Bearish,Flat")

    section(ws, "A30:J30", "2. Currency strength scores (flag: 4-of-6 uniformity = net score ≥ +4 or ≤ -4)")
    header(ws, 31, 1, ["Currency", "D1", "H4", "H1", "D1 Uniformity", "H4 Uniformity",
                       "H1 Uniformity", "D1 Rated (of 6)", "H4 Rated (of 6)", "H1 Rated (of 6)"])
    for i, cur in enumerate(CURRENCIES):
        r = 32 + i
        put(ws, f"A{r}", cur, bold=True)
        for pts, score, flag, cnt in zip("GHI", "BCD", "EFG", "HIJ"):
            rng = f"{pts}$7:{pts}$27"
            calc(ws, f"{score}{r}",
                 f"=SUMIFS({rng},$B$7:$B$27,$A{r})-SUMIFS({rng},$C$7:$C$27,$A{r})",
                 fmt="+0;-0;0", bold=True)
            calc(ws, f"{flag}{r}",
                 f'=IF({score}{r}>=4,"STRONG (4/6+)",IF({score}{r}<=-4,"WEAK (4/6+)","-"))')
            calc(ws, f"{cnt}{r}",
                 f'=COUNTIFS($B$7:$B$27,$A{r},{rng},">=-1")+COUNTIFS($C$7:$C$27,$A{r},{rng},">=-1")')

    # conditional formatting
    for text, bg, fc in (("Bullish", GREEN, "006100"), ("Bearish", RED, "9C0006"),
                         ("Flat", "E7E6E6", "404040")):
        cf(ws, "D7:F27", f'D7="{text}"', bg, fc)
    cf(ws, "J7:J27", 'J7="ALIGNED"', GREEN, "006100", True)
    ws.conditional_formatting.add("B32:D38", ColorScaleRule(
        start_type="num", start_value=-6, start_color="F8696B",
        mid_type="num", mid_value=0, mid_color="FFFFFF",
        end_type="num", end_value=6, end_color="63BE7B"))
    cf(ws, "E32:G38", 'LEFT(E32,6)="STRONG"', GREEN, "006100", True)
    cf(ws, "E32:G38", 'LEFT(E32,4)="WEAK"', RED, "9C0006", True)
    for rng in ("O7:P27", "T7:U27"):
        cf(ws, rng, '$U7="A+ SETUP"', DKGREEN, "FFFFFF", True)
        cf(ws, rng, '$U7="TRADEABLE"', GREEN, "006100", True)
        cf(ws, rng, 'LEFT($U7,6)="REJECT"', RED, "9C0006")
    cf(ws, "Q7:S27", "ABS(Q7)>=$F$4", DKGREEN, "FFFFFF", True)
    cf(ws, "Q7:S27", "ABS(Q7)>=$D$4", GREEN, "006100", True)

    autofit(ws, {"A": 11, "D": 14, "E": 15, "F": 15, "G": 15, "H": 15, "I": 15,
                 "J": 15, "K": 3, "L": 10, "T": 11, "U": 27})
    ws.column_dimensions["K"].width = 3
    ws.freeze_panes = "B7"
    page_setup(ws, "U", 38)


# ===================================================== Position_&_Correlation
def build_position(ws):
    title(ws, "Position Sizing, Net R:R and Currency Correlation",
          "Edit yellow cells only. Net figures deduct spread from the target and add it to the stop "
          "(a deliberately conservative convention). Exposure counts positions marked Open or Pending; "
          "rows marked Example or Closed are ignored.", "H")
    header(ws, 4, 1, ["Input", "Value"])
    header(ws, 4, 4, ["Output"])
    ws.merge_cells("D4:E4")
    header(ws, 4, 6, ["Value"])

    inputs = [
        (5, "Account equity (account currency)", 10000, "#,##0.00"),
        (6, "Risk per trade %", 0.01, "0.00%"),
        (7, "Candidate pair", "EURUSD", None),
        (8, "Direction", "Buy", None),
        (9, "Structural SL (pips)", 25, "0.0"),
        (10, "Structural TP (pips)", 60, "0.0"),
        (11, "Pip value per 1.00 lot (account ccy)", 10, "#,##0.00"),
        (12, "Spread friction (pips)", 2.0, "0.0"),
        (13, "10-day ADR (pips)", 85, "0.0"),
        (14, "Pips traveled today", 20, "0.0"),
        (15, "Minimum TP rule (pips)", 50, "0.0"),
        (16, "Include spread in lot sizing?", "Yes", None),
        (17, "Max risk per trade %", 0.01, "0.00%"),
        (18, "Currency exposure soft cap %", 0.015, "0.00%"),
        (19, "Currency exposure hard cap %", 0.02, "0.00%"),
    ]
    for r, label, value, fmt in inputs:
        put(ws, f"A{r}", label, align=LEFT)
        inp(ws, f"B{r}", value, fmt=fmt)
    dropdown(ws, "B7", f"={S_BIAS}!$A$7:$A$27")
    dropdown(ws, "B8", "Buy,Sell")
    dropdown(ws, "B16", "Yes,No")
    number_rule(ws, "B5", 0)
    number_rule(ws, "B6", 0, 0.05)
    number_rule(ws, "B9:B15", 0)
    note(ws, "B11", "Depends on the pair and your account currency. For a USD account, pairs quoted "
                    "in USD are 10.00 per standard lot. JPY, CAD, GBP, AUD and NZD quotes differ: "
                    "check your broker's calculator.")
    note(ws, "B5", "Example value. Replace with your own account equity.")

    outputs = [
        (5, "Risk amount", "=B5*B6", "#,##0.00"),
        (6, "Stop used for sizing (pips)", '=B9+IF(B16="Yes",B12,0)', "0.0"),
        (7, "Lot size (standard, rounded down)",
         "=IF(AND(F6>0,B11>0),ROUNDDOWN(F5/(F6*B11)*100+0.000001,0)/100,0)", "0.00"),
        (8, "Micro lots", "=ROUND(F7*100,0)", "0"),
        (9, "Actual risk amount after rounding", "=F7*F6*B11", "#,##0.00"),
        (10, "Actual risk %", "=IF(B5>0,F9/B5,0)", "0.00%"),
        (11, "Nominal R:R", "=IF(B9>0,B10/B9,0)", '0.00" : 1"'),
        (12, "Net R:R (after spread)", "=IF(B9+B12>0,MAX(0,B10-B12)/(B9+B12),0)", '0.00" : 1"'),
        (13, "Net breakeven win rate", "=IF(F12>0,1/(1+F12),1)", "0.0%"),
        (14, "TP meets minimum pips?", '=IF(B10>=B15,"PASS","FAIL")', None),
        (15, "ADR remaining today (pips)", "=MAX(0,B13-B14)", "0.0"),
        (16, "ADR feasibility (TP fits remaining range?)", '=IF(B10<=F15,"PASS","FAIL")', None),
        (17, "Currency exposure cap",
         '=IF(COUNTIFS(H23:H29,"BREACH",E23:E29,">0")>0,"FAIL",'
         'IF(COUNTIFS(H23:H29,"CAUTION",E23:E29,">0")>0,"CAUTION","PASS"))', None),
        (18, "TRADE VERDICT",
         '=IF(OR(F7<=0,B6>B17,F14="FAIL",F16="FAIL",F17="FAIL"),"NO-GO",'
         'IF(F17="CAUTION","GO WITH CAUTION","GO"))', None),
    ]
    for r, label, formula, fmt in outputs:
        merged(ws, f"D{r}:E{r}", label, align=LEFT, bold=(r == 18))
        calc(ws, f"F{r}", formula, fmt=fmt, bold=True)
    pass_fail_format(ws, "F14")
    pass_fail_format(ws, "F16:F18")

    section(ws, "A21:H21", "Per-currency exposure (active risk % on each currency leg)")
    header(ws, 22, 1, ["Currency", "Long-leg Risk %", "Short-leg Risk %", "Gross Active %",
                       "Candidate Adds %", "Gross incl. Candidate", "Net Direction (+long)",
                       "Cap Status"])
    first, last = 34, 45
    bought, sold, active = (f"$E${first}:$E${last}", f"$F${first}:$F${last}",
                            f"$G${first}:$G${last}")
    for i, cur in enumerate(CURRENCIES):
        r = 23 + i
        put(ws, f"A{r}", cur, bold=True)
        calc(ws, f"B{r}", f"=SUMIFS({active},{bought},A{r})", fmt="0.00%")
        calc(ws, f"C{r}", f"=SUMIFS({active},{sold},A{r})", fmt="0.00%")
        calc(ws, f"D{r}", f"=B{r}+C{r}", fmt="0.00%")
        calc(ws, f"E{r}", f"=IF(OR(LEFT($B$7,3)=A{r},RIGHT($B$7,3)=A{r}),$F$10,0)", fmt="0.00%")
        calc(ws, f"F{r}", f"=D{r}+E{r}", fmt="0.00%", bold=True)
        calc(ws, f"G{r}",
             f'=B{r}-C{r}+IF(E{r}=0,0,IF((LEFT($B$7,3)=A{r})=($B$8="Buy"),E{r},-E{r}))',
             fmt="+0.00%;-0.00%;0.00%")
        calc(ws, f"H{r}",
             f'=IF(F{r}>$B$19+0.000001,"BREACH",IF(F{r}>$B$18+0.000001,"CAUTION","OK"))')
    pass_fail_format(ws, "H23:H29")

    section(ws, "A32:H32", "Open / pending positions (feeds the exposure table)")
    header(ws, 33, 1, ["Pair", "Direction", "Risk %", "Status", "Currency Bought",
                       "Currency Sold", "Active Risk %", "Notes"])
    for r in range(first, last + 1):
        for col in "ABCDH":
            inp(ws, f"{col}{r}", fmt="0.00%" if col == "C" else None)
        ready = f'OR(A{r}="",B{r}="")'
        calc(ws, f"E{r}", f'=IF({ready},"",IF(B{r}="Buy",LEFT(A{r},3),RIGHT(A{r},3)))')
        calc(ws, f"F{r}", f'=IF({ready},"",IF(B{r}="Buy",RIGHT(A{r},3),LEFT(A{r},3)))')
        calc(ws, f"G{r}", f'=IF(OR(D{r}="Open",D{r}="Pending"),N(C{r}),0)', fmt="0.00%")
    for col, val in zip("ABCDH", ["GBPUSD", "Buy", 0.01, "Example", "Sample row: overwrite me"]):
        ws[f"{col}{first}"].value = val
    dropdown(ws, f"A{first}:A{last}", f"={S_BIAS}!$A$7:$A$27")
    dropdown(ws, f"B{first}:B{last}", "Buy,Sell")
    dropdown(ws, f"D{first}:D{last}", "Open,Pending,Closed,Example")
    number_rule(ws, f"C{first}:C{last}", 0, 0.05)

    autofit(ws, {"A": 38, "B": 17, "C": 17, "D": 17, "E": 20, "F": 22, "G": 21, "H": 26})
    ws.freeze_panes = "A5"
    ws.row_breaks.append(Break(id=31))
    page_setup(ws, "H", last)


# ============================================================== Journal_&_SQN
def build_journal(ws):
    f, l = JOURNAL_FIRST, JOURNAL_LAST
    title(ws, "Trade Journal and System Quality",
          "Enter trades oldest first in the yellow columns. Result pips = exit vs entry on the chart "
          "(negative for a loss); spread is deducted for you. Only Status = Closed counts in the "
          "statistics. $ P&L compounds: R × Risk % × equity before the trade.", "U")

    def rng(col):
        return f"{col}{f}:{col}{l}"

    R, U = rng("O"), rng("U")
    top = [
        ("B", "Starting Equity", None, "#,##0.00"),
        ("C", "Closed Trades", f"=COUNT({R})", "0"),
        ("D", "Win Rate", f'=IF(C4=0,"",COUNTIF({R},">0")/C4)', "0.0%"),
        ("E", "Expectancy (R)", f'=IF(C4=0,"",AVERAGE({R}))', "+0.00;-0.00;0.00"),
        ("F", "Std Dev of R", f'=IF(C4<2,"",_xlfn.STDEV.S({R}))', "0.00"),
        ("G", "SQN", f'=IF(C4<2,"",IF(F4=0,"",SQRT(C4)*E4/F4))', "0.00"),
        ("H", "SQN Grade",
         '=IF(G4="","-",IF(G4<1.6,"Poor",IF(G4<2,"Below avg",IF(G4<2.5,"Average",'
         'IF(G4<3,"Good",IF(G4<5,"Excellent",IF(G4<7,"Superb","Exceptional")))))))'
         '&IF(C4<30," (n<30)","")', None),
        ("I", "Wins / Losses", f'=COUNTIF({R},">0")&" / "&COUNTIF({R},"<0")', None),
    ]
    half = "INT($C$4/2)"
    bottom = [
        ("B", "Current Equity", f"=B4+SUM({rng('P')})", "#,##0.00"),
        ("C", "Max Drawdown %", f'=IF(C4=0,"",MAX({rng("S")}))', "0.00%"),
        ("D", "1st-Half Expectancy (R)",
         f'=IF(C4<2,"",AVERAGEIFS({R},{rng("T")},"<="&{half}))', "+0.00;-0.00;0.00"),
        ("E", "2nd-Half Expectancy (R)",
         f'=IF(C4<2,"",AVERAGEIFS({R},{rng("T")},">"&{half}))', "+0.00;-0.00;0.00"),
        ("F", "Change 2nd − 1st (R)", '=IF(C4<2,"",E6-D6)', "+0.00;-0.00;0.00"),
        ("G", "Half Comparison",
         '=IF(C4<2,"-",IF(F6>0.1,"Improving",IF(F6<-0.1,"Decaying","Stable")))', None),
        ("H", "Rule Compliance %",
         f'=IF(C4=0,"",COUNTIFS({rng("E")},"Closed",{U},"PASS")/COUNTIF({rng("E")},"Closed"))',
         "0.0%"),
        ("I", "Avg Win / Avg Loss (R)",
         f'=IF(COUNTIF({R},">0")=0,"-",TEXT(AVERAGEIF({R},">0"),"0.00"))&" / "&'
         f'IF(COUNTIF({R},"<0")=0,"-",TEXT(AVERAGEIF({R},"<0"),"0.00"))', None),
    ]
    for label_row, items in ((3, top), (5, bottom)):
        for col, label, formula, fmt in items:
            put(ws, f"{col}{label_row}", label, bold=True, bg=SECTION_FILL, size=9)
            if formula is not None:
                calc(ws, f"{col}{label_row + 1}", formula, fmt=fmt, bold=True, size=12)
        ws.row_dimensions[label_row].height = 26
    inp(ws, "B4", 10000, fmt="#,##0.00", bold=True, size=12)
    note(ws, "G4", "SQN = SQRT(number of closed trades) × mean R ÷ sample std dev of R. Treat it as "
                   "provisional below 30 trades. Grade bands follow Van Tharp's commonly cited scale. "
                   "Some traders cap N at 100.")
    note(ws, "G6", "Improving or Decaying requires a change of more than 0.10R between halves. "
                   "With an odd trade count the extra trade goes to the second half.")

    header(ws, 8, 1, ["#", "Date", "Pair", "Direction", "Status", "Risk %", "SL pips", "TP pips",
                      "Spread pips", "Result pips", "Entry Gap", "Checklist Done?", "Notes",
                      "Net pips", "R-Multiple", "$ P&L", "Cumulative Equity", "Equity Peak",
                      "Drawdown %", "Closed Seq", "Rule Compliance"])
    spread = f"{POS}$B$12"
    formats = {"B": "yyyy-mm-dd", "F": "0.00%", "G": "0.0", "H": "0.0", "I": "0.0",
               "J": "+0.0;-0.0;0.0", "K": "+0;-0;0"}
    for r in range(f, l + 1):
        put(ws, f"A{r}", r - f + 1)
        for col in "BCDEFGHIJKLM":
            inp(ws, f"{col}{r}", fmt=formats.get(col))
        calc(ws, f"N{r}",
             f'=IF(AND(E{r}="Closed",ISNUMBER(F{r}),ISNUMBER(G{r}),ISNUMBER(J{r})),'
             f'J{r}-IF(ISNUMBER(I{r}),I{r},{spread}),"")', fmt="+0.0;-0.0;0.0")
        calc(ws, f"O{r}",
             f'=IF(N{r}="","",IF(G{r}>0,N{r}/(G{r}+IF({POS}$B$16="Yes",'
             f'IF(ISNUMBER(I{r}),I{r},{spread}),0)),""))', fmt="+0.00;-0.00;0.00")
        calc(ws, f"P{r}", f'=IF(O{r}="","",O{r}*F{r}*($B$4+SUM(P$8:P{r - 1})))',
             fmt="+#,##0.00;-#,##0.00;0.00")
        calc(ws, f"Q{r}", f'=IF(O{r}="","",$B$4+SUM(P${f}:P{r}))', fmt="#,##0.00")
        calc(ws, f"R{r}", f'=IF(O{r}="","",MAX($B$4,MAX(Q${f}:Q{r})))', fmt="#,##0.00")
        calc(ws, f"S{r}", f'=IF(O{r}="","",IF(R{r}>0,(R{r}-Q{r})/R{r},0))', fmt="0.00%")
        calc(ws, f"T{r}", f'=IF(O{r}="","",COUNT(O${f}:O{r}))', fmt="0")
        min_tp, max_risk = f"{POS}$B$15", f"{POS}$B$17"
        min_gap = f"{BIAS}$D$4"
        calc(ws, f"U{r}",
             f'=IF(AND(E{r}<>"Closed",E{r}<>"Open"),"",'
             f'IF(OR(COUNT(F{r},G{r},H{r},K{r})<4,L{r}=""),"INCOMPLETE",'
             f'IF(AND(H{r}>={min_tp},F{r}<={max_risk}+0.000001,ABS(K{r})>={min_gap},L{r}="Yes"),'
             f'"PASS","BREACH:"&IF(H{r}<{min_tp}," TP","")'
             f'&IF(F{r}>{max_risk}+0.000001," RISK","")'
             f'&IF(ABS(K{r})<{min_gap}," GAP","")'
             f'&IF(L{r}<>"Yes"," CHECKLIST",""))))', align=LEFT)

    example = {"B": date(2027, 1, 4), "C": "EURUSD", "D": "Buy", "E": "Example", "F": 0.01,
               "G": 25, "H": 60, "I": 2.0, "J": 60, "K": 7, "L": "Yes",
               "M": "Sample row: overwrite me"}
    for col, val in example.items():
        ws[f"{col}{f}"].value = val

    dropdown(ws, rng("C"), f"={S_BIAS}!$A$7:$A$27")
    dropdown(ws, rng("D"), "Buy,Sell")
    dropdown(ws, rng("E"), "Closed,Open,Example")
    dropdown(ws, rng("L"), "Yes,No")
    number_rule(ws, rng("F"), 0, 0.05)
    number_rule(ws, f"G{f}:I{l}", 0)

    for col in "OP":
        cf(ws, rng(col), f"AND(ISNUMBER({col}{f}),{col}{f}>0)", GREEN, "006100")
        cf(ws, rng(col), f"AND(ISNUMBER({col}{f}),{col}{f}<0)", RED, "9C0006")
    cf(ws, rng("S"), f"AND(ISNUMBER(S{f}),S{f}>=0.1)", RED, "9C0006", True)
    cf(ws, rng("S"), f"AND(ISNUMBER(S{f}),S{f}>=0.05)", AMBER, "9C5700")
    cf(ws, U, f'U{f}="PASS"', GREEN, "006100")
    cf(ws, U, f'LEFT(U{f},6)="BREACH"', RED, "9C0006", True)
    cf(ws, U, f'U{f}="INCOMPLETE"', AMBER, "9C5700")

    autofit(ws, {"A": 5, "B": 17, "C": 16, "D": 17, "E": 17, "F": 15, "G": 16, "H": 19,
                 "I": 17, "J": 12, "K": 10, "L": 16, "M": 28, "N": 10, "O": 12, "P": 12,
                 "Q": 17, "R": 14, "S": 12, "T": 8, "U": 32},
            skip_rows=(1, 2, 3, 4, 5, 6))
    ws.freeze_panes = f"C{f}"
    ws.auto_filter.ref = f"A8:U{l}"
    page_setup(ws, "U", l)
    ws.print_title_rows = "8:8"


# ===================================================== Weekly_Macro_&_Routine
def build_weekly(ws):
    title(ws, "Weekly Macro Tracker and Routine",
          "Edit yellow cells. All times are Philippine Standard Time (PHT / PST, UTC+8). US daylight "
          "saving (14 Mar to 7 Nov 2027) moves US-linked times one hour earlier. Copy this sheet "
          "each week to keep history.", "J")
    put(ws, "A3", "Week of", bold=True, bg=SECTION_FILL)
    inp(ws, "B3", None, fmt="yyyy-mm-dd")

    # --- central banks
    section(ws, "A5:J5", "A. Central bank policy rates and rate path")
    header(ws, 6, 1, ["Currency", "Central Bank", "Policy Rate", "Prior Rate", "Change (bp)",
                      "Rate-Path Bias", "Next Decision", "Notes / guidance"])
    ws.merge_cells("H6:J6")
    banks = ["Federal Reserve", "European Central Bank", "Bank of England", "Bank of Japan",
             "Reserve Bank of Australia", "Bank of Canada", "Reserve Bank of New Zealand"]
    for i, (cur, bank) in enumerate(zip(CURRENCIES, banks)):
        r = 7 + i
        put(ws, f"A{r}", cur, bold=True)
        put(ws, f"B{r}", bank, align=LEFT)
        inp(ws, f"C{r}", fmt="0.00%")
        inp(ws, f"D{r}", fmt="0.00%")
        calc(ws, f"E{r}", f'=IF(COUNT(C{r}:D{r})<2,"",ROUND((C{r}-D{r})*10000,0))',
             fmt="+0;-0;0")
        inp(ws, f"F{r}")
        inp(ws, f"G{r}", fmt="yyyy-mm-dd")
        merged(ws, f"H{r}:J{r}", None, color=BLUE_IN, bg=INPUT_FILL, align=LEFT)
    dropdown(ws, "F7:F13", "Hiking,Hawkish Hold,Neutral Hold,Dovish Hold,Cutting")
    cf(ws, "F7:F13", 'OR(F7="Hiking",F7="Hawkish Hold")', GREEN, "006100")
    cf(ws, "F7:F13", 'OR(F7="Cutting",F7="Dovish Hold")', RED, "9C0006")
    note(ws, "C7", "Enter as a percentage, e.g. 3.75%. For a target range, pick one convention "
                   "(upper bound or midpoint) and keep it.")

    # --- COT
    section(ws, "A16:J16", "B. CFTC Commitments of Traders: net positioning")
    merged(ws, "A17:J17",
           "Releases Wed (positions as of Mon) and Fri (positions as of Wed), 3:30 PM US Eastern, "
           "a T+2 lag. In PHT that is Thu and Sat at 4:30 AM, or 3:30 AM during US daylight saving. "
           "US federal holidays can delay a release. Use one trader category (e.g. Leveraged Funds) "
           "consistently.", italic=True, align=LEFT, size=9)
    ws.row_dimensions[17].height = 30
    note(ws, "A17", "Twice-weekly schedule effective 16 Dec 2026. Check cftc.gov > Market Reports > "
                    "Commitments of Traders > Release Schedule for holiday changes.")
    header(ws, 18, 1, ["Currency", "Contract", "Data As-Of", "Longs", "Shorts", "Net Position",
                       "Prior Net", "Change", "Positioning", "Momentum"])
    contracts = ["ICE U.S. Dollar Index", "CME Euro FX", "CME British Pound",
                 "CME Japanese Yen", "CME Australian Dollar", "CME Canadian Dollar",
                 "CME NZ Dollar"]
    for i, (cur, contract) in enumerate(zip(CURRENCIES, contracts)):
        r = 19 + i
        put(ws, f"A{r}", cur, bold=True)
        put(ws, f"B{r}", contract, align=LEFT)
        inp(ws, f"C{r}", fmt="yyyy-mm-dd")
        for col in "DEG":
            inp(ws, f"{col}{r}", fmt="#,##0;-#,##0;0")
        calc(ws, f"F{r}", f'=IF(COUNT(D{r}:E{r})<2,"",D{r}-E{r})', fmt="+#,##0;-#,##0;0")
        calc(ws, f"H{r}", f'=IF(OR(F{r}="",NOT(ISNUMBER(G{r}))),"",F{r}-G{r})',
             fmt="+#,##0;-#,##0;0")
        calc(ws, f"I{r}", f'=IF(F{r}="","-",IF(F{r}>0,"Net Long",IF(F{r}<0,"Net Short","Flat")))')
        calc(ws, f"J{r}",
             f'=IF(H{r}="","-",IF(F{r}*G{r}<0,"FLIPPED",IF(H{r}>0,"Adding longs / cutting shorts",'
             f'IF(H{r}<0,"Adding shorts / cutting longs","Unchanged"))))')
    cf(ws, "I19:I25", 'I19="Net Long"', GREEN, "006100")
    cf(ws, "I19:I25", 'I19="Net Short"', RED, "9C0006")
    cf(ws, "J19:J25", 'J19="FLIPPED"', AMBER, "9C5700", True)

    # --- calendar
    section(ws, "A28:J28", "C. Tier-1 economic calendar and surprise tracker")
    header(ws, 29, 1, ["Date", "Event", "Currency", "Time (PHT)", "Previous", "Forecast",
                       "Actual", "Higher Is...", "Surprise (A−F)", "Currency Read"])
    for r in range(30, 50):
        inp(ws, f"A{r}", fmt="yyyy-mm-dd")
        inp(ws, f"B{r}", align=LEFT)
        inp(ws, f"C{r}")
        inp(ws, f"D{r}", fmt="hh:mm")
        for col in "EFG":
            inp(ws, f"{col}{r}", fmt="#,##0.0#")
        inp(ws, f"H{r}")
        calc(ws, f"I{r}", f'=IF(COUNT(F{r}:G{r})<2,"",ROUND(G{r}-F{r},4))',
             fmt="+#,##0.0#;-#,##0.0#;0.0")
        calc(ws, f"J{r}",
             f'=IF(OR(I{r}="",C{r}="",H{r}=""),"-",IF(I{r}=0,"In line",'
             f'IF((I{r}>0)=(H{r}="Positive"),C{r}&" bullish surprise",C{r}&" bearish surprise")))')
    for col, val in zip("ABCDEFGH", [None, "EXAMPLE: US Nonfarm Payrolls (k)", "USD", None,
                                     150, 160, 185, "Positive"]):
        ws[f"{col}30"].value = val
    dropdown(ws, "C30:C49", ",".join(CURRENCIES))
    dropdown(ws, "H30:H49", "Positive,Negative")
    note(ws, "H29", "Positive: a higher number supports the currency (GDP, payrolls, CPI in most "
                    "regimes). Negative: a higher number hurts it (unemployment rate, claims).")
    note(ws, "B30", "Illustrative numbers only, not real data. Overwrite this row.")
    cf(ws, "J30:J49", 'ISNUMBER(SEARCH("bullish",J30))', GREEN, "006100")
    cf(ws, "J30:J49", 'ISNUMBER(SEARCH("bearish",J30))', RED, "9C0006")

    # --- checklists
    def tick_box(ref):
        inp(ws, ref, "☐", size=14)

    section(ws, "A52:J52", "D. Sunday weekly checklist (click a box, choose ☑)")
    header(ws, 53, 1, ["#", "Task"])
    ws.merge_cells("B53:H53")
    header(ws, 53, 9, ["Done", "Comment"])
    weekly_tasks = [
        "Archive last week: save a copy, then clear bias, calendar and checklist entries",
        "Journal review: expectancy, SQN, drawdown and every rule breach",
        "Update all 7 policy rates, rate-path bias and next decision dates",
        "Record the latest COT report (Friday release, out Saturday PHT) and note any flips",
        "List the week's Tier-1 events with PHT times and forecasts",
        "Rate D1 bias for all 21 pairs, then H4 and H1",
        "Review currency scores and 4-of-6 flags",
        "Shortlist pairs with Gap ≥ 5 (priority ≥ 8); drop rejected matchups",
        "Mark structural levels, SL and TP zones on the shortlist",
        "Confirm open positions and currency exposure are up to date",
    ]
    for i, task in enumerate(weekly_tasks):
        r = 54 + i
        put(ws, f"A{r}", i + 1)
        merged(ws, f"B{r}:H{r}", task, align=LEFT)
        tick_box(f"I{r}")
        inp(ws, f"J{r}", align=LEFT)
        ws.row_dimensions[r].height = 22
    last_w = 54 + len(weekly_tasks) - 1
    dropdown(ws, f"I54:I{last_w}", "☐,☑")
    merged(ws, f"A{last_w + 1}:H{last_w + 1}", "Weekly completion", bold=True, align=LEFT)
    calc(ws, f"I{last_w + 1}", f'=COUNTIF(I54:I{last_w},"☑")/{len(weekly_tasks)}',
         fmt="0%", bold=True)
    cf(ws, f"I54:I{last_w}", 'I54="☑"', GREEN, "006100", True)

    start = last_w + 4
    section(ws, f"A{start}:J{start}", "E. Daily checklist, PHT (click a box, choose ☑)")
    header(ws, start + 1, 1, ["#", "Task"])
    ws.merge_cells(f"B{start + 1}:E{start + 1}")
    header(ws, start + 1, 6, ["Mon", "Tue", "Wed", "Thu", "Fri"])
    daily_tasks = [
        "After NY close (6 AM; 5 AM US DST): review D1 candles, update D1 bias",
        "Thu morning: record Wednesday COT release (Fri release goes in the Sunday review)",
        "Check today's Tier-1 events and note no-trade windows",
        "Before London (about 4 PM; 3 PM UK summer): update H4 and H1 bias",
        "Confirm matchup Gap ≥ 5, no rejection, timeframes reviewed",
        "Enter ADR and pips traveled; confirm TP ≥ 50 and ADR PASS",
        "Size the trade; confirm currency exposure within cap and verdict is GO",
        "Before NY data (9:30 PM; 8:30 PM US DST): manage risk on open trades",
        "Record Actual vs Forecast for released events",
        "Log closed trades and update open positions",
    ]
    first_d = start + 2
    for i, task in enumerate(daily_tasks):
        r = first_d + i
        put(ws, f"A{r}", i + 1)
        merged(ws, f"B{r}:E{r}", task, align=LEFT)
        for col in "FGHIJ":
            tick_box(f"{col}{r}")
        ws.row_dimensions[r].height = 27
    last_d = first_d + len(daily_tasks) - 1
    total = last_d + 1
    merged(ws, f"A{total}:E{total}", "Daily completion", bold=True, align=LEFT)
    for col in "FGHIJ":
        # Thursday-only COT task (row 2 of the list) is not required on other days
        if col == "I":
            formula = f'=COUNTIF({col}{first_d}:{col}{last_d},"☑")/{len(daily_tasks)}'
        else:
            formula = f'=COUNTIF({col}{first_d}:{col}{last_d},"☑")/{len(daily_tasks) - 1}'
            ws[f"{col}{first_d + 1}"].value = "n/a"
            ws[f"{col}{first_d + 1}"].font = Font(name=FONT, size=9, color="808080")
            ws[f"{col}{first_d + 1}"].fill = CALC_FILL
        calc(ws, f"{col}{total}", formula, fmt="0%", bold=True)
    for col in "FGHIJ":
        skip = first_d + 1 if col != "I" else None
        boxes = [f"{col}{r}" for r in range(first_d, last_d + 1) if r != skip]
        dv_cells = DataValidation(type="list", formula1='"☐,☑"', allow_blank=True)
        ws.add_data_validation(dv_cells)
        for ref in boxes:
            dv_cells.add(ref)
    cf(ws, f"F{first_d}:J{last_d}", f'F{first_d}="☑"', GREEN, "006100", True)

    autofit(ws, {"A": 12, "B": 34, "C": 14, "D": 14, "E": 12, "F": 16, "G": 14,
                 "H": 14, "I": 15, "J": 28}, maximum=36)
    ws.freeze_panes = "A4"
    page_setup(ws, "J", total)
    # print: separate pages for macro, calendar, weekly and daily checklists
    for row in (27, 51, start - 1):
        ws.row_breaks.append(Break(id=row))


def build(path=OUTPUT_FILE):
    wb = Workbook()
    ws = wb.active
    ws.title = S_BIAS
    build_bias(ws)
    build_position(wb.create_sheet(S_POS))
    build_journal(wb.create_sheet(S_JRN))
    build_weekly(wb.create_sheet(S_WK))
    wb.calculation.fullCalcOnLoad = True
    wb.save(path)
    return path


if __name__ == "__main__":
    out = build(sys.argv[1] if len(sys.argv) > 1 else OUTPUT_FILE)
    print(f"Created {out}")
