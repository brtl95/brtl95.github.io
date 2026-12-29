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

    /** Text of a cell; error cells give their label ("#N/A"), not a code. */
    function cellValue(cell) {
        if (!cell || cell.v === undefined || cell.v === null) return '';
        return cell.t === 'e' ? cell.w || '#ERROR' : cell.v;
    }

    /**
     * Locate a sheet's header row by scanning the first ~100 rows for one with
     * a cell for every criteria string (case-insensitive). Plaid places headers
     * below a metadata preamble of varying length, so a fixed index is not
     * reliable.
     * @returns {number|null} zero-based row index, or null when not found.
     */
    function findHeaderRow(sheet, criteria) {
        if (!sheet || !sheet['!ref']) return null; // completely empty sheet
        const range = XLSX.utils.decode_range(sheet['!ref']);
        const wanted = criteria.map((c) => c.toLowerCase().trim());

        for (let row = range.s.r; row <= Math.min(range.s.r + 100, range.e.r); row++) {
            const cells = new Set();
            for (let col = range.s.c; col <= range.e.c; col++) {
                const value = cellValue(sheet[XLSX.utils.encode_cell({ r: row, c: col })]);
                cells.add(String(value).toLowerCase().trim());
            }
            if (wanted.every((c) => cells.has(c))) return row;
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
            const name = String(cellValue(sheet[XLSX.utils.encode_cell({ r: headerRow, c: col })])).trim() || `Column${col}`;
            // A repeated header must not overwrite the first column's values.
            headers.push(headers.includes(name) ? `${name} (column ${col + 1})` : name);
        }

        const data = [];
        for (let row = headerRow + 1; row <= range.e.r; row++) {
            const rowData = {};
            let hasData = false;
            for (let col = range.s.c; col <= range.e.c; col++) {
                const value = cellValue(sheet[XLSX.utils.encode_cell({ r: row, c: col })]);
                if (value !== '') hasData = true;
                rowData[headers[col - range.s.c]] = value;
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

        const maskCol = utils.findColumn(result.headers, 'Account Mask');
        result.data.forEach((row) => {
            row[maskCol] = utils.normalizeMask(row[maskCol]);
        });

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
     *   _mask           account the deposit belongs to
     *   _desc/_descLower  description text + lowercase copy for matching
     *   _dateRaw/_currency  values for table display
     *   _hidden/_hiddenBy   hide-mechanic state
     *
     * Anything skipped is described through `warn` — a missing deposit must
     * never look like a clean load.
     */
    function extractDeposits(workbook, asset, fileIndex, fileName, uidCounter, warn) {
        const maskCol = utils.findColumn(asset.headers, 'Account Mask');
        const nameCol = utils.findColumn(asset.headers, 'Account Name');
        const listed = new Map(); // mask → accounts listed with it
        asset.data.forEach((row) => {
            if (row[maskCol]) listed.set(row[maskCol], (listed.get(row[maskCol]) || 0) + 1);
            else if (row[nameCol]) warn(`account "${row[nameCol]}" has no account mask, so its deposits cannot be found.`);
        });
        const found = new Map(); // mask → transaction sheets seen for it
        const { date1904 } = (workbook.Workbook && workbook.Workbook.WBProps) || {};

        const deposits = [];
        workbook.SheetNames.forEach((sheetName) => {
            const match = sheetName.match(config.TRAN_SHEET_PATTERN);
            if (!match) {
                const looksLikeTransactions =
                    sheetName !== config.ASSET_SUMMARY_SHEET &&
                    !config.BALANCE_SHEET_HINT.test(sheetName) &&
                    (config.TRAN_SHEET_HINT.test(sheetName) ||
                        findHeaderRow(workbook.Sheets[sheetName], config.TRANSACTION_HEADER_CRITERIA) !== null);
                if (looksLikeTransactions) {
                    warn(`sheet "${sheetName}" was skipped because its name is not in the expected "(1) 1234 tran" form.`);
                }
                return;
            }
            const mask = utils.normalizeMask(match[2]);
            if (!listed.has(mask)) {
                warn(`sheet "${sheetName}" was skipped because account ${mask} is not in the Asset Summary.`);
                return;
            }
            found.set(mask, (found.get(mask) || 0) + 1);

            const sheet = workbook.Sheets[sheetName];
            const headerRow = findHeaderRow(sheet, config.TRANSACTION_HEADER_CRITERIA);
            if (headerRow === null) {
                warn(`sheet "${sheetName}" was skipped because it has no Date / Amount header row.`);
                return;
            }

            const result = readSheetWithHeader(sheet, headerRow);
            const amountCol = utils.findColumn(result.headers, 'Amount');
            const dateCol = utils.findColumn(result.headers, 'Date');
            const descCol = utils.findColumn(result.headers, config.DESCRIPTION_COL);
            const currencyCol = utils.findColumn(result.headers, 'ISO currency code');
            const idCol = utils.findColumn(result.headers, config.TRANSACTION_ID_COL);
            if (!descCol) {
                warn(`sheet "${sheetName}" has no "${config.DESCRIPTION_COL}" column, so keywords cannot match its deposits.`);
            }

            let unreadable = 0;
            let undated = 0;
            let undescribed = 0;
            let badDates = 0;
            result.data.forEach((row) => {
                const amount = utils.parseAmount(row[amountCol]);
                if (amount === null) {
                    // A row with neither date nor amount is a note, not a transaction.
                    if (row[amountCol] !== '' || row[dateCol] !== '') unreadable++;
                    return;
                }
                if (amount <= 0) return;

                const desc = descCol ? String(row[descCol] ?? '') : '';
                const hasId = Boolean(idCol) && row[idCol] !== '';
                if (row[dateCol] === '' && !hasId && (idCol || desc.trim() === '')) {
                    undated++; // a total or note, not a transaction
                    return;
                }
                if (descCol && desc.trim() === '') undescribed++;
                const date =
                    date1904 && typeof row[dateCol] === 'number' ? row[dateCol] + config.DATE_1904_OFFSET : row[dateCol];
                if (!utils.parseDateValue(date)) badDates++;
                deposits.push({
                    ...row,
                    _uid: `d${uidCounter.next++}`,
                    _headers: result.headers,
                    _Amount_Numeric: amount,
                    _Original_Sheet: sheetName,
                    _mask: mask,
                    _fileIndex: fileIndex,
                    _fileName: fileName,
                    _desc: desc,
                    _descLower: desc.toLowerCase(),
                    _dateRaw: date,
                    _currency: currencyCol ? String(row[currencyCol] || '').trim() : '',
                    _hidden: false,
                    _hiddenBy: null,
                    _trimmed: false,
                    _trimmedBy: null,
                });
            });
            if (unreadable > 0) {
                warn(`sheet "${sheetName}": ${unreadable} row${unreadable === 1 ? '' : 's'} left out because the amount could not be read.`);
            }
            if (undated > 0) {
                warn(`sheet "${sheetName}": ${undated} row${undated === 1 ? '' : 's'} without a date or transaction ID left out (usually totals).`);
            }
            if (badDates > 0) {
                warn(`sheet "${sheetName}": ${badDates} deposit${badDates === 1 ? ' has' : 's have'} a missing or unreadable date.`);
            }
            if (undescribed > 0) {
                warn(`sheet "${sheetName}": ${undescribed} deposit${undescribed === 1 ? ' has' : 's have'} no description, so keywords cannot match ${undescribed === 1 ? 'it' : 'them'}.`);
            }
        });

        listed.forEach((accounts, mask) => {
            const sheets = found.get(mask) || 0;
            if (accounts > 1) {
                const missing = sheets < accounts ? `, but there ${sheets === 1 ? 'is only 1 transaction sheet' : `are only ${sheets} transaction sheets`} for them` : '';
                warn(`${accounts} accounts end in ${mask}${missing}. PODs cannot tell these accounts apart.`);
            } else if (sheets > 1) {
                warn(`${sheets} transaction sheets end in ${mask}, but only 1 account does. Check that all of its deposits belong to that account.`);
            } else if (sheets === 0) {
                warn(`account ${mask} has no transaction sheet.`);
            }
        });
        return deposits;
    }

    /**
     * Drop repeats of a transaction that appears in several uploads. Account,
     * amount and date must agree as well as the id, so a clashing id never loses money.
     */
    function removeDuplicates(deposits, warn) {
        const seen = new Set();
        const kept = deposits.filter((d) => {
            const idCol = utils.findColumn(d._headers, config.TRANSACTION_ID_COL);
            const id = idCol ? String(d[idCol] ?? '').trim() : '';
            if (config.BLANK_ID_PATTERN.test(id)) return true;
            const key = JSON.stringify([id, d._mask, d._Amount_Numeric, utils.formatDateUS(d._dateRaw)]);
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
        const removed = deposits.length - kept.length;
        if (removed > 0) {
            warn(`${removed} duplicate deposit${removed === 1 ? '' : 's'} (same transaction ID) counted only once.`);
        }
        return kept;
    }

    /**
     * Parse a list of File-like objects ({ name, arrayBuffer() }).
     * @returns {Promise<{ files: Array, deposits: Array, warnings: string[] }>}
     *          deposits sorted by amount, high → low.
     */
    async function processFiles(fileList) {
        const files = [];
        const deposits = [];
        const warnings = [];
        const uidCounter = { next: 1 };

        for (let i = 0; i < fileList.length; i++) {
            const file = fileList[i];
            const buffer = await file.arrayBuffer();
            let workbook;
            try {
                // Dates stay as Excel serial numbers: they have no timezone,
                // so parseDateValue can never land on a neighboring day.
                // `nodim` ignores the range stored in the sheet: when it is out
                // of date, rows beyond it would vanish.
                workbook = XLSX.read(buffer, { type: 'array', cellDates: false, nodim: true });
            } catch (error) {
                throw new Error(`${file.name} could not be opened as an Excel file (${error.message}).`);
            }

            const asset = parseAssetSummary(workbook, file.name);
            files.push({ fileName: file.name, asset });
            const warn = (text) => warnings.push(`${file.name}: ${text}`);
            extractDeposits(workbook, asset, i, file.name, uidCounter, warn).forEach((d) => deposits.push(d));
            // `workbook` and `buffer` go out of scope here — nothing below
            // retains them, so each file's ArrayBuffer is GC-eligible after
            // its iteration (keeps memory flat across large batches).
        }

        const unique = removeDuplicates(deposits, (text) => warnings.push(text));
        unique.sort((a, b) => b._Amount_Numeric - a._Amount_Numeric);
        return { files, deposits: unique, warnings };
    }

    POD.parser = Object.freeze({ findHeaderRow, readSheetWithHeader, processFiles });
})(window.POD = window.POD || {});
