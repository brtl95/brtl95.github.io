/**
 * POD Generator — application orchestration.
 *
 * Wires DOM events to the parser, state, PDF generator, and UI modules.
 * Workflow: select files → process → review accounts & deposits → generate
 * keyword PODs (matching deposits are then hidden from the active list).
 */
(function (POD) {
    'use strict';

    const { config, state, utils, parser, pdf, ui } = POD;
    const $ = (id) => document.getElementById(id);

    /**
     * Changes whenever the loaded data is replaced. Async work compares it
     * after every wait, and drops its result if the user has moved on.
     */
    let workspace = 0;
    /** True from the Generate click until its files have downloaded. */
    let generating = false;
    /** The workspace being read right now, or 0. */
    let processing = 0;
    /** Identifies the latest agreement selection, for the same reason. */
    let agreementCheck = 0;

    // -----------------------------------------------------------------
    // Reset
    // -----------------------------------------------------------------
    /**
     * Return to a clean slate for a new batch of files.
     * Parity with the original tool: the agreement PDF deliberately survives
     * so one agreement can be reused across batches.
     */
    function resetApplication({ clearFileInput = false } = {}) {
        workspace++;
        state.resetAll();
        if (clearFileInput) {
            $('excelFile').value = '';
            ui.renderSelectedFiles([]);
        }
        $('clientName').value = '';
        $('keywordInput').value = '';
        ui.resetUiForNewFiles();
        ui.setProcessing(false);
    }

    // -----------------------------------------------------------------
    // Step 1 — file selection + processing
    // -----------------------------------------------------------------
    function handleFilesSelected() {
        const input = $('excelFile');
        if (!input.files || input.files.length === 0) return;
        resetApplication(); // new batch resets the workspace (agreement kept)
        ui.renderSelectedFiles(input.files);
        ui.showMessage(
            'step1Messages',
            `${input.files.length} file(s) ready — enter the client identifier and click Process.`,
            'info'
        );
    }

    async function processExcel() {
        if (generating) {
            ui.showMessage('step1Messages', 'A POD is still being generated — try again in a moment.', 'info');
            return;
        }
        const input = $('excelFile');
        const files = Array.from(input.files || []);
        if (files.length === 0) {
            ui.showMessage('step1Messages', 'Please select one or more Excel files.', 'error');
            return;
        }
        const clientName = $('clientName').value.trim();
        if (!clientName) {
            ui.showMessage('step1Messages', 'Please enter a client identifier — it is used to name the PDFs.', 'error');
            return;
        }

        // Re-processing the same selection starts from clean stores (the
        // original tool accumulated duplicate entries here).
        const current = ++workspace;
        processing = current;
        state.resetData();
        state.data.clientName = clientName;
        ui.setProcessing(true);

        try {
            const { files: parsedFiles, deposits, warnings } = await parser.processFiles(files);
            if (current !== workspace) return;
            state.data.warnings = warnings;

            if (deposits.length === 0) {
                ui.renderParseWarnings();
                ui.hideResults();
                ui.showMessage('step1Messages', 'No positive transactions (deposits) found in any of the files.', 'warning');
                return;
            }

            state.data.files = parsedFiles;
            state.data.deposits = deposits;

            ui.refreshDataViews();
            ui.revealResults();
            ui.showMessage(
                'step1Messages',
                `Loaded ${deposits.length} deposits from ${parsedFiles.length} file(s).` +
                    (warnings.length > 0 ? ' Some data needs checking — see the notes below.' : ''),
                warnings.length > 0 ? 'warning' : 'success'
            );
            $(warnings.length > 0 ? 'parseWarnings' : 'step2').scrollIntoView({ behavior: 'smooth', block: 'start' });
        } catch (error) {
            if (current !== workspace) return;
            // Reset first, then report — the original showed the error and
            // immediately wiped it during its own reset.
            resetApplication({ clearFileInput: true });
            ui.showMessage('step1Messages', `Error: ${error.message}`, 'error');
        } finally {
            if (processing === current) processing = 0;
            if (current === workspace) ui.setProcessing(false);
        }
    }

    // -----------------------------------------------------------------
    // Step 4 — POD generation + hide mechanic
    // -----------------------------------------------------------------
    async function generatePOD() {
        if (generating) return; // Enter bypasses the disabled button
        if (processing === workspace) {
            ui.showMessage('step4Messages', 'The reports are still being processed — try again in a moment.', 'info');
            return;
        }
        if (state.data.agreement.checking) {
            ui.showMessage('step4Messages', 'The agreement is still being checked — try again in a moment.', 'info');
            return;
        }
        const input = $('keywordInput');
        const keyword = input.value.trim();
        if (!keyword) {
            ui.showMessage('step4Messages', 'Please enter a keyword.', 'warning');
            return;
        }

        const clientName = $('clientName').value.trim();
        if (!clientName) {
            ui.showMessage('step4Messages', 'Please fill in the User ID in step 1 — it is used to name the PDFs.', 'error');
            return;
        }
        state.data.clientName = clientName;

        // The Original view is audit-only: generation always pulls from the
        // active (filtered) list. Switch back gracefully and tell the user.
        if (state.data.viewMode === 'original') {
            ui.setViewMode('filtered');
            ui.showMessage(
                'step4Messages',
                'Switched back to the Filtered view — PODs are always generated from the active (unprocessed) list.',
                'info'
            );
        }

        const matches = state.matchActive(keyword);
        if (matches.length === 0) {
            const { processed, excluded, belowMin } = state.countInactive(keyword);
            const reasons = [
                processed > 0 ? `${processed} already processed (restore the keyword chip to regenerate)` : '',
                excluded > 0 ? `${excluded} manually excluded (restore the "${config.MANUAL_EXCLUDE_LABEL}" chip to include)` : '',
                belowMin > 0 ? `${belowMin} below the minimum amount (lower or clear it to include)` : '',
            ].filter(Boolean);
            const reason =
                reasons.length > 0
                    ? `No active deposits match "${keyword}": ${reasons.join('; ')}.`
                    : `No deposits found matching "${keyword}".`;
            ui.showMessage('step4Messages', reason, 'warning');
            return;
        }

        // Group matches by source file; each group largest-first so the
        // one-page trim keeps the highest-value deposits.
        const groups = {};
        matches.forEach((m) => {
            (groups[m._fileIndex] = groups[m._fileIndex] || []).push(m);
        });
        Object.values(groups).forEach((g) => g.sort((a, b) => b._Amount_Numeric - a._Amount_Numeric));

        const fileCount = Object.keys(groups).length;
        ui.showMessage('step4Messages', `Found ${matches.length} deposit(s) in ${fileCount} file(s) matching "${keyword}".`, 'info');

        const generateBtn = $('generateBtn');
        const current = workspace;
        const agreement = state.data.agreement;
        generating = true;
        generateBtn.disabled = true;
        try {
            const { doc, stats } = pdf.buildPodDocument(groups, state.data.files);

            const safeKeyword = utils.sanitizeForFilename(keyword, config.MAX_KEYWORD_FILENAME_LEN).toUpperCase();
            const safeClient = utils.sanitizeForFilename(state.data.clientName, config.MAX_CLIENT_FILENAME_LEN).toUpperCase();
            const podFilename = `${safeClient}_${safeKeyword}_POD_${state.data.pdfCounter}.pdf`;
            const mergedFilename = `${safeClient}_${safeKeyword}_AGREEMENT_POD_${state.data.pdfCounter}.pdf`;

            const podBytes = new Uint8Array(doc.output('arraybuffer'));
            // Merge before downloading anything, so a failure leaves no
            // half-finished package and no deposits marked processed.
            let mergedBytes = null;
            if (agreement.bytes) {
                try {
                    mergedBytes = await pdf.mergeAgreementWithPOD(agreement.bytes, podBytes);
                } catch (mergeError) {
                    throw new Error(`the agreement could not be merged (${mergeError.message}). Nothing was downloaded or marked processed.`);
                }
                if (current !== workspace) {
                    ui.showMessage('step1Messages', 'New files were selected, so the POD in progress was cancelled. Nothing was downloaded.', 'info');
                    return;
                }
            }
            if (agreement !== state.data.agreement) {
                throw new Error('the agreement was changed while the POD was being made. Nothing was downloaded — generate it again.');
            }
            utils.downloadBytes(podBytes, podFilename);
            if (mergedBytes) utils.downloadBytes(mergedBytes, mergedFilename);

            // HIDE MECHANIC — only after successful generation, and only for
            // deposits that ACTUALLY PRINTED. Rows the one-page limit trimmed
            // never appeared in a filing, so they stay active (flagged
            // "Trimmed" in the audit view) and can go in a follow-up POD.
            state.hideDeposits(stats.printed, keyword);
            state.markTrimmed(stats.trimmed, keyword);
            state.data.pdfCounter++;
            if (input.value.trim() === keyword) input.value = '';

            const cautions = [];
            if (stats.omittedAccounts > 0) {
                cautions.push(`${stats.omittedAccounts} accounts without matching deposits were left out of the Asset Summary to keep it on one page.`);
            }
            if (stats.forcedFiles > 0) {
                cautions.push(`${stats.forcedFiles} file section(s) could not fit on one page — check the PDF before filing it.`);
            }
            if (stats.rightToLeft) {
                cautions.push('Right-to-left text (such as Hebrew or Arabic) may print in reverse order — check the PDF before filing it.');
            }
            if (stats.replacedCharacters > 0) {
                cautions.push(`${stats.replacedCharacters} character(s) could not be printed and appear as "?".`);
            }

            ui.renderCounts();
            ui.renderProcessedChips();
            ui.renderKeywordPreview();
            ui.addGeneratedPdfItem({
                podFilename,
                mergedFilename: mergedBytes ? mergedFilename : null,
                agreementName: agreement.name,
                infoLine:
                    `${stats.totalIncluded} of ${matches.length} matching deposit(s) included (largest first) ` +
                    `across ${fileCount} file(s) • Keyword: "${keyword}"`,
                totalLine: `Total deposits shown in this POD: ${state.formatTotal(stats.printed)}`,
                trimmed: stats.trimmed,
                cautions,
            });

            // Animate only the printed rows out, preserving scroll position.
            ui.removeRows(stats.printed.map((d) => d._uid));

            ui.showMessage(
                'step4Messages',
                `Generated ${podFilename}${mergedBytes ? ` + ${mergedFilename}` : ''}. ` +
                    `${stats.printed.length} printed deposit(s) hidden from the active list` +
                    (stats.totalTrimmed > 0
                        ? `; ${stats.totalTrimmed} trimmed row(s) kept active for a follow-up POD.`
                        : '.'),
                'success'
            );
        } catch (error) {
            if (current === workspace) ui.showMessage('step4Messages', `Error generating PDF: ${error.message}`, 'error');
        } finally {
            generating = false;
            generateBtn.disabled = false;
        }
    }

    // -----------------------------------------------------------------
    // Event wiring
    // -----------------------------------------------------------------
    /**
     * Wire a styled element as a dropzone for a hidden file input.
     *
     * Shared by the Excel and agreement zones so both behave identically:
     * click / Enter / Space to browse, highlight while dragging, and
     * extension filtering with a clear warning on rejects.
     *
     * `dragenter`/`dragleave` fire when moving between child elements, so a
     * depth counter keeps the highlight from flickering.
     *
     * @param {Object}   opts
     * @param {string}   opts.zoneId       styled dropzone element id
     * @param {string}   opts.inputId      hidden <input type=file> id
     * @param {string[]} opts.extensions   accepted lowercase extensions
     * @param {boolean}  opts.multiple     accept more than one file
     * @param {string}   opts.messageId    container for warnings
     * @param {string}   opts.rejectText   warning when nothing matches
     * @param {Function} opts.onFiles      called with the accepted FileList
     */
    function initDropzone(opts) {
        const zone = $(opts.zoneId);
        const input = $(opts.inputId);
        let depth = 0;

        const setActive = (active) => ui.setDropzoneActive(opts.zoneId, active);

        zone.addEventListener('click', () => input.click());
        zone.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                input.click();
            }
        });

        zone.addEventListener('dragenter', (e) => {
            e.preventDefault();
            e.stopPropagation();
            depth++;
            setActive(true);
        });
        zone.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
            setActive(true);
        });
        zone.addEventListener('dragleave', (e) => {
            e.preventDefault();
            e.stopPropagation();
            depth = Math.max(0, depth - 1);
            if (depth === 0) setActive(false);
        });

        zone.addEventListener('drop', (e) => {
            e.preventDefault();
            e.stopPropagation();
            depth = 0;
            setActive(false);

            const dropped = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
            if (dropped.length === 0) return;

            const accepted = dropped.filter((f) =>
                opts.extensions.some((ext) => f.name.toLowerCase().endsWith(ext))
            );
            if (accepted.length === 0) {
                ui.showMessage(opts.messageId, opts.rejectText, 'warning');
                return;
            }
            const keep = opts.multiple ? accepted : accepted.slice(0, 1);

            // Route through the input's files so dropped and browsed files
            // follow the exact same downstream code path.
            const dt = new DataTransfer();
            keep.forEach((f) => dt.items.add(f));
            input.files = dt.files;
            opts.onFiles(input.files);

            // Shown last, because choosing files clears earlier messages.
            if (accepted.length < dropped.length) {
                ui.showMessage(
                    opts.messageId,
                    `${dropped.length - accepted.length} unsupported file(s) were ignored.`,
                    'warning'
                );
            }

            if (!opts.multiple && accepted.length > 1) {
                ui.showMessage(opts.messageId, `Only one file is used here — kept "${keep[0].name}".`, 'info');
            }
        });
    }

    /**
     * Swallow file drops that land outside a dropzone.
     *
     * Without this the browser navigates away to the dropped file, which
     * silently destroys the session — parsed deposits, processed keywords and
     * the generated-PDF history all vanish with no warning.
     */
    function initWindowDragGuard() {
        const insideZone = (target) =>
            target && target.closest && target.closest('#dropzone, #agreementDropzone');

        window.addEventListener('dragover', (e) => {
            if (insideZone(e.target)) return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
        });
        window.addEventListener('drop', (e) => {
            if (insideZone(e.target)) return;
            e.preventDefault();
            const hasFiles = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0;
            if (hasFiles) {
                ui.showMessage(
                    'step1Messages',
                    'Drop files onto one of the upload areas — the Plaid report zone or the agreement zone.',
                    'info'
                );
            }
        });
    }

    /** Read, validate, and store the agreement PDF. */
    async function loadAgreementFile(file) {
        const check = ++agreementCheck;
        if (!file) {
            state.data.agreement = { bytes: null, name: '' };
            ui.updateAgreementBadge('empty');
            return;
        }
        const reject = (reason) => {
            state.data.agreement = { bytes: null, name: '' };
            ui.updateAgreementBadge('error');
            ui.showMessage('step1Messages', `"${file.name}" ${reason}`, 'error');
            // Otherwise picking a repaired file with the same name does nothing.
            $('agreementFile').value = '';
        };
        state.data.agreement = { bytes: null, name: '', checking: true };
        ui.updateAgreementBadge('checking', file.name);
        try {
            const bytes = await file.arrayBuffer();
            if (check !== agreementCheck) return;
            if (!utils.looksLikePdf(bytes)) {
                reject('is not a PDF — it was not loaded.');
                return;
            }
            // Open it now rather than failing later, when a POD is generated.
            await pdf.checkAgreement(bytes);
            if (check !== agreementCheck) return;
            state.data.agreement = { bytes, name: file.name };
            ui.updateAgreementBadge('loaded', file.name);
        } catch (error) {
            if (check === agreementCheck) reject(error.message);
        }
    }

    function init() {
        ui.initTheme();
        $('themeToggle').addEventListener('click', ui.toggleTheme);

        // --- Step 1: file inputs ---
        initDropzone({
            zoneId: 'dropzone',
            inputId: 'excelFile',
            extensions: config.EXCEL_EXTENSIONS,
            multiple: true,
            messageId: 'step1Messages',
            rejectText: 'Only .xlsx / .xls files are accepted here.',
            onFiles: handleFilesSelected,
        });
        initDropzone({
            zoneId: 'agreementDropzone',
            inputId: 'agreementFile',
            extensions: ['.pdf'],
            multiple: false,
            messageId: 'step1Messages',
            rejectText: 'The agreement must be a .pdf file.',
            onFiles: (files) => loadAgreementFile(files[0]),
        });
        initWindowDragGuard();

        $('excelFile').addEventListener('change', handleFilesSelected);
        $('agreementFile').addEventListener('change', (e) => loadAgreementFile(e.target.files[0]));
        $('processBtn').addEventListener('click', processExcel);

        // --- Step 3: table controls ---
        $('viewFilteredBtn').addEventListener('click', () => ui.setViewMode('filtered'));
        $('viewOriginalBtn').addEventListener('click', () => ui.setViewMode('original'));

        $('tableSearch').addEventListener('input', (e) => {
            state.data.tableQuery = e.target.value;
            ui.renderDepositsTable();
        });
        $('minAmount').addEventListener('input', (e) => {
            const value = parseFloat(e.target.value);
            state.data.minAmount = isNaN(value) || value < 0 ? 0 : value;
            ui.renderCounts();
            ui.renderDepositsTable();
            ui.renderKeywordPreview();
        });

        // Sort headers and per-row exclude buttons are re-rendered on every
        // table update — delegate from the stable container.
        $('depositsTableContainer').addEventListener('click', (e) => {
            const sortBtn = e.target.closest('[data-sort-key]');
            if (sortBtn) {
                state.toggleSort(sortBtn.getAttribute('data-sort-key'));
                ui.renderDepositsTable();
                return;
            }
            const excludeBtn = e.target.closest('[data-exclude-uid]');
            if (excludeBtn && !generating) {
                const uid = excludeBtn.getAttribute('data-exclude-uid');
                const deposit = state.excludeDeposit(uid);
                if (!deposit) return;
                ui.renderCounts();
                ui.renderProcessedChips();
                ui.renderKeywordPreview();
                ui.removeRows([uid]);
                ui.showMessage(
                    'step4Messages',
                    `Excluded one deposit (${utils.formatCurrency(deposit._Amount_Numeric, deposit._currency)}). Restore it via the "${config.MANUAL_EXCLUDE_LABEL}" chip.`,
                    'info'
                );
            }
        });

        // --- Step 4: generation ---
        $('generateBtn').addEventListener('click', generatePOD);
        $('keywordInput').addEventListener('input', ui.renderKeywordPreview);
        $('keywordInput').addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                generatePOD();
            }
        });

        // Restore buttons are re-rendered with the chips — delegate once.
        $('processedChips').addEventListener('click', (e) => {
            const btn = e.target.closest('[data-restore-keyword]');
            if (!btn || generating) return;
            const keyword = btn.getAttribute('data-restore-keyword');
            const restored = state.restoreKeyword(keyword);
            ui.renderCounts();
            ui.renderDepositsTable();
            ui.renderProcessedChips();
            ui.renderKeywordPreview();
            ui.showMessage('step4Messages', `Restored ${restored.length} deposit(s) from "${keyword}" to the active list.`, 'info');
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})(window.POD = window.POD || {});
