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

    // -----------------------------------------------------------------
    // Reset
    // -----------------------------------------------------------------
    /**
     * Return to a clean slate for a new batch of files.
     * Parity with the original tool: the agreement PDF deliberately survives
     * so one agreement can be reused across batches.
     */
    function resetApplication({ clearFileInput = false } = {}) {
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
        state.resetData();
        state.data.clientName = clientName;
        ui.setProcessing(true);

        try {
            const { files: parsedFiles, deposits } = await parser.processFiles(files);

            if (deposits.length === 0) {
                ui.showMessage('step1Messages', 'No positive transactions (deposits) found in any of the files.', 'warning');
                return;
            }

            state.data.files = parsedFiles;
            state.data.deposits = deposits;

            ui.refreshDataViews();
            ui.revealResults();
            ui.showMessage(
                'step1Messages',
                `Loaded ${deposits.length} deposits from ${parsedFiles.length} file(s).`,
                'success'
            );
            $('step2').scrollIntoView({ behavior: 'smooth', block: 'start' });
        } catch (error) {
            // Reset first, then report — the original showed the error and
            // immediately wiped it during its own reset.
            resetApplication({ clearFileInput: true });
            ui.showMessage('step1Messages', `Error: ${error.message}`, 'error');
        } finally {
            ui.setProcessing(false);
        }
    }

    // -----------------------------------------------------------------
    // Step 4 — POD generation + hide mechanic
    // -----------------------------------------------------------------
    async function generatePOD() {
        const input = $('keywordInput');
        const keyword = input.value.trim();
        if (!keyword) {
            ui.showMessage('step4Messages', 'Please enter a keyword.', 'warning');
            return;
        }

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
            const alreadyProcessed = state.matchHidden(keyword).length;
            const belowMin = state.matchBelowThreshold(keyword).length;
            let reason = `No deposits found matching "${keyword}".`;
            if (alreadyProcessed > 0) {
                reason = `No active deposits match "${keyword}" — ${alreadyProcessed} matching deposit(s) were already processed. Restore that keyword chip to regenerate.`;
            } else if (belowMin > 0) {
                reason = `No active deposits match "${keyword}" — ${belowMin} matching deposit(s) are held out by the minimum-amount filter. Lower or clear it to include them.`;
            }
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
        generateBtn.disabled = true;
        try {
            const { doc, stats } = pdf.buildPodDocument(groups, state.data.files);

            const safeKeyword = utils.sanitizeForFilename(keyword, config.MAX_KEYWORD_FILENAME_LEN).toUpperCase();
            const safeClient = utils.sanitizeForFilename(state.data.clientName, config.MAX_CLIENT_FILENAME_LEN).toUpperCase();
            const podFilename = `${safeClient}_${safeKeyword}_POD_${state.data.pdfCounter}.pdf`;
            const mergedFilename = `${safeClient}_${safeKeyword}_AGREEMENT_POD_${state.data.pdfCounter}.pdf`;

            const podBytes = new Uint8Array(doc.output('arraybuffer'));
            utils.downloadBytes(podBytes, podFilename);

            let mergedDownloaded = false;
            if (state.data.agreement.bytes) {
                try {
                    const mergedBytes = await pdf.mergeAgreementWithPOD(state.data.agreement.bytes, podBytes);
                    utils.downloadBytes(mergedBytes, mergedFilename);
                    mergedDownloaded = true;
                } catch (mergeError) {
                    ui.showMessage('step4Messages', `POD generated, but the agreement merge failed: ${mergeError.message}`, 'warning');
                }
            }

            // HIDE MECHANIC — only after successful generation, and only for
            // deposits that ACTUALLY PRINTED. Rows the one-page limit trimmed
            // never appeared in a filing, so they stay active (flagged
            // "Trimmed" in the audit view) and can go in a follow-up POD.
            state.hideDeposits(stats.printed, keyword);
            state.markTrimmed(stats.trimmed, keyword);
            state.data.pdfCounter++;
            input.value = '';

            const printedTotal = utils.formatCurrency(
                state.sumAmounts(stats.printed),
                stats.printed.length > 0 ? stats.printed[0]._currency : ''
            );

            ui.renderCounts();
            ui.renderProcessedChips();
            ui.renderKeywordPreview();
            ui.addGeneratedPdfItem({
                podFilename,
                mergedFilename: mergedDownloaded ? mergedFilename : null,
                infoLine:
                    `${stats.totalIncluded} of ${matches.length} matching deposit(s) included (largest first) ` +
                    `across ${fileCount} file(s) • Keyword: "${keyword}"`,
                totalLine: `Total deposits shown in this POD: ${printedTotal}`,
                trimmed: stats.trimmed,
            });

            // Animate only the printed rows out, preserving scroll position.
            ui.removeRows(stats.printed.map((d) => d._uid));

            if (stats.forcedFiles > 0) {
                ui.showMessage(
                    'step4Messages',
                    `${stats.forcedFiles} file section(s) had an unusually large Asset Summary — one transaction row was kept, but verify the page layout.`,
                    'warning'
                );
            }
            ui.showMessage(
                'step4Messages',
                `Generated ${podFilename}${mergedDownloaded ? ` + ${mergedFilename}` : ''}. ` +
                    `${stats.printed.length} printed deposit(s) hidden from the active list` +
                    (stats.totalTrimmed > 0
                        ? `; ${stats.totalTrimmed} trimmed row(s) kept active for a follow-up POD.`
                        : '.'),
                'success'
            );
        } catch (error) {
            ui.showMessage('step4Messages', `Error generating PDF: ${error.message}`, 'error');
        } finally {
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
            if (accepted.length < dropped.length) {
                ui.showMessage(
                    opts.messageId,
                    `${dropped.length - accepted.length} unsupported file(s) were ignored.`,
                    'warning'
                );
            }

            const keep = opts.multiple ? accepted : accepted.slice(0, 1);
            if (!opts.multiple && accepted.length > 1) {
                ui.showMessage(opts.messageId, `Only one file is used here — kept "${keep[0].name}".`, 'info');
            }

            // Route through the input's files so dropped and browsed files
            // follow the exact same downstream code path.
            const dt = new DataTransfer();
            keep.forEach((f) => dt.items.add(f));
            input.files = dt.files;
            opts.onFiles(input.files);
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
        if (!file) {
            state.data.agreement = { bytes: null, name: '' };
            ui.updateAgreementBadge('empty');
            return;
        }
        try {
            const bytes = await file.arrayBuffer();
            // Verify the magic bytes now rather than failing later, mid-merge,
            // after a POD has already downloaded.
            if (!utils.looksLikePdf(bytes)) {
                state.data.agreement = { bytes: null, name: '' };
                ui.updateAgreementBadge('error');
                ui.showMessage(
                    'step1Messages',
                    `"${file.name}" is not a readable PDF — it was not loaded.`,
                    'error'
                );
                return;
            }
            state.data.agreement = { bytes, name: file.name };
            ui.updateAgreementBadge('loaded', file.name);
        } catch (_) {
            state.data.agreement = { bytes: null, name: '' };
            ui.updateAgreementBadge('error');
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
            if (excludeBtn) {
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
            if (!btn) return;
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
