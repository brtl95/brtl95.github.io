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

    /** Highlight a dropzone while a drag hovers over it. */
    function setDropzoneActive(elementId, active) {
        const dz = $(elementId);
        if (!dz) return;
        dz.classList.toggle('border-indigo-500', active);
        dz.classList.toggle('bg-indigo-50/70', active);
        dz.classList.toggle('dark:bg-indigo-500/10', active);
    }

    /** @param {'empty'|'checking'|'loaded'|'error'} status */
    function updateAgreementBadge(status, name) {
        const badge = $('agreementBadge');
        const styles = {
            empty: 'border-slate-200 bg-slate-100 text-slate-500 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-400',
            checking: 'border-slate-200 bg-slate-100 text-slate-500 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-400',
            loaded: 'border-emerald-300/70 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300',
            error: 'border-amber-300/70 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300',
        };
        badge.className = `mt-2 inline-flex max-w-full items-center gap-1.5 truncate rounded-full border px-3 py-1 text-xs font-semibold ${styles[status]}`;
        badge.textContent =
            status === 'loaded' ? `✔ ${name} — will be merged with each POD`
            : status === 'checking' ? `Checking ${name}…`
            : status === 'error' ? '⚠ Agreement not loaded — PODs download unmerged'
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

    /** What the parser skipped. Stays on screen until the next load. */
    function renderParseWarnings() {
        const list = state.data.warnings;
        const box = $('parseWarnings');
        box.classList.toggle('hidden', list.length === 0);
        box.innerHTML = list.length === 0 ? '' : `
            <p class="font-semibold">Check these before generating PODs</p>
            <ul class="mt-1.5 list-disc space-y-1 pl-5">${list.map((w) => `<li class="break-words">${esc(w)}</li>`).join('')}</ul>`;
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
        const excluded = state.data.deposits.filter(state.isExcluded).length;
        const processed = state.hiddenDeposits().length - excluded;
        const heldBack = total - active - processed - excluded; // below the amount threshold
        const chip = (label, value, dot, title = '') => `
            <span class="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-500 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400"${title ? ` title="${title}"` : ''}>
                <span class="h-1.5 w-1.5 rounded-full ${dot}"></span>${label}
                <span class="font-bold text-slate-800 dark:text-slate-100">${value}</span>
            </span>`;
        $('depositCounts').innerHTML =
            chip('Total', total, 'bg-slate-400 dark:bg-slate-500') +
            chip('Active', active, 'bg-emerald-500') +
            chip('Processed', processed, 'bg-amber-500') +
            (excluded > 0 ? chip('Excluded', excluded, 'bg-rose-400', 'Set aside by hand — not in any POD') : '') +
            (heldBack > 0
                ? chip('Below min', heldBack, 'bg-slate-300 dark:bg-slate-600', 'Held out by the minimum-amount filter')
                : '');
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

    /**
     * Switch view mode. The column set and container chrome differ between
     * views, so the shell is rebuilt here — scroll resets to the top on
     * purpose, because the row set changes meaning.
     */
    function setViewMode(mode) {
        state.data.viewMode = mode;
        updateViewToggle();
        renderDepositsTable({ rebuildShell: true });
    }

    /** Sortable column headers (Status is informational only). */
    const SORT_COLUMNS = [
        { key: 'date', label: 'Date', extra: '' },
        { key: 'amount', label: 'Amount', extra: ' text-right' },
        { key: 'description', label: 'Original Description', extra: '' },
        { key: 'file', label: 'Source File', extra: '' },
    ];

    function headCellsHtml(showStatus) {
        const { key: sortKey, dir } = state.data.sort;
        const arrow = (k) =>
            k === sortKey
                ? `<span class="ml-1 text-[10px] text-indigo-500 dark:text-indigo-400" aria-hidden="true">${dir === 'asc' ? '▲' : '▼'}</span>`
                : '<span class="ml-1 text-[10px] opacity-0 transition-opacity group-hover:opacity-40" aria-hidden="true">▼</span>';

        return (
            SORT_COLUMNS.map(
                (col) => `
            <th scope="col" class="${TH_BASE}${col.extra} p-0" aria-sort="${col.key === sortKey ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}">
                <button type="button" data-sort-key="${col.key}"
                    class="group flex w-full items-center${col.extra.includes('right') ? ' justify-end' : ''} gap-0.5 px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-wider transition-colors hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500 dark:hover:text-slate-200"
                    title="Sort by ${col.label}">${col.label}${arrow(col.key)}</button>
            </th>`
            ).join('') +
            (showStatus ? `<th scope="col" class="${TH_BASE}">Status</th>` : `<th scope="col" class="${TH_BASE} w-10"><span class="sr-only">Actions</span></th>`)
        );
    }

    /** Markup for a single deposit row. */
    function rowHtml(d, showStatus) {
        const dimmed = showStatus && d._hidden ? ' opacity-55' : '';
        const trimmedFlag =
            d._trimmed && !d._hidden
                ? `<span class="ml-2 inline-flex shrink-0 items-center rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 align-middle text-[10px] font-semibold text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300" title="Matched &quot;${esc(d._trimmedBy)}&quot; but omitted from that POD by the 1-page limit — still active">Trimmed · ${esc(d._trimmedBy)}</span>`
                : '';

        const lastCell = showStatus
            ? `<td class="${TD_BASE} whitespace-nowrap">${
                  d._hidden
                      ? `<span class="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300">${state.isExcluded(d) ? 'Excluded by hand' : `Processed · ${esc(d._hiddenBy)}`}</span>`
                      : state.belowThreshold(d)
                        ? '<span class="text-[11px] font-medium text-slate-400 dark:text-slate-500">Below min</span>'
                        : '<span class="text-[11px] font-medium text-slate-400 dark:text-slate-500">Active</span>'
              }</td>`
            : `<td class="${TD_BASE} text-right">
                   <button type="button" data-exclude-uid="${esc(d._uid)}"
                       class="grid h-6 w-6 place-items-center rounded-md text-slate-300 opacity-0 transition-all hover:bg-rose-100 hover:text-rose-600 focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 group-hover:opacity-100 dark:text-slate-600 dark:hover:bg-rose-500/20 dark:hover:text-rose-400"
                       title="Exclude this deposit from the active list" aria-label="Exclude this deposit">×</button>
               </td>`;

        return `
            <tr data-uid="${esc(d._uid)}" class="group transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50${dimmed}">
                <td class="${TD_BASE} whitespace-nowrap font-mono text-xs text-slate-600 dark:text-slate-300">${esc(utils.formatDateUS(d._dateRaw))}</td>
                <td class="${TD_BASE} whitespace-nowrap text-right font-mono text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">${esc(utils.formatCurrency(d._Amount_Numeric, d._currency))}</td>
                <td class="${TD_BASE} whitespace-normal break-words text-sm leading-snug text-slate-700 dark:text-slate-200">${esc(d._desc) || '<span class="text-slate-400 dark:text-slate-600">—</span>'}${trimmedFlag}</td>
                <td class="${TD_BASE} min-w-[11rem] whitespace-normal break-all text-xs leading-snug text-slate-500 dark:text-slate-400">${esc(d._fileName)}</td>
                ${lastCell}
            </tr>`;
    }

    /** Overlay shown in place of rows when a state has nothing to list. */
    function setTableNotice(html) {
        $('depositsTableContainer').innerHTML = html;
    }

    /**
     * Render the deposits table.
     *
     * The scrollable shell is created ONCE and only `<tbody>` is swapped on
     * subsequent calls, so the user's scroll position survives re-renders.
     * (The original rewrote the whole container, which destroyed the
     * scrolling element and snapped the view back to the top on every
     * generate / restore / filter action.)
     *
     * @param {{ rebuildShell?: boolean }} [options]
     */
    function renderDepositsTable(options = {}) {
        const container = $('depositsTableContainer');
        const showStatus = state.data.viewMode === 'original';
        const rows = state.visibleDeposits();

        if (state.data.deposits.length === 0) {
            setTableNotice('<p class="py-8 text-center text-sm text-slate-400">No deposits found.</p>');
            return;
        }
        if (rows.length === 0) {
            const belowMin = state.data.deposits.some((d) => !d._hidden && state.belowThreshold(d));
            setTableNotice(
                state.data.tableQuery.trim()
                    ? emptyPanel(
                          'No matching rows',
                          `Nothing in this view matches “${esc(state.data.tableQuery.trim())}”. Clear the search box to see the full list.`
                      )
                    : belowMin
                      ? emptyPanel(
                          'No deposits above the minimum amount',
                          'The remaining deposits are held out by the minimum amount. Lower or clear it to see them.'
                      )
                      : emptyPanel(
                          state.data.deposits.some(state.isExcluded) ? 'No active deposits left' : 'All deposits processed',
                          state.data.deposits.some(state.isExcluded)
                              ? 'Some deposits were excluded by hand and are not in any POD. Switch to the Original view to see which, or restore them below.'
                              : 'Every active deposit has been captured in a generated POD. Switch to the Original view to audit the full list, or restore a processed keyword below.'
                      )
            );
            return;
        }

        const shell = container.querySelector('[data-table-shell]');
        const bodyHtml = rows.map((d) => rowHtml(d, showStatus)).join('');

        // Reuse the existing shell (preserving scrollTop) whenever the view's
        // structure is unchanged; otherwise build it fresh.
        if (shell && !options.rebuildShell) {
            shell.querySelector('thead tr').innerHTML = headCellsHtml(showStatus);
            shell.querySelector('tbody').innerHTML = bodyHtml;
            return;
        }

        const auditBanner = showStatus
            ? `<div class="flex items-center gap-2 rounded-t-xl border-x border-t border-amber-300/60 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-800 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300">
                   <span aria-hidden="true">⚠</span> Audit view — read-only reference of every detected deposit. POD generation always uses the Filtered (active) list.
               </div>`
            : '';

        container.innerHTML = `
            ${auditBanner}
            <div data-table-shell class="max-h-[32rem] overflow-auto ${showStatus ? 'rounded-b-xl border-x border-b' : 'rounded-xl border'} border-slate-200 dark:border-slate-800">
                <table class="w-full border-collapse text-left">
                    <thead><tr>${headCellsHtml(showStatus)}</tr></thead>
                    <tbody class="bg-white dark:bg-slate-900/40">${bodyHtml}</tbody>
                </table>
            </div>`;
    }

    /**
     * Fade out specific rows, then re-render in place.
     *
     * Keeps the scroll position steady (rows are removed from a live shell,
     * never a rebuilt one) and gives the user a visible cue for what left the
     * list instead of a silent jump.
     */
    function removeRows(uids, onDone) {
        const container = $('depositsTableContainer');
        const shell = container.querySelector('[data-table-shell]');
        const targets = (uids || [])
            .map((uid) => shell && shell.querySelector(`tr[data-uid="${uid}"]`))
            .filter(Boolean);

        if (targets.length === 0) {
            renderDepositsTable();
            if (onDone) onDone();
            return;
        }
        targets.forEach((tr) => tr.classList.add('row-leaving'));
        setTimeout(() => {
            renderDepositsTable();
            if (onDone) onDone();
        }, config.ROW_FADE_MS);
    }

    /** Live feedback for the keyword box: match count + total value. */
    function renderKeywordPreview() {
        const box = $('keywordPreview');
        const input = $('keywordInput').value.trim();
        if (!input) {
            box.innerHTML = '';
            return;
        }

        const matches = state.matchActive(input);
        const inactive = state.countInactive(input);
        const extras = [
            inactive.processed > 0 ? `${inactive.processed} already processed` : '',
            inactive.excluded > 0 ? `${inactive.excluded} manually excluded` : '',
            inactive.belowMin > 0 ? `${inactive.belowMin} below the minimum amount` : '',
        ].filter(Boolean);

        if (matches.length === 0) {
            const reason = extras.length > 0 ? `no active matches — ${extras.join(', ')}` : 'no deposits match';
            box.innerHTML = `<span class="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400"><span aria-hidden="true">⚠</span>${esc(reason)}</span>`;
            return;
        }

        const total = state.formatTotal(matches);
        box.innerHTML = `
            <span class="inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                <span class="font-semibold text-emerald-600 dark:text-emerald-400">${matches.length} active match${matches.length === 1 ? '' : 'es'}</span>
                <span class="font-mono font-semibold tabular-nums text-slate-600 dark:text-slate-300">${esc(total)}</span>
                ${extras.length ? `<span class="text-slate-400 dark:text-slate-500">· ${esc(extras.join(' · '))}</span>` : ''}
            </span>`;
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

    /**
     * Append an entry to the generated-PDF history.
     * `trimmed` deposits are itemized so an omission from a filing is
     * auditable after the fact, not just a count.
     */
    function addGeneratedPdfItem({ podFilename, mergedFilename, agreementName, infoLine, totalLine, trimmed, cautions = [] }) {
        const list = $('generatedPdfsList');
        const item = document.createElement('div');
        item.className =
            'toast-enter flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900/60';

        let trimmedBlock = '';
        if (trimmed && trimmed.length > 0) {
            const shown = trimmed.slice(0, config.MAX_TRIMMED_DETAIL_ROWS);
            const rest = trimmed.length - shown.length;
            trimmedBlock = `
            <details class="mt-2 text-xs">
                <summary class="cursor-pointer font-semibold text-amber-600 hover:underline dark:text-amber-400">${trimmed.length} deposit(s) omitted for the 1-page limit — still active</summary>
                <ul class="mt-1.5 space-y-1 border-l-2 border-amber-200 pl-3 dark:border-amber-500/30">
                    ${shown
                        .map(
                            (d) => `<li class="text-slate-500 dark:text-slate-400">
                        <span class="font-mono tabular-nums">${esc(utils.formatDateUS(d._dateRaw))}</span>
                        <span class="font-mono font-semibold tabular-nums text-slate-600 dark:text-slate-300">${esc(utils.formatCurrency(d._Amount_Numeric, d._currency))}</span>
                        <span class="break-words">${esc(d._desc.slice(0, 70))}${d._desc.length > 70 ? '…' : ''}</span>
                    </li>`
                        )
                        .join('')}
                    ${rest > 0 ? `<li class="text-slate-400 dark:text-slate-500">+ ${rest} more</li>` : ''}
                </ul>
            </details>`;
        }

        item.innerHTML = `
            <span class="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
                ${icon(ICONS.check, 'h-4 w-4')}
            </span>
            <div class="min-w-0 flex-1">
                <p class="truncate font-mono text-sm font-semibold text-slate-800 dark:text-slate-100" title="${esc(podFilename)}">${esc(podFilename)}</p>
                ${mergedFilename ? `<p class="mt-0.5 truncate font-mono text-xs font-medium text-indigo-600 dark:text-indigo-400" title="${esc(mergedFilename)}">+ ${esc(mergedFilename)} <span class="font-sans text-slate-400 dark:text-slate-500">(merged with ${esc(agreementName)})</span></p>` : ''}
                <p class="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">${esc(infoLine)}</p>
                ${totalLine ? `<p class="mt-1 text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(totalLine)}</p>` : ''}
                ${cautions.map((c) => `<p class="mt-1 text-xs font-semibold text-amber-600 dark:text-amber-400">⚠ ${esc(c)}</p>`).join('')}
                ${trimmedBlock}
            </div>`;
        list.prepend(item);
    }

    // -----------------------------------------------------------------
    // Section visibility / bulk refresh
    // -----------------------------------------------------------------
    function revealResults() {
        ['step2', 'step3', 'step4'].forEach((id) => $(id).classList.remove('hidden'));
    }

    function hideResults() {
        ['step2', 'step3', 'step4'].forEach((id) => $(id).classList.add('hidden'));
    }

    function resetUiForNewFiles() {
        hideResults();
        $('accountCardsGrid').innerHTML = '';
        renderParseWarnings();
        $('depositsTableContainer').innerHTML = '';
        $('generatedPdfsList').innerHTML = '';
        $('processedChips').innerHTML = '';
        $('processedChipsWrap').classList.add('hidden');
        $('depositCounts').innerHTML = '';
        $('step1Messages').innerHTML = '';
        $('step4Messages').innerHTML = '';
        $('keywordPreview').innerHTML = '';
        $('tableSearch').value = '';
        $('minAmount').value = '';
        updateViewToggle();
    }

    /** Re-render every data-driven view after a successful parse. */
    function refreshDataViews() {
        renderParseWarnings();
        renderAccountCards();
        renderCounts();
        updateViewToggle();
        renderDepositsTable({ rebuildShell: true });
        renderProcessedChips();
        renderKeywordPreview();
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
        renderParseWarnings,
        renderAccountCards,
        renderCounts,
        renderDepositsTable,
        removeRows,
        renderKeywordPreview,
        renderProcessedChips,
        addGeneratedPdfItem,
        setViewMode,
        updateViewToggle,
        revealResults,
        hideResults,
        resetUiForNewFiles,
        refreshDataViews,
        initTheme,
        toggleTheme,
    });
})(window.POD = window.POD || {});
