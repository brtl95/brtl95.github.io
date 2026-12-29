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

    const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

    /** Local date from its parts, or null when no such day exists. */
    function makeDate(year, month, day) {
        const fullYear = year < 100 ? 2000 + year : year;
        const date = new Date(fullYear, month - 1, day);
        return date.getFullYear() === fullYear && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
    }

    /**
     * Parse an Excel/Plaid date into a JS Date (local midnight).
     *
     * Handles Excel serial numbers, JS Dates, and text in ISO, M/D/YYYY and
     * month-name formats; any time of day is ignored. `new Date(text)` is not
     * used because it guesses: "Jan 15" becomes 2001, and UTC times land on
     * the previous day in US timezones.
     * @returns {Date|null} null when the value is not clearly a date.
     */
    function parseDateValue(value) {
        if (value instanceof Date) return isNaN(value.getTime()) ? null : value;
        const text = String(value ?? '').trim();
        if (typeof value === 'number' || /^\d{5}(\.\d+)?$/.test(text)) {
            const parsed = XLSX.SSF.parse_date_code(Number(text));
            return parsed ? makeDate(parsed.y, parsed.m, parsed.d) : null;
        }
        const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?=[T\s]|$)/);
        if (iso) return makeDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
        const us = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?=[,\s]|$)/);
        if (us) return makeDate(Number(us[3]), Number(us[1]), Number(us[2]));

        const named = text.replace(/^[a-z]{3,9},\s*/i, '');
        const monthFirst = named.match(/^([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})(?=[,\s]|$)/i);
        const dayFirst = named.match(/^(\d{1,2})[\s-]([a-z]{3,9})\.?,?[\s-](\d{4})(?=[,\s]|$)/i);
        const [name, day, year] = monthFirst ? monthFirst.slice(1) : dayFirst ? [dayFirst[2], dayFirst[1], dayFirst[3]] : [];
        const month = name ? MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1 : 0;
        return month ? makeDate(Number(year), month, Number(day)) : null;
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
     * Read an amount cell. Text must be a complete, US-formatted number:
     * parseFloat would turn "1,234.56" into 1 and "12 apples" into 12.
     * @returns {number|null} null when the value is not an amount.
     */
    function parseAmount(value) {
        if (typeof value === 'number') return Number.isFinite(value) ? value : null;
        const text = String(value ?? '').trim();
        const match = text.match(/^(\()?([-+])?\s*\$?\s*([-+])?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(\))?$/);
        if (!match || Boolean(match[1]) !== Boolean(match[5]) || (match[2] && match[3])) return null;
        const number = Number(match[4].replace(/,/g, ''));
        return match[1] || match[2] === '-' || match[3] === '-' ? -number : number;
    }

    /** Restore leading zeros that a numeric account-mask cell has lost. */
    function normalizeMask(value) {
        const mask = String(value ?? '').trim();
        return /^\d+$/.test(mask) ? mask.padStart(POD.config.ACCOUNT_MASK_LENGTH, '0') : mask;
    }

    /**
     * Verify a buffer has the PDF magic bytes near its start (readers accept
     * some leading bytes).
     * Catches mis-selected files at pick time instead of failing later,
     * mid-merge, after a POD has already downloaded.
     */
    function looksLikePdf(buffer) {
        const magic = POD.config.PDF_MAGIC;
        if (!buffer) return false;
        const head = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 1024));
        return String.fromCharCode.apply(null, head).includes(magic);
    }

    /** Format a numeric amount as currency for on-screen display. */
    function formatCurrency(amount, isoCode) {
        try {
            return new Intl.NumberFormat('en-US', {
                style: 'currency',
                currency: (String(isoCode || 'USD').trim() || 'USD').toUpperCase(),
            }).format(amount);
        } catch {
            // Not an ISO code — never pass it off as dollars.
            return `${Number(amount).toFixed(2)} ${isoCode}`;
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
        parseAmount,
        normalizeMask,
        formatCurrency,
        sanitizeForFilename,
        downloadBytes,
        formatFileSize,
        looksLikePdf,
    });
})(window.POD = window.POD || {});
