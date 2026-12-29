/**
 * POD Generator — application state.
 *
 * Single source of truth for parsed data, the hide/processed mechanic, and
 * the table view controls. UI modules read from `POD.state.data`; mutation
 * goes through the functions exposed here.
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
        /** Everything the parser skipped or could not read, as sentences. */
        warnings: [],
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
        /** Free-text table filter (audit convenience; does not affect PODs). */
        tableQuery: '',
        /** Table sort: column key + direction. */
        sort: { key: 'amount', dir: 'desc' },
        /** Deposits below this amount are held out of the active list (0 = off). */
        minAmount: 0,
    };

    /**
     * Clear parsed data and processing history (before a re-parse). The search
     * and minimum-amount filters stay, because their boxes still show them.
     */
    function resetData() {
        data.files = [];
        data.deposits = [];
        data.processedKeywords = [];
        data.warnings = [];
        data.viewMode = 'filtered';
        data.sort = { key: 'amount', dir: 'desc' };
    }

    /** Full reset for a new batch of files. Keeps the agreement (by design). */
    function resetAll() {
        resetData();
        data.tableQuery = '';
        data.minAmount = 0;
        data.clientName = '';
        data.pdfCounter = 1;
    }

    /** True when a deposit is held out by the minimum-amount threshold. */
    const belowThreshold = (d) => data.minAmount > 0 && d._Amount_Numeric < data.minAmount;

    /**
     * Deposits in the active working list: not processed, not manually
     * excluded, and at or above the amount threshold.
     */
    const activeDeposits = () => data.deposits.filter((d) => !d._hidden && !belowThreshold(d));

    /** True when the user set a deposit aside by hand, without a POD. */
    const isExcluded = (d) => d._hidden && d._hiddenBy === POD.config.MANUAL_EXCLUDE_LABEL;

    /** Deposits removed from the active list by processing or exclusion. */
    const hiddenDeposits = () => data.deposits.filter((d) => d._hidden);

    /**
     * Split a keyword input into individual terms. Comma-separated input
     * ("square, stripe") lets grouped merchants go into one POD.
     */
    function parseKeywords(input) {
        return String(input)
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean);
    }

    /** True when a deposit's description contains any of the given terms. */
    const matchesAny = (deposit, terms) =>
        terms.some((t) => deposit._descLower.includes(t.toLowerCase()));

    /** Active deposits matching any term in the keyword input. */
    function matchActive(keywordInput) {
        const terms = parseKeywords(keywordInput);
        if (terms.length === 0) return [];
        return activeDeposits().filter((d) => matchesAny(d, terms));
    }

    /** How many matching deposits are not active, by reason. */
    function countInactive(keywordInput) {
        const terms = parseKeywords(keywordInput);
        const matches = terms.length === 0 ? [] : data.deposits.filter((d) => matchesAny(d, terms));
        return {
            processed: matches.filter((d) => d._hidden && !isExcluded(d)).length,
            excluded: matches.filter(isExcluded).length,
            belowMin: matches.filter((d) => !d._hidden && belowThreshold(d)).length,
        };
    }

    /** Total of a deposit list, e.g. "$100.00 + CA$20.00" for two currencies. */
    function formatTotal(deposits) {
        const totals = new Map();
        deposits.forEach((d) => {
            const currency = (d._currency || 'USD').toUpperCase();
            totals.set(currency, (totals.get(currency) || 0) + d._Amount_Numeric);
        });
        return [...totals].map(([currency, sum]) => POD.utils.formatCurrency(sum, currency)).join(' + ');
    }

    /** Record (or merge) a processed-keyword chip. */
    function recordKeyword(keyword, count) {
        const existing = data.processedKeywords.find(
            (p) => p.keyword.toLowerCase() === keyword.toLowerCase()
        );
        if (existing) existing.count += count;
        else data.processedKeywords.push({ keyword, count });
    }

    /**
     * Mark deposits as processed under a keyword. Called only after a POD was
     * successfully generated, and ONLY with the deposits that actually printed
     * — rows trimmed by the one-page limit stay in the active list so they can
     * be captured by a follow-up POD (they never appeared in any filing).
     */
    function hideDeposits(deposits, keyword) {
        deposits.forEach((d) => {
            d._hidden = true;
            d._hiddenBy = keyword;
            d._trimmed = false;
        });
        recordKeyword(keyword, deposits.length);
    }

    /**
     * Flag deposits that matched a keyword but were trimmed from the PDF by
     * the one-page limit. They remain ACTIVE — this only labels them so the
     * omission is visible in the audit view.
     */
    function markTrimmed(deposits, keyword) {
        deposits.forEach((d) => {
            d._trimmed = true;
            d._trimmedBy = keyword;
        });
    }

    /** Manually set aside a single deposit without inventing a keyword. */
    function excludeDeposit(uid) {
        const deposit = data.deposits.find((d) => d._uid === uid);
        if (!deposit || deposit._hidden) return null;
        deposit._hidden = true;
        deposit._hiddenBy = POD.config.MANUAL_EXCLUDE_LABEL;
        deposit._trimmed = false;
        recordKeyword(POD.config.MANUAL_EXCLUDE_LABEL, 1);
        return deposit;
    }

    /**
     * Undo a processed keyword: un-hide everything it hid and remove its chip.
     * @returns {string[]} uids of the restored deposits.
     */
    function restoreKeyword(keyword) {
        const needle = String(keyword).toLowerCase();
        const restored = [];
        data.deposits.forEach((d) => {
            if (d._hidden && d._hiddenBy && d._hiddenBy.toLowerCase() === needle) {
                d._hidden = false;
                d._hiddenBy = null;
                restored.push(d._uid);
            }
            if (d._trimmed && d._trimmedBy.toLowerCase() === needle) {
                d._trimmed = false;
                d._trimmedBy = null;
            }
        });
        data.processedKeywords = data.processedKeywords.filter(
            (p) => p.keyword.toLowerCase() !== needle
        );
        return restored;
    }

    /**
     * The deposit rows to display, honoring view mode, the free-text filter,
     * and the current sort.
     *
     * Filtered view = the active working list (what PODs draw from).
     * Original view = every parsed deposit, including processed and
     * below-threshold rows, for read-only auditing.
     */
    function visibleDeposits() {
        let rows = data.viewMode === 'original' ? data.deposits.slice() : activeDeposits();

        const query = data.tableQuery.trim().toLowerCase();
        if (query) {
            rows = rows.filter(
                (d) =>
                    d._descLower.includes(query) ||
                    POD.utils.formatDateUS(d._dateRaw).includes(query) ||
                    String(d._Amount_Numeric).includes(query) ||
                    POD.utils.formatCurrency(d._Amount_Numeric, d._currency).toLowerCase().includes(query) ||
                    d._fileName.toLowerCase().includes(query)
            );
        }

        const { key, dir } = data.sort;
        const factor = dir === 'asc' ? 1 : -1;
        const compare = {
            amount: (a, b) => (a._Amount_Numeric - b._Amount_Numeric) * factor,
            date: (a, b) => {
                const da = POD.utils.parseDateValue(a._dateRaw);
                const db = POD.utils.parseDateValue(b._dateRaw);
                // Undated rows sort last regardless of direction.
                if (!da && !db) return 0;
                if (!da) return 1;
                if (!db) return -1;
                return (da - db) * factor;
            },
            description: (a, b) => a._descLower.localeCompare(b._descLower) * factor,
            file: (a, b) => a._fileName.localeCompare(b._fileName) * factor,
        }[key];

        return compare ? rows.sort(compare) : rows;
    }

    /** Toggle sort direction, or switch to a new column (amount starts desc). */
    function toggleSort(key) {
        if (data.sort.key === key) {
            data.sort.dir = data.sort.dir === 'asc' ? 'desc' : 'asc';
        } else {
            data.sort.key = key;
            data.sort.dir = key === 'description' || key === 'file' ? 'asc' : 'desc';
        }
    }

    POD.state = Object.freeze({
        data,
        resetData,
        resetAll,
        belowThreshold,
        activeDeposits,
        hiddenDeposits,
        parseKeywords,
        matchActive,
        countInactive,
        isExcluded,
        formatTotal,
        hideDeposits,
        markTrimmed,
        excludeDeposit,
        restoreKeyword,
        visibleDeposits,
        toggleSort,
    });
})(window.POD = window.POD || {});
