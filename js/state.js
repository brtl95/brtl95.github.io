/**
 * POD Generator — application state.
 *
 * Single source of truth for parsed data, the hide/processed mechanic, and
 * the table view mode. UI modules read from `POD.state.data`; mutation goes
 * through the functions exposed here.
 */
(function (POD) {
    'use strict';

    const data = {
        /** Per-file parse results: [{ fileName, asset: { headers, data } }]. */
        files: [],
        /**
         * Every positive transaction across all files, sorted high → low.
         * Rows carry parser-added metadata (`_uid`, `_desc`, `_hidden`, …).
         */
        deposits: [],
        /** Client identifier used for PDF naming. */
        clientName: '',
        /**
         * Uploaded agreement PDF. Deliberately survives dataset resets so one
         * agreement can be reused across batches (original tool behavior).
         */
        agreement: { bytes: null, name: '' },
        /** Sequence number appended to generated PDF filenames. */
        pdfCounter: 1,
        /** Keywords already turned into PODs: [{ keyword, count }]. */
        processedKeywords: [],
        /** 'filtered' = active working list · 'original' = read-only audit view. */
        viewMode: 'filtered',
    };

    /** Clear parsed data and processing history (before a re-parse). */
    function resetData() {
        data.files = [];
        data.deposits = [];
        data.processedKeywords = [];
        data.viewMode = 'filtered';
    }

    /** Full reset for a new batch of files. Keeps the agreement (by design). */
    function resetAll() {
        resetData();
        data.clientName = '';
        data.pdfCounter = 1;
    }

    /** Deposits still in the active working list. */
    const activeDeposits = () => data.deposits.filter((d) => !d._hidden);

    /** Deposits hidden by previous POD generations. */
    const hiddenDeposits = () => data.deposits.filter((d) => d._hidden);

    /** Active deposits whose description contains the keyword (case-insensitive). */
    function matchActive(keyword) {
        const needle = String(keyword).toLowerCase();
        return activeDeposits().filter((d) => d._descLower.includes(needle));
    }

    /** Hidden deposits that would have matched — powers "already processed" hints. */
    function matchHidden(keyword) {
        const needle = String(keyword).toLowerCase();
        return hiddenDeposits().filter((d) => d._descLower.includes(needle));
    }

    /**
     * Mark deposits as processed under a keyword (called only after a POD was
     * successfully generated). Chip counts merge when a keyword repeats.
     */
    function hideDeposits(deposits, keyword) {
        deposits.forEach((d) => {
            d._hidden = true;
            d._hiddenBy = keyword;
        });
        const existing = data.processedKeywords.find(
            (p) => p.keyword.toLowerCase() === keyword.toLowerCase()
        );
        if (existing) existing.count += deposits.length;
        else data.processedKeywords.push({ keyword, count: deposits.length });
    }

    /**
     * Undo a processed keyword: un-hide everything it hid and remove its chip.
     * Returns the number of deposits restored.
     */
    function restoreKeyword(keyword) {
        const needle = String(keyword).toLowerCase();
        let restored = 0;
        data.deposits.forEach((d) => {
            if (d._hidden && d._hiddenBy && d._hiddenBy.toLowerCase() === needle) {
                d._hidden = false;
                d._hiddenBy = null;
                restored++;
            }
        });
        data.processedKeywords = data.processedKeywords.filter(
            (p) => p.keyword.toLowerCase() !== needle
        );
        return restored;
    }

    POD.state = Object.freeze({
        data,
        resetData,
        resetAll,
        activeDeposits,
        hiddenDeposits,
        matchActive,
        matchHidden,
        hideDeposits,
        restoreKeyword,
    });
})(window.POD = window.POD || {});
