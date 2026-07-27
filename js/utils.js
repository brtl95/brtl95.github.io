/**
 * POD Generator — shared utilities.
 *
 * Pure helpers only: no application state. `downloadBytes` is the single
 * function here that touches the DOM (to trigger downloads).
 */
(function (POD) {
    'use strict';

    const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

    /**
     * Escape a value for safe interpolation into HTML markup.
     * Applied to every spreadsheet-derived value and user-typed keyword before
     * rendering — spreadsheet cells are untrusted input.
     */
    function escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
    }

    /** Case-insensitive, trimmed lookup of the actual header spelling. */
    function findColumn(headers, wanted) {
        const target = String(wanted).toLowerCase().trim();
        return headers.find((h) => String(h).toLowerCase().trim() === target);
    }

    /**
     * Parse any Excel/Plaid date representation into a JS Date.
     *
     * Handles: Excel serial numbers (via SheetJS), JS Date objects, ISO
     * strings, and US-style date strings. ISO strings ("2026-02-19") are
     * parsed as LOCAL dates — `new Date("2026-02-19")` is UTC midnight and
     * displays as the *previous day* in US timezones (bug in the original).
     * @returns {Date|null} null when the value cannot be parsed.
     */
    function parseDateValue(value) {
        if (!value && value !== 0) return null;
        let date;
        if (typeof value === 'number') {
            const parsed = XLSX.SSF.parse_date_code(value);
            if (!parsed) return null;
            date = new Date(parsed.y, parsed.m - 1, parsed.d);
        } else if (value instanceof Date) {
            date = value;
        } else {
            const str = String(value).trim();
            const iso = str.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s]|$)/);
            date = iso
                ? new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])) // local time, not UTC
                : new Date(str);
        }
        return isNaN(date.getTime()) ? null : date;
    }

    /**
     * Format any Excel/Plaid date representation as MM/DD/YYYY.
     * Unparseable values fall back to their raw string form.
     */
    function formatDateUS(value) {
        if (!value && value !== 0) return '';
        const date = parseDateValue(value);
        if (!date) return String(value);
        const mm = String(date.getMonth() + 1).padStart(2, '0');
        const dd = String(date.getDate()).padStart(2, '0');
        return `${mm}/${dd}/${date.getFullYear()}`;
    }

    /**
     * Verify a buffer actually begins with the PDF magic bytes.
     * Catches mis-selected files at pick time instead of failing later,
     * mid-merge, after a POD has already downloaded.
     */
    function looksLikePdf(buffer) {
        const magic = POD.config.PDF_MAGIC;
        if (!buffer || buffer.byteLength < magic.length) return false;
        const head = new Uint8Array(buffer, 0, magic.length);
        return String.fromCharCode.apply(null, head) === magic;
    }

    /** Format a numeric amount as currency for on-screen display. */
    function formatCurrency(amount, isoCode) {
        try {
            return new Intl.NumberFormat('en-US', {
                style: 'currency',
                currency: (String(isoCode || 'USD').trim() || 'USD').toUpperCase(),
            }).format(amount);
        } catch {
            return `$${Number(amount).toFixed(2)}`;
        }
    }

    /** Strip filename-illegal characters, collapse whitespace, cap length. */
    function sanitizeForFilename(value, maxLength) {
        return String(value)
            .replace(/[\\/*?:"<>|]/g, '')
            .replace(/\s+/g, '_')
            .substring(0, maxLength);
    }

    /** Trigger a browser download for raw PDF bytes. */
    function downloadBytes(bytes, filename) {
        const blob = new Blob([bytes], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        // Delay revocation so the download has time to begin.
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    }

    /** Human-readable file size for the selected-files list. */
    function formatFileSize(bytes) {
        if (!Number.isFinite(bytes)) return '';
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }

    POD.utils = Object.freeze({
        escapeHtml,
        findColumn,
        parseDateValue,
        formatDateUS,
        formatCurrency,
        sanitizeForFilename,
        downloadBytes,
        formatFileSize,
        looksLikePdf,
    });
})(window.POD = window.POD || {});
