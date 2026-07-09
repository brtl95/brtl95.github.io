# POD Generator v2.0

Client-side **Proof of Deposit (POD) PDF generator** for UCC filing packages. Analyzes Plaid asset-report Excel files, surfaces account metadata, and produces strictly one-page-per-source-file POD PDFs — optionally merged behind a redacted agreement package.

Everything runs **locally in the browser**. Spreadsheet data never leaves the machine; internet is required only to load the CDN libraries.

---

## Quick start

**Option A — double-click:** Open `index.html` in any modern browser (Chrome/Edge/Firefox). No server needed.

**Option B — static hosting:** Upload the folder as-is to GitHub Pages, Netlify, an internal file share, etc.

**Option C — single-file build:** Run `node build-singlefile.js` to produce `dist/pod-generator.html` — the entire app inlined into one HTML file, convenient for emailing or dropping on a shared drive.

## Workflow

1. **Source Files** — drag & drop one or more Plaid report `.xlsx` files, enter the client identifier (used in PDF filenames), and optionally attach the agreement PDF (concatenated UCC1 ACK + redacted agreement + UCC3 if applicable).
2. **Account Summary** — verify institution, account mask, holder names, address, and email for every uploaded report at a glance.
3. **Detected Deposits** — every positive transaction across all files, sorted high → low. Toggle between:
   - **Filtered** — the active working list (default; excludes processed deposits)
   - **Original** — read-only audit view of *all* deposits, with processed rows badged by the keyword that captured them
4. **Generate POD PDFs** — type a keyword (e.g. `SQUARE`); matching descriptions produce `CLIENT_KEYWORD_POD_n.pdf` (+ `..._AGREEMENT_POD_n.pdf` when an agreement is loaded). **After generation, matching deposits are hidden from the active list** so the team never re-reviews processed transactions. Restore any keyword via its chip.

## Project structure

```
pod-generator/
├── index.html            UI structure (Tailwind utility classes)
├── css/custom.css        Scrollbars, animations, hidden-input helper
├── js/
│   ├── config.js         All constants (sheet names, columns, PDF metrics)
│   ├── utils.js          Escaping, date/currency formatting, downloads
│   ├── state.js          App state + hide/restore mechanic
│   ├── excel-parser.js   Plaid workbook parsing & validation
│   ├── pdf-generator.js  POD building (1-page guarantee) + agreement merge
│   ├── ui.js             All DOM rendering
│   └── main.js           Event wiring / orchestration
└── build-singlefile.js   Optional: bundle everything into one HTML file
```

Modules are classic scripts exposing a `window.POD` namespace — deliberately **not** ES modules, so the app works from `file://` double-click *and* hosted, with no build step.

## Technical notes

### The one-page guarantee
The original tool estimated transaction-table row heights with fixed constants; long Plaid descriptions (100+ chars) **wrap** in the PDF, so real rows could exceed the estimate and spill onto a second page. v2 **measures instead of estimating**: candidate row counts are rendered into throwaway documents, and a binary search finds the largest count that *provably* fits on one page. The final render reuses the identical code path, so the measurement is exact. Full description text is preserved (wrapped, never truncated). Lower-value deposits are omitted first — each group is sorted largest-first before trimming.

### PDF output parity
Table fonts, padding, header fill color, column sets, and file naming match the original tool, so generated PODs look the same as before (modulo the fixes below).

### Fixes vs. the original
| # | Issue in original | Fix |
|---|---|---|
| 1 | Agreement merge copied only POD **page 1** — multi-file PODs silently lost pages 2+ | All POD pages merged (`getPageIndices()`) |
| 2 | Fixed row-height estimate → wrapped descriptions could overflow the "one page" constraint | Measured fit (see above) |
| 3 | ISO date strings parsed as UTC → displayed the *previous day* in US timezones | Local-time parsing |
| 4 | Re-clicking **Process** accumulated duplicate internal file entries | Stores reset at the start of every parse |
| 5 | Spreadsheet cell values & keywords injected into HTML unescaped (XSS surface from crafted files) | Escaped everywhere |
| 6 | Error toasts were wiped instantly by the automatic reset | Reset first, then report |

### Intentional behaviors kept from the original
- The **agreement PDF survives resets** — selecting new Excel files keeps the loaded agreement so one agreement can serve multiple batches.
- Minimum **one transaction row** is always emitted per file section, even in the degenerate case of an enormous Asset Summary (the UI warns when this happens).
- `Name` column: Plaid's "Name" is a cleaned duplicate of "Original description" — the UI shows only **Original description** (the column keyword search matches). The PDF still contains both columns.

### Hide mechanic semantics
- Hiding happens **only after a successful PDF generation**, and applies to exactly the deposits matched by that keyword at that moment.
- The **Original** view is strictly visual auditing. Attempting to generate from it auto-switches back to Filtered (with a notice) — generation always pulls from the active list.
- Hide state is **session-only** by design: reloading the page requires re-uploading files anyway.

## Dependencies (CDN, pinned)

| Library | Version | Role |
|---|---|---|
| SheetJS (xlsx) | 0.18.5 | Excel parsing |
| jsPDF | 2.5.1 | PDF document creation |
| jsPDF-AutoTable | 3.5.31 | PDF tables |
| pdf-lib | 1.17.1 | Agreement + POD merging |
| Tailwind CSS | Play CDN | Styling |

> The Tailwind Play CDN logs a "not for production" console notice — expected and harmless for an internal tool. For a fully offline build, download the five CDN files locally and point the `<script>`/`<link>` tags at them.
