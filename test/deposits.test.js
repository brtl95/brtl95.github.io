/** Deposits must never be dropped, duplicated or misread without saying so. */
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, tx, assetRow, sleep } = require('./harness');

let app;
beforeEach(async () => { app = await openApp(); });
afterEach(() => app.close());
const warnings = () => (app.$('parseWarnings') ? app.$('parseWarnings').textContent : '');
const report = (rows) => app.workbook({ sheets: { '(1) 0123 tran': rows } });

test('a clean report loads without warnings', async () => {
    await app.process([app.file(report([tx(100), tx(-40), tx(250.5)]))]);
    assert.deepEqual(app.amounts(), [250.5, 100]);
    assert.equal(warnings().trim(), '');
});

test('an account with a header but no transactions is not a warning', async () => {
    const wb = app.workbook({ assets: [assetRow('0123'), assetRow('0456')], sheets: { '(1) 0123 tran': [], '(2) 0456 tran': [tx(5)] } });
    await app.process([app.file(wb)]);
    assert.deepEqual(app.amounts(), [5]);
    assert.equal(warnings().trim(), '');
});

test('reprocessing keeps the filters that are still shown', async () => {
    await app.process([app.file(report([tx(1000), tx(5)]))]);
    app.type('minAmount', '500');
    app.type('tableSearch', 'square');
    await app.reprocess();
    assert.equal(app.$('minAmount').value, '500');
    assert.equal(app.state.activeDeposits().length, 1);
    assert.equal(app.state.data.tableQuery, app.$('tableSearch').value);
});

test('choosing new files clears the filters and their boxes together', async () => {
    await app.process([app.file(report([tx(1000), tx(5)]))]);
    app.type('minAmount', '500');
    await app.process([app.file(report([tx(1000), tx(5)]))]);
    assert.equal(app.$('minAmount').value, '');
    assert.equal(app.state.activeDeposits().length, 2);
});

test('a numeric account mask regains its leading zero', async () => {
    const wb = app.workbook({ assets: [assetRow(123)], sheets: { '(1) 0123 tran': [tx(900)] } });
    await app.process([app.file(wb)]);
    assert.deepEqual(app.amounts(), [900]);
    assert.match(app.$('accountCardsGrid').textContent, /0123/);
});

test('every account or sheet that cannot be read is named', async () => {
    const wb = app.workbook({
        assets: [assetRow('0123'), assetRow('7777')],
        sheets: { '(1) 0123 tran': [tx(1)], '(2) 9999 tran': [tx(2)], '(3) 8888 tran': null },
    });
    await app.process([app.file(wb, 'multi.xlsx')]);
    assert.deepEqual(app.amounts(), [1]);
    assert.match(warnings(), /multi\.xlsx/);
    for (const name of ['7777', '9999', '8888']) assert.match(warnings(), new RegExp(name));
});

test('text amounts are read in full; unreadable ones are reported', async () => {
    const error = { t: 'e', v: 42, w: '#N/A' };
    await app.process([app.file(report([
        tx('1,234.56'), tx('$500.00'), tx('(75.00)'), tx('-$20'), tx(error), tx('12 apples'), tx('1.234,56'), tx(''), tx(100),
    ]))]);
    assert.deepEqual(app.amounts(), [1234.56, 500, 100]);
    assert.match(warnings(), /4 rows?/);
});

test('the same transaction in two reports counts once', async () => {
    const wb = report([tx(100, 'SQUARE', { id: 'same' })]);
    await app.process([app.file(wb, 'a.xlsx'), app.file(wb, 'b.xlsx')]);
    assert.deepEqual(app.amounts(), [100]);
    assert.match(warnings(), /1 duplicate/);
});

test('look-alike deposits without a shared id are all kept', async () => {
    await app.process([app.file(report([
        tx(100, 'SQUARE', { id: 'x' }), tx(100, 'SQUARE', { id: 'y' }), tx(100, 'SQUARE', { id: '' }), tx(100, 'SQUARE', { id: '' }),
        tx(200, 'SQUARE', { id: 'x' }),
    ]))]);
    assert.equal(app.amounts().length, 5);
});

test('repeated Enter during a merge produces one POD', async () => {
    await app.agreement(app.pdf(30));
    await app.process([app.file(report([tx(100), tx(50)]))]);
    app.type('keywordInput', 'square');
    app.enter();
    app.enter();
    await sleep(1200);
    assert.deepEqual(app.downloads.map((d) => d.name).sort(), ['ACME_SQUARE_AGREEMENT_POD_1.pdf', 'ACME_SQUARE_POD_1.pdf']);
    assert.equal(app.state.data.processedKeywords[0].count, 2);
});

test('choosing new files while the old ones parse discards the old result', async () => {
    app.choose('excelFile', [app.file(report([tx(1, 'OLD')]), 'old.xlsx')]);
    app.$('clientName').value = 'OLD';
    app.$('processBtn').click();
    app.choose('excelFile', [app.file(report([tx(2, 'NEW')]), 'new.xlsx')]);
    await sleep(300);
    assert.equal(app.state.data.deposits.length, 0);
    assert.equal(app.$('step3').classList.contains('hidden'), true);
    app.$('clientName').value = 'NEW';
    await app.reprocess();
    assert.deepEqual(app.amounts(), [2]);
});

test('dates are the same however the cell stores them', async () => {
    const cells = ['7/15/2026', '2026-07-15', { t: 'n', v: 46218, z: 'mm/dd/yyyy' }];
    await app.process([app.file(report(cells.map((date) => tx(1, 'SQUARE', { date }))))]);
    for (const d of app.state.data.deposits) assert.equal(app.POD.utils.formatDateUS(d._dateRaw), '07/15/2026');
});

test('a stored sheet range that is too small does not hide deposits', async () => {
    const rows = [1, 2, 3, 4, 5, 6].map((n) => tx(n));
    const wb = app.workbook({ sheets: { '(1) 0123 tran': rows }, storedRange: 'A1:F5' });
    await app.process([app.file(wb)]);
    assert.deepEqual(app.amounts(), [6, 5, 4, 3, 2, 1]);
});

test('transaction sheets with unexpected names are reported', async () => {
    for (const name of ['(2) 0123 tran 2', '(2) 0123 transactions', '(2) 0123_tran', 'Extra activity']) {
        await app.process([app.file(app.workbook({ sheets: { '(1) 0123 tran': [tx(1)], [name]: [tx(999)] } }))]);
        assert.ok(warnings().includes(name), name);
    }
});

test('other Plaid sheets are not reported', async () => {
    const { XLSX } = app.window;
    const wb = XLSX.read(app.workbook(), { type: 'array' });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Date', 'Balance'], ['1/1/2026', 5]]), '(1) 0123 bal');
    await app.process([app.file(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }))]);
    assert.equal(warnings().trim(), '');
});

test('workbooks using the 1904 date system show the right day', async () => {
    const date = { t: 'n', v: 46218 - 1462, z: 'mm/dd/yyyy' };
    await app.process([app.file(app.workbook({ sheets: { '(1) 0123 tran': [tx(1, 'SQUARE', { date })] }, date1904: true }))]);
    assert.equal(app.POD.utils.formatDateUS(app.state.data.deposits[0]._dateRaw), '07/15/2026');
});

test('accounts sharing a mask, or without one, are reported', async () => {
    const shared = [assetRow('0123', { bank: 'Bank A' }), assetRow('0123', { bank: 'Bank B' })];
    await app.process([app.file(app.workbook({ assets: shared }))]);
    assert.match(warnings(), /2 accounts end in 0123/);
    assert.match(warnings(), /only 1 transaction sheet/);
    await app.process([app.file(app.workbook({ assets: [assetRow('0123'), assetRow('')] }))]);
    assert.match(warnings(), /no account mask/);
});

test('total rows are not deposits; deposits without a description are reported', async () => {
    await app.process([app.file(report([tx(5), tx(7, ''), ['', 12, '', '', '', '']]))]);
    assert.deepEqual(app.amounts(), [7, 5]);
    assert.match(warnings(), /1 row without a date/);
    assert.match(warnings(), /1 deposit has no description/);
});

test('the same id on two different accounts is not a duplicate', async () => {
    const wb = app.workbook({
        assets: [assetRow('0123'), assetRow('0456')],
        sheets: { '(1) 0123 tran': [tx(5, 'A', { id: 'same' })], '(2) 0456 tran': [tx(5, 'A', { id: 'same' })] },
    });
    await app.process([app.file(wb)]);
    assert.equal(app.amounts().length, 2);
});

test('more sheets than accounts for a mask is reported', async () => {
    await app.process([app.file(app.workbook({ sheets: { '(1) 0123 tran': [tx(10)], '(2) 0123 tran': [tx(999)] } }))]);
    assert.match(warnings(), /2 transaction sheets end in 0123, but only 1 account/);
});

test('placeholder ids and different dates never make deposits duplicates', async () => {
    for (const id of ['N/A', '-', 'null', { t: 'e', v: 42, w: '#N/A' }]) {
        await app.process([app.file(report([tx(10, 'SQ1', { id }), tx(10, 'SQ2', { id })]))]);
        assert.equal(app.amounts().length, 2);
    }
    await app.process([app.file(report([tx(9, 'A', { id: 's', date: '1/1/2026' }), tx(9, 'A', { id: 's', date: '2/1/2026' })]))]);
    assert.equal(app.amounts().length, 2);
});

test('text dates are read exactly or shown as they are, never guessed', () => {
    const format = app.POD.utils.formatDateUS;
    const cases = {
        '1/5/2026': '01/05/2026', '1/15/2026 12:00:00 AM UTC': '01/15/2026', '2026-01-15T00:00:00Z': '01/15/2026',
        'Thu, 15 Jan 2026 00:00:00 GMT': '01/15/2026', 'Jan 15, 2026': '01/15/2026', 'January 15 2026': '01/15/2026',
        46037: '01/15/2026', 'Jan 15': 'Jan 15', '2026-02-31': '2026-02-31', '13/45/2026': '13/45/2026', pending: 'pending',
    };
    for (const [text, expected] of Object.entries(cases)) assert.equal(format(text), expected);
});

test('deposits without a readable date are kept and reported; labelled totals are not deposits', async () => {
    await app.process([app.file(report([tx(5), tx(20, 'SQ', { date: '' }), tx(30, 'SQ', { date: 'soon' }), ['', 55, '', '', 'Total', '']]))]);
    assert.deepEqual(app.amounts(), [30, 20, 5]);
    assert.match(warnings(), /2 deposits have a missing or unreadable date/);
    assert.match(warnings(), /1 row without a date/);
});

test('a balance sheet is never reported, whatever its columns', async () => {
    await app.process([app.file(app.workbook({ sheets: { '(1) 0123 tran': [tx(1)], '(1) 0123 bal': [tx(2)] } }))]);
    assert.deepEqual(app.amounts(), [1]);
    assert.equal(warnings().trim(), '');
});

test('manually excluded deposits are never described as processed', async () => {
    await app.process([app.file(report([tx(100)]))]);
    app.window.document.querySelector('[data-exclude-uid]').click();
    await sleep(400);
    app.type('keywordInput', 'square');
    app.enter();
    assert.match(app.$('keywordPreview').textContent, /1 manually excluded/);
    assert.match(app.messages('step4Messages'), /1 manually excluded/);
    assert.match(app.$('depositCounts').textContent, /Excluded\s*1/);
    app.$('viewOriginalBtn').click();
    const shown = app.$('step3').textContent + app.$('keywordPreview').textContent + app.messages('step4Messages');
    assert.doesNotMatch(shown, /already processed|All deposits processed|Processed ·|Processed\s*1/);
});

test('every reason a keyword finds nothing is given', async () => {
    await app.process([app.file(report([tx(1000), tx(100), tx(90)]))]);
    app.type('minAmount', '500');
    await app.generate('square');
    app.type('keywordInput', 'square');
    app.enter();
    for (const text of [app.$('keywordPreview').textContent, app.messages('step4Messages')]) {
        assert.match(text, /1 already processed/);
        assert.match(text, /2 below the minimum/);
    }
});

test('generating while reports are read again asks to wait', async () => {
    const files = [app.file(report([tx(100)]))];
    await app.process(files);
    app.$('processBtn').click();
    app.type('keywordInput', 'square');
    app.enter();
    assert.match(app.messages('step4Messages'), /still being processed/);
    assert.doesNotMatch(app.messages('step4Messages'), /No deposits found/);
    await sleep(200);
    await app.generate('square');
    assert.equal(app.downloads.length, 1);
});

test('files ignored in a mixed drop are mentioned', async () => {
    let files = [];
    app.window.DataTransfer = class {
        constructor() { files = []; this.items = { add: (f) => files.push(f) }; }
        get files() { return files; }
    };
    Object.defineProperty(app.$('excelFile'), 'files', { value: files, writable: true, configurable: true });
    const drop = new app.window.Event('drop', { bubbles: true, cancelable: true });
    drop.dataTransfer = { files: [app.file(report([tx(1)]), 'a.xlsx'), app.file(report([tx(1)]), 'b.xlsm')] };
    app.$('dropzone').dispatchEvent(drop);
    assert.match(app.messages('step1Messages'), /1 unsupported file/);
});
