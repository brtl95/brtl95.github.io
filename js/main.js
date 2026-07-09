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
            ui.showMessage(
                'step4Messages',
                alreadyProcessed > 0
                    ? `No active deposits match "${keyword}" — ${alreadyProcessed} matching deposit(s) were already processed. Restore that keyword chip to regenerate.`
                    : `No deposits found matching "${keyword}".`,
                'warning'
            );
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

            // HIDE MECHANIC — only after successful generation: matching
            // deposits leave the active list so the team never re-reviews
            // processed transactions.
            state.hideDeposits(matches, keyword);
            state.data.pdfCounter++;
            input.value = '';

            ui.renderCounts();
            ui.renderDepositsTable();
            ui.renderProcessedChips();
            ui.addGeneratedPdfItem({
                podFilename,
                mergedFilename: mergedDownloaded ? mergedFilename : null,
                infoLine:
                    `${stats.totalIncluded} of ${matches.length} matching deposit(s) included (largest first) ` +
                    `across ${fileCount} file(s) • Keyword: "${keyword}"` +
                    (stats.totalTrimmed > 0 ? ` • ${stats.totalTrimmed} lower-value row(s) omitted for the 1-page limit` : ''),
            });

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
                    `${matches.length} matching deposit(s) are now hidden from the active list.`,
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
    function initDropzone() {
        const dropzone = $('dropzone');
        const input = $('excelFile');

        dropzone.addEventListener('click', () => input.click());
        dropzone.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                input.click();
            }
        });
        ['dragenter', 'dragover'].forEach((evt) =>
            dropzone.addEventListener(evt, (e) => {
                e.preventDefault();
                e.stopPropagation();
                ui.setDropzoneActive(true);
            })
        );
        ['dragleave', 'drop'].forEach((evt) =>
            dropzone.addEventListener(evt, (e) => {
                e.preventDefault();
                e.stopPropagation();
                ui.setDropzoneActive(false);
            })
        );
        dropzone.addEventListener('drop', (e) => {
            const dropped = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
            if (dropped.length === 0) return;
            const excelFiles = dropped.filter((f) =>
                config.EXCEL_EXTENSIONS.some((ext) => f.name.toLowerCase().endsWith(ext))
            );
            if (excelFiles.length === 0) {
                ui.showMessage('step1Messages', 'Only .xlsx / .xls files are accepted.', 'warning');
                return;
            }
            if (excelFiles.length < dropped.length) {
                ui.showMessage('step1Messages', `${dropped.length - excelFiles.length} non-Excel file(s) were ignored.`, 'warning');
            }
            const dt = new DataTransfer();
            excelFiles.forEach((f) => dt.items.add(f));
            input.files = dt.files;
            handleFilesSelected();
        });
    }

    async function handleAgreementChange(e) {
        const file = e.target.files[0];
        if (!file) {
            state.data.agreement = { bytes: null, name: '' };
            ui.updateAgreementBadge('empty');
            return;
        }
        try {
            state.data.agreement = { bytes: await file.arrayBuffer(), name: file.name };
            ui.updateAgreementBadge('loaded', file.name);
        } catch (_) {
            state.data.agreement = { bytes: null, name: '' };
            ui.updateAgreementBadge('error');
        }
    }

    function init() {
        ui.initTheme();
        $('themeToggle').addEventListener('click', ui.toggleTheme);

        initDropzone();
        $('excelFile').addEventListener('change', handleFilesSelected);
        $('agreementFile').addEventListener('change', handleAgreementChange);
        $('agreementPickBtn').addEventListener('click', () => $('agreementFile').click());
        $('processBtn').addEventListener('click', processExcel);

        $('generateBtn').addEventListener('click', generatePOD);
        $('keywordInput').addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                generatePOD();
            }
        });

        $('viewFilteredBtn').addEventListener('click', () => ui.setViewMode('filtered'));
        $('viewOriginalBtn').addEventListener('click', () => ui.setViewMode('original'));

        // Restore buttons are re-rendered with the chips — delegate once.
        $('processedChips').addEventListener('click', (e) => {
            const btn = e.target.closest('[data-restore-keyword]');
            if (!btn) return;
            const keyword = btn.getAttribute('data-restore-keyword');
            const restored = state.restoreKeyword(keyword);
            ui.renderCounts();
            ui.renderDepositsTable();
            ui.renderProcessedChips();
            ui.showMessage('step4Messages', `Restored ${restored} deposit(s) from "${keyword}" to the active list.`, 'info');
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})(window.POD = window.POD || {});
