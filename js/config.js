/**
 * POD Generator — application configuration.
 *
 * Single place for every tunable constant: Plaid workbook structure, required
 * columns, PDF layout metrics, and UI timings. Nothing in here touches the
 * DOM or application state.
 */
(function (POD) {
    'use strict';

    POD.config = Object.freeze({
        // ---------------------------------------------------------------
        // Plaid workbook structure
        // ---------------------------------------------------------------
        /** Sheet holding institution / account-holder metadata. */
        ASSET_SUMMARY_SHEET: 'Asset Summary',
        /** Cells that must all appear in the Asset Summary header row. */
        ASSET_HEADER_CRITERIA: ['Account Mask', 'Account Name'],
        /** Cells that must all appear in a transaction sheet header row. */
        TRANSACTION_HEADER_CRITERIA: ['Date', 'Amount'],
        /** Transaction sheets are named like "(1) 7358 tran" — capture the mask. */
        TRAN_SHEET_PATTERN: /^\((\d+)\)\s+(.+?)\s+tran$/i,
        /** Looser match, used only to warn about sheets the pattern misses. */
        TRAN_SHEET_HINT: /tran/i,
        /** Balance sheets, which are expected and never reported as skipped. */
        BALANCE_SHEET_HINT: /\bbal\s*$/i,
        /** Text that stands for "no transaction ID" (includes error cells). */
        BLANK_ID_PATTERN: /^(?:#.*|n\/?a|null|none|undefined|-+)?$/i,
        /** Days between Excel's 1900 and 1904 date systems. */
        DATE_1904_OFFSET: 1462,
        /** Plaid masks are 4 digits; numeric cells lose their leading zeros. */
        ACCOUNT_MASK_LENGTH: 4,
        TRANSACTION_ID_COL: 'Transaction id',

        /**
         * Columns required from the Asset Summary sheet. Also defines the
         * column order of the Asset Summary table in the generated PDF and
         * the fields surfaced on the on-screen account cards.
         */
        REQUIRED_ASSET_COLS: ['Institution Name', 'Account Mask', 'Account Name', 'Names', 'Addresses', 'Emails'],

        /**
         * Columns printed in the POD transaction table (when present).
         * 'Account Mask' comes from the sheet name, not from a column.
         */
        REQUIRED_POD_COLS: ['Date', 'Account Mask', 'Amount', 'ISO currency code', 'Name', 'Original description', 'Transaction id'],

        /** POD columns whose values must stay on one line. */
        UNBROKEN_POD_COLS: ['Date', 'Account Mask', 'Amount'],

        /**
         * The column keyword search matches against and the one shown in the
         * on-screen table. Plaid's "Name" column is a cleaned/abbreviated
         * duplicate of this, so it is intentionally NOT displayed in the UI
         * (it remains in the PDF output).
         */
        DESCRIPTION_COL: 'Original description',

        // ---------------------------------------------------------------
        // PDF layout — US Letter landscape, all measurements in inches
        // ---------------------------------------------------------------
        PDF: Object.freeze({
            ORIENTATION: 'landscape',
            UNIT: 'in',
            FORMAT: 'letter',
            PAGE_HEIGHT_IN: 8.5,
            TOP_MARGIN_IN: 0.5,
            BOTTOM_MARGIN_IN: 0.5,
            SIDE_MARGIN_IN: 0.5,
            /** Gap between a section title and its table. */
            TITLE_GAP_IN: 0.2,
            /** Gap between the asset table and the transactions title. */
            SECTION_GAP_IN: 0.3,
            TITLE_FONT_SIZE: 14,
            BODY_FONT_SIZE: 6,
            HEAD_FONT_SIZE: 7,
            CELL_PADDING_IN: 0.03,
            /** Header fill — matches the original tool's PDF output. */
            HEAD_FILL_RGB: [102, 126, 234],
        }),

        // ---------------------------------------------------------------
        // Files & naming
        // ---------------------------------------------------------------
        EXCEL_EXTENSIONS: ['.xlsx', '.xls'],
        MAX_KEYWORD_FILENAME_LEN: 30,
        MAX_CLIENT_FILENAME_LEN: 50,

        // ---------------------------------------------------------------
        // UI
        // ---------------------------------------------------------------
        MESSAGE_TIMEOUT_MS: 5000,
        THEME_STORAGE_KEY: 'pod-theme',
        /** Row fade-out duration — must match .row-leaving in custom.css. */
        ROW_FADE_MS: 260,
        /** Label used as the "keyword" for manually excluded deposits. */
        MANUAL_EXCLUDE_LABEL: 'manually excluded',
        /** Trimmed deposits listed in a generated-PDF entry before "+N more". */
        MAX_TRIMMED_DETAIL_ROWS: 5,
        /** Magic bytes every real PDF starts with. */
        PDF_MAGIC: '%PDF-',
    });
})(window.POD = window.POD || {});
