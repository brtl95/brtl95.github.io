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

    /** Shared AutoTable style block — identical to the original tool's output. */
    function tableStyles() {
        return {
            styles: { fontSize: P.BODY_FONT_SIZE, cellPadding: P.CELL_PADDING_IN },
            headStyles: {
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
    function renderFileSection(doc, assetHead, assetBody, tranHead, tranRows) {
        let y = P.TOP_MARGIN_IN;

        doc.setFontSize(P.TITLE_FONT_SIZE).setFont(undefined, 'normal');
        doc.text('Asset Summary', P.SIDE_MARGIN_IN, y);
        y += P.TITLE_GAP_IN;
        doc.autoTable({ startY: y, head: [assetHead], body: assetBody, ...tableStyles() });

        y = doc.lastAutoTable.finalY + P.SECTION_GAP_IN;
        doc.setFontSize(P.TITLE_FONT_SIZE).setFont(undefined, 'normal');
        doc.text('Proof of Deposit Transactions', P.SIDE_MARGIN_IN, y);
        y += P.TITLE_GAP_IN;
        doc.autoTable({ startY: y, head: [tranHead], body: tranRows, ...tableStyles() });

        return doc.lastAutoTable.finalY;
    }

    /** True when the first `n` rows provably fit on a single page. */
    function fitsOnOnePage(assetHead, assetBody, tranHead, allRows, n) {
        const probe = newDoc();
        const finalY = renderFileSection(probe, assetHead, assetBody, tranHead, allRows.slice(0, n));
        return probe.getNumberOfPages() === 1 && finalY <= USABLE_BOTTOM;
    }

    /**
     * Largest row count that fits on one page.
     * @returns {{ rows: number, forced: boolean }} `forced` is true in the
     * degenerate case where even a single row overflows (giant asset table) —
     * one row is still emitted, matching the original tool's minimum.
     */
    function maxRowsThatFit(assetHead, assetBody, tranHead, allRows) {
        const total = allRows.length;
        if (total === 0) return { rows: 0, forced: false };
        if (fitsOnOnePage(assetHead, assetBody, tranHead, allRows, total)) {
            return { rows: total, forced: false };
        }
        if (!fitsOnOnePage(assetHead, assetBody, tranHead, allRows, 1)) {
            return { rows: 1, forced: true };
        }

        // Binary search the largest n in [1, total-1] that fits. The loop
        // exits with `best` having been directly verified by a probe render.
        let lo = 1, hi = total - 1, best = 1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (fitsOnOnePage(assetHead, assetBody, tranHead, allRows, mid)) {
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
            printed: [],
            trimmed: [],
        };

        for (const fileIndex of Object.keys(groups)) {
            if (!isFirstFile) doc.addPage();
            isFirstFile = false;

            const asset = files[fileIndex].asset;
            const transactions = groups[fileIndex];

            const assetHead = asset.headers;
            const assetBody = asset.data.map((row) => assetHead.map((col) => String(row[col] ?? '')));

            // Resolve which POD columns exist in this file's transaction sheet
            // (header spellings can vary between report versions).
            const sheetHeaders = transactions[0]._headers;
            const colMap = {};
            config.REQUIRED_POD_COLS.forEach((req) => {
                const actual = utils.findColumn(sheetHeaders, req);
                if (actual) colMap[req] = actual;
            });
            const tranHead = config.REQUIRED_POD_COLS.filter((c) => colMap[c]);
            const allRows = transactions.map((row) =>
                tranHead.map((col) => {
                    let value = row[colMap[col]] ?? '';
                    if (col.toLowerCase() === 'date') value = utils.formatDateUS(value);
                    return String(value);
                })
            );

            const fit = maxRowsThatFit(assetHead, assetBody, tranHead, allRows);
            renderFileSection(doc, assetHead, assetBody, tranHead, allRows.slice(0, fit.rows));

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

    POD.pdf = Object.freeze({ buildPodDocument, mergeAgreementWithPOD });
})(window.POD = window.POD || {});
