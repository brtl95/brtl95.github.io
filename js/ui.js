/**
 * POD Generator — UI rendering.
 *
 * Everything that draws into the DOM lives here: toast messages, account
 * summary cards, the deposits table (filtered/original views), processed
 * keyword chips, the generated-PDF list, and theme handling.
 *
 * All spreadsheet-derived values and user-typed keywords pass through
 * `utils.escapeHtml` before touching `innerHTML` — workbook cells are
 * untrusted input.
 */
(function (POD) {
    'use strict';

    const { config, state, utils } = POD;
    const esc = utils.escapeHtml;
    const $ = (id) => document.getElementById(id);

    // -----------------------------------------------------------------
    // Reusable class bundles + SVG icons
    // -----------------------------------------------------------------
    const TH_BASE =
        'sticky top-0 z-10 whitespace-nowrap border-b border-slate-200 bg-slate-50 px-4 py-3 text-left ' +
        'text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 ' +
        'dark:bg-slate-900 dark:text-slate-400';
    const TD_BASE = 'border-b border-slate-100 px-4 py-2.5 align-top dark:border-slate-800/60';

    const SEG_BASE =
        'rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors focus:outline-none ' +
        'focus-visible:ring-2 focus-visible:ring-indigo-500';
    const SEG_ACTIVE = 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white';
    const SEG_INACTIVE = 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200';

    const icon = (path, cls) =>
        `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.8" ` +
        `stroke="currentColor" class="${cls}" aria-hidden="true"><path stroke-linecap="round" ` +
        `stroke-linejoin="round" d="${path}"/></svg>`;

    const ICONS = {
        bank: 'M12 21v-8.25M15.75 21v-8.25M8.25 21v-8.25M3 9l9-6 9 6m-1.5 12V10.332A48.36 48.36 0 0012 9.75c-2.551 0-5.056.2-7.5.582V21M3 21h18M12 6.75h.008v.008H12V6.75z',
        doc: 'M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z',
        check: 'M4.5 12.75l6 6 9-13.5',
    };

    const TOAST = {
        success: { wrap: 'border-emerald-300/70 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200', icon: '✔' },
        error: { wrap: 'border-rose-300/70 bg-rose-50 text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200', icon: '✕' },
        warning: { wrap: 'border-amber-300/70 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200', icon: '⚠' },
        info: { wrap: 'border-sky-300/70 bg-sky-50 text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200', icon: 'ℹ' },
    };

    // -----------------------------------------------------------------
    // Toast messages
    // -----------------------------------------------------------------
    /** Show an auto-dismissing status message inside a section's message area. */
    function showMessage(containerId, message, type = 'info') {
        const container = $(containerId);
        if (!container) return;
        const style = TOAST[type] || TOAST.info;

        const div = document.createElement('div');
        div.className = `toast-enter mt-3 flex items-start gap-2.5 rounded-lg border px-4 py-3 text-sm font-medium ${style.wrap}`;
        div.setAttribute('role', type === 'error' ? 'alert' : 'status');
        const iconSpan = document.createElement('span');
        iconSpan.className = 'mt-0.5 text-xs leading-5';
        iconSpan.setAttribute('aria-hidden', 'true');
        iconSpan.textContent = style.icon;
        const textSpan = document.createElement('span');
        textSpan.textContent = message; // textContent — no markup injection
        div.append(iconSpan, textSpan);

        container.appendChild(div);
        setTimeout(() => {
            div.classList.add('toast-leave');
            setTimeout(() => div.remove(), 260);
        }, config.MESSAGE_TIMEOUT_MS);
    }

    // -----------------------------------------------------------------
    // Step 1 — file selection widgets
    // -----------------------------------------------------------------
    function renderSelectedFiles(fileList) {
        const box = $('fileList');
        const files = Array.from(fileList || []);
        box.classList.toggle('hidden', files.length === 0);
        box.innerHTML = files
            .map(
                (f) => `
            <li class="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700/80 dark:bg-slate-800/60">
                ${icon(ICONS.doc, 'h-4 w-4 shrink-0 text-indigo-500 dark:text-indigo-400')}
                <span class="min-w-0 flex-1 truncate font-medium text-slate-700 dark:text-slate-200" title="${esc(f.name)}">${esc(f.name)}</span>
                <span class="shrink-0 font-mono text-[11px] text-slate-400 dark:text-slate-500">${utils.formatFileSize(f.size)}</span>
            </li>`
            )
            .join('');
    }

    function setDropzoneActive(active) {
        const dz = $('dropzone');
        dz.classList.toggle('border-indigo-500', active);
        dz.classList.toggle('bg-indigo-50/70', active);
        dz.classList.toggle('dark:bg-indigo-500/10', active);
    }

    /** @param {'empty'|'loaded'|'error'} status */
    function updateAgreementBadge(status, name) {
        const badge = $('agreementBadge');
        const styles = {
            empty: 'border-slate-200 bg-slate-100 text-slate-500 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-400',
            loaded: 'border-emerald-300/70 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300',
            error: 'border-amber-300/70 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300',
        };
        badge.className = `mt-2 inline-flex max-w-full items-center gap-1.5 truncate rounded-full border px-3 py-1 text-xs font-semibold ${styles[status]}`;
        badge.textContent =
            status === 'loaded' ? `✔ ${name} — will be merged with each POD`
            : status === 'error' ? '⚠ Could not read the agreement file'
            : 'No agreement selected — PODs download unmerged';
        badge.title = status === 'loaded' ? name : '';
    }

    function setProcessing(isProcessing) {
        const btn = $('processBtn');
        btn.disabled = isProcessing;
        $('processBtnSpinner').classList.toggle('hidden', !isProcessing);
        $('processBtnLabel').textContent = isProcessing ? 'Processing…' : 'Process Excel File(s)';
    }

    // -----------------------------------------------------------------
    // Step 2 — account summary cards
    // -----------------------------------------------------------------
    /** A label/value row inside an account card. */
    function kvRow(label, value) {
        return `
        <div class="flex gap-3 text-sm">
            <dt class="w-16 shrink-0 pt-px text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">${label}</dt>
            <dd class="min-w-0 flex-1 break-words text-slate-700 dark:text-slate-200">${value ? esc(value) : '<span class="text-slate-400 dark:text-slate-600">—</span>'}</dd>
        </div>`;
    }

    function renderAccountCards() {
        const grid = $('accountCardsGrid');
        const { files, deposits } = state.data;

        grid.innerHTML = files
            .map((file, idx) => {
                // headers are REQUIRED_ASSET_COLS order: institution, mask, name, names, addresses, emails
                const [instCol, maskCol, acctCol, namesCol, addrCol, emailCol] = file.asset.headers;
                const depositCount = deposits.filter((d) => d._fileIndex === idx).length;
                const institution = file.asset.data[0] ? String(file.asset.data[0][instCol] || '') : '';

                const accountBlocks = file.asset.data
                    .map((row) => {
                        const mask = String(row[maskCol] || '').trim();
                        return `
                    <div class="space-y-2.5">
                        <div class="flex flex-wrap items-center gap-2">
                            <span class="min-w-0 truncate text-sm font-semibold text-slate-800 dark:text-slate-100" title="${esc(row[acctCol])}">${esc(row[acctCol]) || 'Account'}</span>
                            ${mask ? `<span class="shrink-0 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono text-xs font-bold tracking-wider text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300">•••• ${esc(mask)}</span>` : ''}
                        </div>
                        <dl class="space-y-1.5">
                            ${kvRow('Holder', row[namesCol])}
                            ${kvRow('Address', row[addrCol])}
                            ${kvRow('Email', row[emailCol])}
                        </dl>
                    </div>`;
                    })
                    .join('<div class="my-4 border-t border-dashed border-slate-200 dark:border-slate-700/60"></div>');

                return `
            <article class="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                <header class="mb-4 flex items-center gap-3">
                    <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-indigo-600/10 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
                        ${icon(ICONS.bank, 'h-5 w-5')}
                    </span>
                    <div class="min-w-0">
                        <h3 class="truncate text-base font-semibold tracking-tight text-slate-900 dark:text-white" title="${esc(institution)}">${esc(institution) || 'Institution'}</h3>
                        <p class="truncate text-xs text-slate-400 dark:text-slate-500" title="${esc(file.fileName)}">${esc(file.fileName)}</p>
                    </div>
                </header>
                <div class="flex-1">${accountBlocks || '<p class="text-sm text-slate-400">No account rows found.</p>'}</div>
                <footer class="mt-4 border-t border-slate-100 pt-3 text-xs font-medium text-slate-400 dark:border-slate-800 dark:text-slate-500">
                    ${depositCount} deposit${depositCount === 1 ? '' : 's'} detected in this report
                </footer>
            </article>`;
            })
            .join('');
    }

    // -----------------------------------------------------------------
    // Step 3 — deposits table
    // -----------------------------------------------------------------
    function emptyPanel(title, subtitle) {
        return `
        <div class="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 px-6 py-14 text-center dark:border-slate-700">
            <span class="grid h-11 w-11 place-items-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
                ${icon(ICONS.check, 'h-5 w-5')}
            </span>
            <p class="text-sm font-semibold text-slate-700 dark:text-slate-200">${title}</p>
            <p class="max-w-md text-xs leading-relaxed text-slate-400 dark:text-slate-500">${subtitle}</p>
        </div>`;
    }

    function renderCounts() {
        const total = state.data.deposits.length;
        const active = state.activeDeposits().length;
        const processed = total - active;
        const chip = (label, value, dot) => `
            <span class="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-500 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400">
                <span class="h-1.5 w-1.5 rounded-full ${dot}"></span>${label}
                <span class="font-bold text-slate-800 dark:text-slate-100">${value}</span>
            </span>`;
        $('depositCounts').innerHTML =
            chip('Total', total, 'bg-slate-400 dark:bg-slate-500') +
            chip('Active', active, 'bg-emerald-500') +
            chip('Processed', processed, 'bg-amber-500');
    }

    /** Sync the segmented Filtered/Original control with state. */
    function updateViewToggle() {
        const mode = state.data.viewMode;
        const filteredBtn = $('viewFilteredBtn');
        const originalBtn = $('viewOriginalBtn');
        filteredBtn.className = `${SEG_BASE} ${mode === 'filtered' ? SEG_ACTIVE : SEG_INACTIVE}`;
        originalBtn.className = `${SEG_BASE} ${mode === 'original' ? SEG_ACTIVE : SEG_INACTIVE}`;
        filteredBtn.setAttribute('aria-pressed', String(mode === 'filtered'));
        originalBtn.setAttribute('aria-pressed', String(mode === 'original'));
    }

    function setViewMode(mode) {
        state.data.viewMode = mode;
        updateViewToggle();
        renderDepositsTable();
    }

    function renderDepositsTable() {
        const container = $('depositsTableContainer');
        const mode = state.data.viewMode;
        const rows = mode === 'original' ? state.data.deposits : state.activeDeposits();

        if (state.data.deposits.length === 0) {
            container.innerHTML = '<p class="py-8 text-center text-sm text-slate-400">No deposits found.</p>';
            return;
        }
        if (rows.length === 0) {
            container.innerHTML = emptyPanel(
                'All deposits processed',
                'Every active deposit has been captured in a generated POD. Switch to the Original view to audit the full list, or restore a processed keyword below.'
            );
            return;
        }

        const showStatus = mode === 'original';
        const auditBanner = showStatus
            ? `<div class="flex items-center gap-2 rounded-t-xl border-x border-t border-amber-300/60 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-800 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300">
                   <span aria-hidden="true">⚠</span> Audit view — read-only reference of every detected deposit. POD generation always uses the Filtered (active) list.
               </div>`
            : '';

        const headCells =
            `<th scope="col" class="${TH_BASE}">Date</th>` +
            `<th scope="col" class="${TH_BASE} text-right">Amount</th>` +
            `<th scope="col" class="${TH_BASE}">Original Description</th>` +
            `<th scope="col" class="${TH_BASE}">Source File</th>` +
            (showStatus ? `<th scope="col" class="${TH_BASE}">Status</th>` : '');

        const bodyRows = rows
            .map((d) => {
                const dimmed = showStatus && d._hidden ? ' opacity-55' : '';
                const statusCell = !showStatus
                    ? ''
                    : `<td class="${TD_BASE} whitespace-nowrap">${
                          d._hidden
                              ? `<span class="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300">Processed · ${esc(d._hiddenBy)}</span>`
                              : '<span class="text-[11px] font-medium text-slate-400 dark:text-slate-500">Active</span>'
                      }</td>`;
                return `
            <tr class="transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50${dimmed}">
                <td class="${TD_BASE} whitespace-nowrap font-mono text-xs text-slate-600 dark:text-slate-300">${esc(utils.formatDateUS(d._dateRaw))}</td>
                <td class="${TD_BASE} whitespace-nowrap text-right font-mono text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">${esc(utils.formatCurrency(d._Amount_Numeric, d._currency))}</td>
                <td class="${TD_BASE} text-sm text-slate-700 dark:text-slate-200"><span class="block max-w-xl truncate" title="${esc(d._desc)}">${esc(d._desc) || '<span class="text-slate-400 dark:text-slate-600">—</span>'}</span></td>
                <td class="${TD_BASE} text-xs text-slate-500 dark:text-slate-400"><span class="block max-w-[13rem] truncate" title="${esc(d._fileName)}">${esc(d._fileName)}</span></td>
                ${statusCell}
            </tr>`;
            })
            .join('');

        container.innerHTML = `
            ${auditBanner}
            <div class="max-h-[32rem] overflow-auto ${showStatus ? 'rounded-b-xl border-x border-b' : 'rounded-xl border'} border-slate-200 dark:border-slate-800">
                <table class="w-full border-collapse text-left">
                    <thead><tr>${headCells}</tr></thead>
                    <tbody class="bg-white dark:bg-slate-900/40">${bodyRows}</tbody>
                </table>
            </div>`;
    }

    // -----------------------------------------------------------------
    // Step 4 — processed keyword chips + generated PDFs
    // -----------------------------------------------------------------
    function renderProcessedChips() {
        const wrap = $('processedChipsWrap');
        const box = $('processedChips');
        const list = state.data.processedKeywords;

        wrap.classList.toggle('hidden', list.length === 0);
        box.innerHTML = list
            .map(
                (p) => `
            <span class="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 py-1 pl-3 pr-1.5 text-xs font-semibold text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300">
                ${esc(p.keyword)}
                <span class="rounded-full bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300">${p.count}</span>
                <button type="button" data-restore-keyword="${esc(p.keyword)}"
                    class="grid h-5 w-5 place-items-center rounded-full text-indigo-400 transition-colors hover:bg-indigo-200 hover:text-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:hover:bg-indigo-500/30 dark:hover:text-white"
                    title="Restore these deposits to the active list" aria-label="Restore keyword ${esc(p.keyword)}">×</button>
            </span>`
            )
            .join('');
    }

    function addGeneratedPdfItem({ podFilename, mergedFilename, infoLine }) {
        const list = $('generatedPdfsList');
        const item = document.createElement('div');
        item.className =
            'toast-enter flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900/60';
        item.innerHTML = `
            <span class="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
                ${icon(ICONS.check, 'h-4 w-4')}
            </span>
            <div class="min-w-0">
                <p class="truncate font-mono text-sm font-semibold text-slate-800 dark:text-slate-100" title="${esc(podFilename)}">${esc(podFilename)}</p>
                ${mergedFilename ? `<p class="mt-0.5 truncate font-mono text-xs font-medium text-indigo-600 dark:text-indigo-400" title="${esc(mergedFilename)}">+ ${esc(mergedFilename)} <span class="font-sans text-slate-400 dark:text-slate-500">(agreement merged)</span></p>` : ''}
                <p class="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">${esc(infoLine)}</p>
            </div>`;
        list.prepend(item);
    }

    // -----------------------------------------------------------------
    // Section visibility / bulk refresh
    // -----------------------------------------------------------------
    function revealResults() {
        ['step2', 'step3', 'step4'].forEach((id) => $(id).classList.remove('hidden'));
    }

    function resetUiForNewFiles() {
        ['step2', 'step3', 'step4'].forEach((id) => $(id).classList.add('hidden'));
        $('accountCardsGrid').innerHTML = '';
        $('depositsTableContainer').innerHTML = '';
        $('generatedPdfsList').innerHTML = '';
        $('processedChips').innerHTML = '';
        $('processedChipsWrap').classList.add('hidden');
        $('depositCounts').innerHTML = '';
        $('step1Messages').innerHTML = '';
        $('step4Messages').innerHTML = '';
        updateViewToggle();
    }

    /** Re-render every data-driven view after a successful parse. */
    function refreshDataViews() {
        renderAccountCards();
        renderCounts();
        updateViewToggle();
        renderDepositsTable();
        renderProcessedChips();
    }

    // -----------------------------------------------------------------
    // Theme
    // -----------------------------------------------------------------
    function applyTheme(theme) {
        const dark = theme !== 'light';
        document.documentElement.classList.toggle('dark', dark);
        try {
            localStorage.setItem(config.THEME_STORAGE_KEY, dark ? 'dark' : 'light');
        } catch (_) { /* private browsing — theme just won't persist */ }
        $('themeIconSun').classList.toggle('hidden', !dark);
        $('themeIconMoon').classList.toggle('hidden', dark);
    }

    /** Dark is the default; an explicit "light" choice is respected. */
    function initTheme() {
        let saved = null;
        try {
            saved = localStorage.getItem(config.THEME_STORAGE_KEY);
        } catch (_) { /* ignore */ }
        applyTheme(saved === 'light' ? 'light' : 'dark');
    }

    function toggleTheme() {
        applyTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark');
    }

    POD.ui = Object.freeze({
        showMessage,
        renderSelectedFiles,
        setDropzoneActive,
        updateAgreementBadge,
        setProcessing,
        renderAccountCards,
        renderCounts,
        renderDepositsTable,
        renderProcessedChips,
        addGeneratedPdfItem,
        setViewMode,
        updateViewToggle,
        revealResults,
        resetUiForNewFiles,
        refreshDataViews,
        initTheme,
        toggleTheme,
    });
})(window.POD = window.POD || {});
