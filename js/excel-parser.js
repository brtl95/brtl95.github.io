/**
 * POD Generator — Plaid workbook parsing.
 *
 * Reads Plaid asset-report .xlsx files:
 *   1. Validates the "Asset Summary" sheet and its required columns.
 *   2. Collects the account masks it lists.
 *   3. Discovers per-account transaction sheets ("(1) 7358 tran", …).
 *   4. Extracts positive-amount rows (deposits) with display metadata.
 *
 * Pure module: no DOM access, no state mutation — `processFiles` returns a
 * result object and throws descriptive, file-specific errors.
 */
(function (POD) {
    'use strict';

    const { config, utils } = POD;

    /**
     * Locate a sheet's header row by scanning the first ~100 rows for one that
     * contains every criteria string (case-insensitive). Plaid places headers
     * below a metadata preamble (row 8 for Asset Summary, row 17 for
     * transaction sheets in real reports), so a fixed index is not reliable.
     * @returns {number|null} zero-based row index, or null when not found.
     */
    function findHeaderRow(sheet, criteria) {
        const range = XLSX.utils.decode_range(sheet['!ref']);
        const criteriaLower = criteria.map((c) => c.toLowerCase().trim());

        for (let row = range.s.r; row <= Math.min(range.s.r + 100, range.e.r); row++) {
            let rowStr = '';
            for (let col = range.s.c; col <= range.e.c; col++) {
                const cell = sheet[XLSX.utils.encode_cell({ r: row, c: col })];
                if (cell && cell.v) rowStr += String(cell.v).toLowerCase() + ' ';
            }
            if (criteriaLower.every((crit) => rowStr.includes(crit))) return row;
        }
        return null;
    }

    /**
     * Read a sheet into `{ headers, data }` using the given header row.
     * Blank header cells become "ColumnN"; rows with no values are skipped.
     */
    function readSheetWithHeader(sheet, headerRow) {
        if (headerRow === null) return null;
        const range = XLSX.utils.decode_range(sheet['!ref']);

        const headers = [];
        for (let col = range.s.c; col <= range.e.c; col++) {
            const cell = sheet[XLSX.utils.encode_cell({ r: headerRow, c: col })];
            headers.push(cell && cell.v ? String(cell.v).trim() : `Column${col}`);
        }

        const data = [];
        for (let row = headerRow + 1; row <= range.e.r; row++) {
            const rowData = {};
            let hasData = false;
            for (let col = range.s.c; col <= range.e.c; col++) {
                const cell = sheet[XLSX.utils.encode_cell({ r: row, c: col })];
                const header = headers[col - range.s.c];
                if (cell && cell.v !== undefined && cell.v !== null && cell.v !== '') {
                    hasData = true;
                    rowData[header] = cell.v;
                } else {
                    rowData[header] = '';
                }
            }
            if (hasData) data.push(rowData);
        }
        return { headers, data };
    }

    /**
     * Parse and validate the Asset Summary sheet of one workbook.
     * @returns {{ headers: string[], data: object[] }} headers are the actual
     *          sheet spellings of REQUIRED_ASSET_COLS, in canonical order.
     */
    function parseAssetSummary(workbook, fileName) {
        if (!workbook.SheetNames.includes(config.ASSET_SUMMARY_SHEET)) {
            throw new Error(`Sheet "${config.ASSET_SUMMARY_SHEET}" not found in file: ${fileName}`);
        }
        const sheet = workbook.Sheets[config.ASSET_SUMMARY_SHEET];

        const headerRow = findHeaderRow(sheet, config.ASSET_HEADER_CRITERIA);
        if (headerRow === null) {
            throw new Error(`Header row not found in "${config.ASSET_SUMMARY_SHEET}" sheet of file: ${fileName}`);
        }

        const result = readSheetWithHeader(sheet, headerRow);
        const missing = config.REQUIRED_ASSET_COLS.filter((req) => !utils.findColumn(result.headers, req));
        if (missing.length > 0) {
            throw new Error(`Missing required columns in Asset Summary of ${fileName}: ${missing.join(', ')}`);
        }

        return {
            headers: config.REQUIRED_ASSET_COLS.map((req) => utils.findColumn(result.headers, req)),
            data: result.data,
        };
    }

    /**
     * Extract deposits (positive amounts) from every transaction sheet whose
     * account mask appears in the file's Asset Summary. Each deposit keeps its
     * raw row values plus display metadata, pre-resolved once here so the UI
     * never repeats per-row header lookups:
     *   _uid            stable id for the hide mechanic
     *   _headers        the sheet's header list (for PDF column resolution)
     *   _Amount_Numeric parsed amount used for sorting
     *   _desc/_descLower  description text + lowercase copy for matching
     *   _dateRaw/_currency  values for table display
     *   _hidden/_hiddenBy   hide-mechanic state
     */
    function extractDeposits(workbook, asset, fileIndex, fileName, uidCounter) {
        const maskCol = utils.findColumn(asset.headers, 'Account Mask');
        const accountMasks = [...new Set(
            asset.data.map((row) => String(row[maskCol] || '').trim()).filter(Boolean)
        )];

        const deposits = [];
        workbook.SheetNames.forEach((sheetName) => {
            const match = sheetName.match(config.TRAN_SHEET_PATTERN);
            if (!match || !accountMasks.includes(match[2])) return;

            const sheet = workbook.Sheets[sheetName];
            const headerRow = findHeaderRow(sheet, config.TRANSACTION_HEADER_CRITERIA);
            if (headerRow === null) return;

            const result = readSheetWithHeader(sheet, headerRow);
            const amountCol = utils.findColumn(result.headers, 'Amount');
            if (!amountCol) return;

            const dateCol = utils.findColumn(result.headers, 'Date');
            const descCol = utils.findColumn(result.headers, config.DESCRIPTION_COL);
            const currencyCol = utils.findColumn(result.headers, 'ISO currency code');

            result.data.forEach((row) => {
                const amount = parseFloat(row[amountCol]);
                if (isNaN(amount) || amount <= 0) return;

                const desc = descCol ? String(row[descCol] ?? '') : '';
                deposits.push({
                    ...row,
                    _uid: `d${uidCounter.next++}`,
                    _headers: result.headers,
                    _Amount_Numeric: amount,
                    _Original_Sheet: sheetName,
                    _fileIndex: fileIndex,
                    _fileName: fileName,
                    _desc: desc,
                    _descLower: desc.toLowerCase(),
                    _dateRaw: dateCol ? row[dateCol] : '',
                    _currency: currencyCol ? String(row[currencyCol] || '').trim() : '',
                    _hidden: false,
                    _hiddenBy: null,
                    _trimmed: false,
                    _trimmedBy: null,
                });
            });
        });
        return deposits;
    }

    /**
     * Parse a list of File-like objects ({ name, arrayBuffer() }).
     * @returns {Promise<{ files: Array, deposits: Array }>} deposits sorted
     *          by amount, high → low.
     */
    async function processFiles(fileList) {
        const files = [];
        const deposits = [];
        const uidCounter = { next: 1 };

        for (let i = 0; i < fileList.length; i++) {
            const file = fileList[i];
            const buffer = await file.arrayBuffer();
            const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });

            const asset = parseAssetSummary(workbook, file.name);
            files.push({ fileName: file.name, asset });
            deposits.push(...extractDeposits(workbook, asset, i, file.name, uidCounter));
            // `workbook` and `buffer` go out of scope here — nothing below
            // retains them, so each file's ArrayBuffer is GC-eligible after
            // its iteration (keeps memory flat across large batches).
        }

        deposits.sort((a, b) => b._Amount_Numeric - a._Amount_Numeric);
        return { files, deposits };
    }

    POD.parser = Object.freeze({ findHeaderRow, readSheetWithHeader, processFiles });
})(window.POD = window.POD || {});
