/**
 * Loads the real index.html (libraries included) in jsdom and drives it through
 * its own controls. All workbooks are synthetic: never add a real report here.
 */
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const TRAN_HEADERS = ['Date', 'Amount', 'ISO currency code', 'Name', 'Original description', 'Transaction id'];
const ASSET_HEADERS = ['Institution Name', 'Account Mask', 'Account Name', 'Names', 'Addresses', 'Emails'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check, what) {
    for (let i = 0; i < 500; i++) {
        if (check()) return;
        await sleep(10);
    }
    throw new Error(`Timed out waiting for ${what}`);
}

let nextId = 1;
/** One transaction row; every row gets its own id unless one is given. */
const tx = (amount, desc = 'SQUARE PAYOUT', { id = `tx${nextId++}`, date = '1/15/2026', currency = 'USD' } = {}) =>
    [date, amount, currency, 'Square', desc, id];

const assetRow = (mask, extra = {}) =>
    [extra.bank || 'Test Bank', mask, extra.name || 'Checking', 'Test Holder', '1 Test St', 't@example.test'];

async function openApp() {
    const dom = await JSDOM.fromFile(path.join(ROOT, 'index.html'), {
        runScripts: 'dangerously',
        resources: 'usable',
        pretendToBeVisual: true,
        beforeParse(window) {
            window.Element.prototype.scrollIntoView = () => {};
            window.URL.createObjectURL = (blob) => {
                window.__blobs.push(blob);
                return `blob:${window.__blobs.length - 1}`;
            };
            window.URL.revokeObjectURL = () => {};
            window.__blobs = [];
            window.TextDecoder = window.TextDecoder || TextDecoder;
            window.TextEncoder = window.TextEncoder || TextEncoder;
        },
    });
    const { window } = dom;
    if (window.document.readyState !== 'complete') {
        await new Promise((resolve) => window.addEventListener('load', resolve));
    }
    const $ = (id) => window.document.getElementById(id);
    const downloads = [];
    window.HTMLAnchorElement.prototype.click = function () {
        if (this.download) downloads.push({ name: this.download, blob: window.__blobs[Number(this.href.slice(5))] });
    };

    const app = {
        window, $, downloads, POD: window.POD, state: window.POD.state,
        close: () => window.close(),
        /** sheets: { sheetName: rows | null (empty sheet) } */
        workbook({ assets = [assetRow('0123')], sheets = { '(1) 0123 tran': [tx(100)] }, assetSheet = 'Asset Summary', date1904 = false, storedRange = null } = {}) {
            const { XLSX } = window;
            const wb = XLSX.utils.book_new();
            const asset = XLSX.utils.aoa_to_sheet([['Report'], [], ASSET_HEADERS, ...assets]);
            XLSX.utils.book_append_sheet(wb, asset, assetSheet);
            for (const [name, rows] of Object.entries(sheets)) {
                const sheet = rows ? XLSX.utils.aoa_to_sheet([['Preamble'], [], TRAN_HEADERS, ...rows]) : {};
                XLSX.utils.book_append_sheet(wb, sheet, name);
            }
            if (date1904) wb.Workbook = { WBProps: { date1904: true } };
            const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
            if (!storedRange) return bytes;
            // Falsify the range recorded in the first transaction sheet.
            const zip = XLSX.CFB.read(new window.Uint8Array(bytes), { type: 'array' });
            const entry = XLSX.CFB.find(zip, '/xl/worksheets/sheet2.xml');
            const xml = Buffer.from(entry.content).toString('utf8');
            const edited = xml.replace(/<dimension ref="[^"]+"/, `<dimension ref="${storedRange}"`);
            if (edited === xml) throw new Error('stored range not changed');
            entry.content = window.Uint8Array.from(Buffer.from(edited));
            entry.size = entry.content.length;
            return XLSX.CFB.write(zip, { type: 'array', fileType: 'zip' });
        },
        file(bytes, name = 'report.xlsx') {
            const file = new window.File([new window.Uint8Array(bytes)], name);
            const buffer = window.Uint8Array.from(new Uint8Array(bytes)).buffer;
            Object.defineProperty(file, 'arrayBuffer', { value: async () => buffer.slice(0) });
            return file;
        },
        choose(id, files) {
            Object.defineProperty($(id), 'files', { value: files, configurable: true });
            $(id).dispatchEvent(new window.Event('change'));
        },
        type(id, value) {
            $(id).value = value;
            $(id).dispatchEvent(new window.Event('input'));
        },
        enter() {
            $('keywordInput').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        },
        async process(files, client = 'ACME') {
            app.choose('excelFile', files);
            $('clientName').value = client;
            await app.reprocess();
        },
        async reprocess() {
            $('processBtn').click();
            await until(() => !$('processBtn').disabled, 'processing');
        },
        async generate(keyword) {
            app.type('keywordInput', keyword);
            app.enter();
            await sleep(20);
            await until(() => !$('generateBtn').disabled, 'generation');
        },
        async agreement(bytes, name = 'agreement.pdf') {
            app.choose('agreementFile', bytes ? [app.file(bytes, name)] : []);
            await sleep(150);
        },
        pdf(pages = 1, options = {}) {
            const doc = new window.jspdf.jsPDF(options);
            for (let i = 0; i < pages; i++) {
                if (i) doc.addPage();
                doc.text(`Agreement ${i}`, 20, 20);
            }
            return doc.output('arraybuffer');
        },
        async pageCount(download) {
            const bytes = await new Promise((resolve) => {
                const reader = new window.FileReader();
                reader.onload = () => resolve(reader.result);
                reader.readAsArrayBuffer(download.blob);
            });
            return (await window.PDFLib.PDFDocument.load(bytes)).getPageCount();
        },
        amounts: () => Array.from(window.POD.state.data.deposits, (d) => d._Amount_Numeric),
        messages: (id) => $(id).textContent,
        /** Rows of the last table drawn by a direct build, as plain strings. */
        build(keyword) {
            const groups = {};
            app.state.matchActive(keyword).forEach((d) => (groups[d._fileIndex] = groups[d._fileIndex] || []).push(d));
            const { doc, stats } = window.POD.pdf.buildPodDocument(groups, app.state.data.files);
            const table = doc.lastAutoTable;
            const text = (cell) => [].concat(cell.text).join(' ');
            const rows = (section) => Array.from(section, (r) => table.columns.map((c) => text(r.cells[c.index])));
            return { doc, stats, head: rows(table.head)[0], body: rows(table.body) };
        },
    };
    return app;
}

module.exports = { openApp, tx, assetRow, sleep, until, ROOT };
