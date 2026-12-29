/**
 * POD Generator — PDF construction.
 *
 * Layout per source file (one landscape-letter page each):
 *
 *   Asset Summary            ← 14pt title
 *   [asset summary table]
 *   Proof of Deposit Transactions
 *   [transaction table, largest deposits first]
 *
 * THE ONE-PAGE GUARANTEE
 * ----------------------
 * The original tool estimated row heights with fixed constants
 * (0.155in/row). Long Plaid descriptions (100+ chars) *wrap* inside
 * jsPDF-AutoTable cells, so real rows could be taller than the estimate and
 * spill onto a second page — silently breaking the "one page per source
 * file" requirement for UCC packages.
 *
 * This version measures instead of estimating: candidate row counts are
 * rendered into throwaway documents and the largest count that PROVABLY fits
 * on one page wins (binary search, each probe is an exact render). The final
 * render uses the identical code path, so what was measured is what ships.
 * Full description text is preserved — rows wrap, they are never truncated.
 *
 * MERGE FIX vs ORIGINAL
 * ---------------------
 * The original merged only POD page 1 into the agreement package; multi-file
 * PODs (one page per source file) silently lost pages 2+. This version copies
 * every POD page.
 */
(function (POD) {
    'use strict';

    const { config, utils } = POD;
    const P = config.PDF;

    /** Lowest y (inches) content may reach and still be on-page. */
    const USABLE_BOTTOM = P.PAGE_HEIGHT_IN - P.BOTTOM_MARGIN_IN;

    function newDoc() {
        const { jsPDF } = window.jspdf;
        return new jsPDF({ orientation: P.ORIENTATION, unit: P.UNIT, format: P.FORMAT });
    }

    // -----------------------------------------------------------------
    // Fonts
    // -----------------------------------------------------------------
    // Helvetica is used whenever it can encode the text. One character
    // outside its set makes jsPDF garble the whole string, so those tables
    // switch to an embedded font instead.
    const UNICODE_FONT = 'DejaVuSans';
    const HELVETICA_EXTRAS = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';

    const helveticaCanEncode = (ch) => {
        const code = ch.codePointAt(0);
        return code < 0x7f || (code >= 0xa0 && code <= 0xff) || HELVETICA_EXTRAS.includes(ch);
    };

    /** Returns `(ch) => boolean` for the embedded font, built on first use. */
    let unicodeCanEncode = null;
    function getUnicodeCoverage() {
        if (!unicodeCanEncode) {
            const doc = newDoc();
            useUnicodeFont(doc);
            const { metadata } = doc.getFont();
            // jsPDF writes 16-bit characters only, so emoji are never covered.
            unicodeCanEncode = (ch) => ch.length === 1 && metadata.characterToGlyph(ch.charCodeAt(0)) > 0;
        }
        return unicodeCanEncode;
    }

    function useUnicodeFont(doc) {
        if (!doc.existsFileInVFS(`${UNICODE_FONT}.ttf`)) {
            doc.addFileToVFS(`${UNICODE_FONT}.ttf`, window.POD_UNICODE_FONT);
            doc.addFont(`${UNICODE_FONT}.ttf`, UNICODE_FONT, 'normal');
        }
        doc.setFont(UNICODE_FONT, 'normal');
    }

    /**
     * Choose the font for a set of table rows and make every cell printable.
     * @returns {{ font: string, tables: string[][][], replaced: number[][] }}
     *          `replaced` counts the characters printed as "?", per table row.
     */
    function prepareText(rawTables) {
        // The embedded font has no tab, and jsPDF stops printing at one.
        const tables = rawTables.map((rows) => rows.map((row) => row.map((text) => text.replace(/\t/g, ' '))));
        const isBreak = (ch) => ch === '\n' || ch === '\r';
        const every = (test) => tables.every((rows) => rows.every((row) => row.every((text) => [...text].every(test))));
        if (every((ch) => isBreak(ch) || helveticaCanEncode(ch))) {
            return { font: 'helvetica', tables, replaced: tables.map((rows) => rows.map(() => 0)) };
        }

        const canEncode = getUnicodeCoverage();
        let count = 0;
        const clean = (text) =>
            [...text.normalize('NFC')]
                .map((ch) => {
                    if (isBreak(ch) || canEncode(ch)) return ch;
                    count++;
                    return '?';
                })
                .join('');
        const replaced = tables.map(() => []);
        const cleaned = tables.map((rows, t) =>
            rows.map((row) => {
                count = 0;
                const cells = row.map(clean);
                replaced[t].push(count);
                return cells;
            })
        );
        return { font: UNICODE_FONT, tables: cleaned, replaced };
    }

    /** Hebrew, Arabic and related scripts, which jsPDF draws left to right. */
    const hasRightToLeft = (rows) => rows.some((row) => row.some((text) => /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/.test(text)));

    /** Shared AutoTable style block — sizes match the original tool's output. */
    function tableStyles(font) {
        return {
            styles: { font, fontSize: P.BODY_FONT_SIZE, cellPadding: P.CELL_PADDING_IN },
            headStyles: {
                font: 'helvetica',
                fillColor: P.HEAD_FILL_RGB,
                fontSize: P.HEAD_FONT_SIZE,
                fontStyle: 'bold',
                halign: 'center',
            },
            margin: { left: P.SIDE_MARGIN_IN, right: P.SIDE_MARGIN_IN },
        };
    }

    /**
     * Draw one file's full section (titles + both tables) onto the CURRENT
     * page of `doc`, and return the y position after the last table.
     * The measurement probes and the final render both go through this one
     * function, which is what makes the measured fit exact.
     */
    function renderFileSection(doc, section, rowCount) {
        const { font, assetHead, assetBody, tranHead, tranRows } = section;
        // Only free text may wrap: a split date, mask or amount is misreadable.
        const columnStyles = {};
        tranHead.forEach((col, i) => {
            if (config.UNBROKEN_POD_COLS.includes(col)) columnStyles[i] = { cellWidth: 'wrap' };
        });
        let y = P.TOP_MARGIN_IN;

        if (font === UNICODE_FONT) useUnicodeFont(doc);
        doc.setFontSize(P.TITLE_FONT_SIZE).setFont('helvetica', 'normal');
        doc.text('Asset Summary', P.SIDE_MARGIN_IN, y);
        y += P.TITLE_GAP_IN;
        doc.autoTable({ startY: y, head: [assetHead], body: assetBody, ...tableStyles(font) });

        y = doc.lastAutoTable.finalY + P.SECTION_GAP_IN;
        doc.setFontSize(P.TITLE_FONT_SIZE).setFont('helvetica', 'normal');
        doc.text('Proof of Deposit Transactions', P.SIDE_MARGIN_IN, y);
        y += P.TITLE_GAP_IN;
        doc.autoTable({ startY: y, head: [tranHead], body: tranRows.slice(0, rowCount), columnStyles, ...tableStyles(font) });

        return doc.lastAutoTable.finalY;
    }

    /** True when the first `n` rows provably fit on a single page. */
    function fitsOnOnePage(section, n) {
        const probe = newDoc();
        const finalY = renderFileSection(probe, section, n);
        return probe.getNumberOfPages() === 1 && finalY <= USABLE_BOTTOM;
    }

    /**
     * Largest row count that fits on one page.
     * @returns {{ rows: number, forced: boolean }} `forced` is true in the
     * degenerate case where even a single row overflows (giant asset table) —
     * one row is still emitted, matching the original tool's minimum.
     */
    function maxRowsThatFit(section) {
        const total = section.tranRows.length;
        if (total === 0) return { rows: 0, forced: false };
        if (fitsOnOnePage(section, total)) {
            return { rows: total, forced: false };
        }
        if (!fitsOnOnePage(section, 1)) {
            return { rows: 1, forced: true };
        }

        // Binary search the largest n in [1, total-1] that fits. The loop
        // exits with `best` having been directly verified by a probe render.
        let lo = 1, hi = total - 1, best = 1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (fitsOnOnePage(section, mid)) {
                best = mid;
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }
        return { rows: best, forced: false };
    }

    /**
     * Build the POD document for keyword matches grouped by source file.
     *
     * @param {Object} groups   { fileIndex: deposits[] } — each group already
     *                          sorted high → low (largest deposits survive
     *                          the one-page trim).
     * @param {Array}  files    POD.state.data.files (asset data per index).
     * @returns {{ doc, stats: { totalIncluded, totalTrimmed, pages, forcedFiles,
     *          omittedAccounts, replacedCharacters, rightToLeft,
     *          printed: Array, trimmed: Array } }} `printed` holds the deposits
     *          that actually landed in the PDF and `trimmed` those omitted by
     *          the one-page limit — the caller hides only the printed ones.
     */
    function buildPodDocument(groups, files) {
        const doc = newDoc();
        let isFirstFile = true;
        const stats = {
            totalIncluded: 0,
            totalTrimmed: 0,
            pages: 0,
            forcedFiles: 0,
            omittedAccounts: 0,
            replacedCharacters: 0,
            rightToLeft: false,
            printed: [],
            trimmed: [],
        };

        for (const fileIndex of Object.keys(groups)) {
            if (!isFirstFile) doc.addPage();
            isFirstFile = false;

            const asset = files[fileIndex].asset;
            const transactions = groups[fileIndex];

            const assetHead = asset.headers;
            const maskCol = utils.findColumn(assetHead, 'Account Mask');
            const assetRows = (rows) => rows.map((row) => assetHead.map((col) => String(row[col] ?? '')));

            // Date, account and amount come from the parsed deposit; the other
            // columns are looked up per row, as header spellings can vary.
            const derived = {
                Date: (row) => utils.formatDateUS(row._dateRaw),
                'Account Mask': (row) => row._mask,
                Amount: (row) =>
                    row._currency
                        ? utils.formatCurrency(row._Amount_Numeric, row._currency)
                        : row._Amount_Numeric.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
            };
            const tranHead = config.REQUIRED_POD_COLS.filter(
                (col) => derived[col] || transactions.some((row) => utils.findColumn(row._headers, col))
            );
            const allRows = transactions.map((row) =>
                tranHead.map((col) =>
                    derived[col] ? derived[col](row) : String(row[utils.findColumn(row._headers, col)] ?? '')
                )
            );

            const makeSection = (accounts) => {
                const text = prepareText([assetRows(accounts), allRows]);
                const [assetBody, tranRows] = text.tables;
                return { font: text.font, replaced: text.replaced, assetHead, assetBody, tranHead, tranRows };
            };
            let section = makeSection(asset.data);
            let fit = maxRowsThatFit(section);
            if (fit.forced) {
                // The account list alone fills the page: keep the accounts
                // these deposits belong to, and report the rest as left out.
                const used = new Set(transactions.map((row) => row._mask));
                const accounts = asset.data.filter((row) => used.has(row[maskCol]));
                section = makeSection(accounts);
                fit = maxRowsThatFit(section);
                stats.omittedAccounts += asset.data.length - accounts.length;
            }
            renderFileSection(doc, section, fit.rows);
            const [assetReplaced, tranReplaced] = section.replaced;
            stats.replacedCharacters += [...assetReplaced, ...tranReplaced.slice(0, fit.rows)].reduce((sum, n) => sum + n, 0);
            if (hasRightToLeft([...section.assetBody, ...section.tranRows.slice(0, fit.rows)])) stats.rightToLeft = true;

            // `transactions` and `allRows` share an index, so the row split
            // maps straight back to the deposit objects.
            stats.printed.push(...transactions.slice(0, fit.rows));
            stats.trimmed.push(...transactions.slice(fit.rows));

            stats.totalIncluded += fit.rows;
            stats.totalTrimmed += allRows.length - fit.rows;
            if (fit.forced) stats.forcedFiles++;
        }

        stats.pages = doc.getNumberOfPages();
        return { doc, stats };
    }

    /**
     * Merge the agreement (all pages) followed by the POD (ALL pages — see
     * merge fix note above) into a fresh document.
     * @returns {Promise<Uint8Array>}
     */
    async function mergeAgreementWithPOD(agreementBuffer, podBytes) {
        const { PDFDocument } = PDFLib;

        const agreementDoc = await PDFDocument.load(agreementBuffer);
        const podDoc = await PDFDocument.load(podBytes);
        const merged = await PDFDocument.create();

        const agreementPages = await merged.copyPages(agreementDoc, agreementDoc.getPageIndices());
        agreementPages.forEach((page) => merged.addPage(page));

        const podPages = await merged.copyPages(podDoc, podDoc.getPageIndices());
        podPages.forEach((page) => merged.addPage(page));

        return merged.save();
    }

    /**
     * Prove an agreement can be merged later, by opening it now.
     * @throws {Error} with a message fit for the user.
     */
    async function checkAgreement(buffer) {
        let doc;
        try {
            doc = await PDFLib.PDFDocument.load(buffer);
            await (await PDFLib.PDFDocument.create()).copyPages(doc, doc.getPageIndices());
        } catch (error) {
            throw new Error(
                /encrypted/i.test(error.message)
                    ? 'is password-protected or locked. Save an unlocked copy and select that.'
                    : 'is damaged or not a readable PDF.'
            );
        }
        if (doc.getPageCount() === 0) throw new Error('has no pages.');
    }

    POD.pdf = Object.freeze({ buildPodDocument, checkAgreement, mergeAgreementWithPOD });
})(window.POD = window.POD || {});
