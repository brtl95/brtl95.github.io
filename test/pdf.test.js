/** POD output, agreement merging and the history shown beside it. */
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, tx, assetRow, sleep } = require('./harness');

let app;
beforeEach(async () => { app = await openApp(); });
afterEach(() => app.close());
const load = (rows, assets) => app.process([app.file(app.workbook({ assets, sheets: { '(1) 0123 tran': rows } }))]);

test('a merged package contains every agreement and POD page', async () => {
    await app.agreement(app.pdf(3));
    const one = app.workbook({ sheets: { '(1) 0123 tran': [tx(10)] } });
    const two = app.workbook({ sheets: { '(1) 0123 tran': [tx(20)] } });
    await app.process([app.file(one, 'a.xlsx'), app.file(two, 'b.xlsx')]);
    await app.generate('square');
    assert.equal(app.downloads.length, 2);
    assert.equal(await app.pageCount(app.downloads.find((d) => !/AGREEMENT/.test(d.name))), 2);
    assert.equal(await app.pageCount(app.downloads.find((d) => /AGREEMENT/.test(d.name))), 5);
});

test('a password-protected agreement is refused when selected', async () => {
    await app.agreement(app.pdf(1, { encryption: { userPassword: 'u', ownerPassword: 'o', userPermissions: ['print'] } }), 'locked.pdf');
    assert.equal(app.state.data.agreement.bytes, null);
    assert.match(app.messages('step1Messages'), /password/i);
    assert.doesNotMatch(app.$('agreementBadge').textContent, /will be merged/);
});

test('a damaged agreement is refused when selected', async () => {
    await app.agreement(new TextEncoder().encode('%PDF-1.7 nothing else here'), 'broken.pdf');
    assert.equal(app.state.data.agreement.bytes, null);
});

test('if the merge fails, nothing is downloaded or marked processed', async () => {
    await load([tx(100)]);
    app.state.data.agreement = { bytes: new app.window.ArrayBuffer(8), name: 'x.pdf' };
    await app.generate('square');
    assert.equal(app.downloads.length, 0);
    assert.equal(app.state.activeDeposits().length, 1);
});

test('new files chosen during a merge are not touched by the old POD', async () => {
    await app.agreement(app.pdf(30));
    await load([tx(100)]);
    app.type('keywordInput', 'square');
    app.enter();
    app.choose('excelFile', [app.file(app.workbook(), 'new.xlsx')]);
    await sleep(1200);
    assert.equal(app.downloads.length, 0);
    assert.equal(app.state.data.processedKeywords.length, 0);
    assert.equal(app.$('generatedPdfsList').children.length, 0);
    assert.equal(app.$('generateBtn').disabled, false);
});

test('an empty transaction sheet does not stop the other files', async () => {
    const empty = app.workbook({ sheets: { '(1) 0123 tran': null } });
    await app.process([app.file(app.workbook(), 'good.xlsx'), app.file(empty, 'empty.xlsx')]);
    assert.deepEqual(app.amounts(), [100]);
    assert.match(app.$('parseWarnings').textContent, /empty\.xlsx/);
});

test('an unreadable workbook is named in the error', async () => {
    await app.process([app.file(new TextEncoder().encode('PK\u0003\u0004 not a zip'), 'bad.xlsx')]);
    assert.match(app.messages('step1Messages'), /bad\.xlsx/);
});

test('plain text keeps Helvetica; other alphabets use the embedded font', async () => {
    await load([tx(3, 'PLAIN Café – “Q” €')]);
    assert.doesNotMatch(app.build('plain').doc.output(), /DejaVu/);
    await load([tx(3, 'WIDE Łódź Ελλάδα Москва')]);
    const { doc, body } = app.build('wide');
    assert.match(doc.output(), /DejaVu/);
    assert.ok(body[0].includes('WIDE Łódź Ελλάδα Москва'));
});

test('characters no font covers are replaced and reported, not garbled', async () => {
    await load([tx(3, 'MIXED 日本 😀 end')]);
    const { stats, body } = app.build('mixed');
    assert.ok(body[0].includes('MIXED ?? ? end'));
    assert.equal(stats.replacedCharacters > 0, true);
    await app.generate('mixed');
    assert.match(app.$('generatedPdfsList').textContent, /could not be printed/i);
});

test('many matches trim to one page, largest first', async () => {
    await load(Array.from({ length: 150 }, (_, i) => tx(1000 + i, `SQUARE ${'LONG DESCRIPTION TEXT '.repeat(6)}`)));
    await app.generate('square');
    assert.equal(await app.pageCount(app.downloads[0]), 1);
    const printed = app.state.hiddenDeposits();
    assert.ok(printed.length > 20 && printed.length < 150);
    assert.equal(Math.min(...printed.map((d) => d._Amount_Numeric)), 1150 - printed.length);
});

test('restoring a keyword clears its trimmed labels', async () => {
    await load(Array.from({ length: 150 }, (_, i) => tx(1000 + i)));
    await app.generate('square');
    assert.ok(app.state.data.deposits.some((d) => d._trimmed));
    app.window.document.querySelector('[data-restore-keyword]').click();
    assert.equal(app.state.data.deposits.some((d) => d._trimmed), false);
});

test('a huge account list still gives one page, and says what was left out', async () => {
    const others = Array.from({ length: 70 }, (_, i) => assetRow(String(5000 + i)));
    await load([tx(100)], [assetRow('0123'), ...others]);
    await app.generate('square');
    assert.equal(await app.pageCount(app.downloads[0]), 1);
    assert.match(app.$('generatedPdfsList').textContent, /70 accounts/);
});

test('PDF rows show the account and a formatted amount', async () => {
    const wb = app.workbook({
        assets: [assetRow('0123'), assetRow('0456')],
        sheets: { '(1) 0123 tran': [tx(1234.5)], '(2) 0456 tran': [tx(20)] },
    });
    await app.process([app.file(wb)]);
    const { head, body } = app.build('square');
    const cells = (row) => Object.fromEntries(head.map((h, i) => [h, row[i]]));
    assert.equal(cells(body[0])['Account Mask'], '0123');
    assert.equal(cells(body[0]).Amount, '$1,234.50');
    assert.equal(cells(body[1])['Account Mask'], '0456');
});

test('currencies are totalled separately', async () => {
    await load([tx(100), tx(100, 'SQUARE', { currency: 'CAD' })]);
    app.type('keywordInput', 'square');
    assert.match(app.$('keywordPreview').textContent, /\$100\.00 \+ CA\$100\.00/);
    await app.generate('square');
    assert.match(app.$('generatedPdfsList').textContent, /\$100\.00 \+ CA\$100\.00/);
});

test('the table can be searched by the amount as displayed', async () => {
    await load([tx(1234.5), tx(99)]);
    for (const query of ['1,234.50', '$1,234', '1234.5']) {
        app.type('tableSearch', query);
        assert.equal(app.state.visibleDeposits().length, 1, query);
    }
});

test('an empty list caused by the minimum amount says so', async () => {
    await load([tx(10)]);
    app.type('minAmount', '500');
    assert.match(app.$('depositsTableContainer').textContent, /minimum amount/i);
});

test('tabs print as spaces, so no font drops the text after them', async () => {
    await load([tx(2, 'WIDE Łódź'), tx(1, 'WIDE INC\tREF 12345')]);
    assert.ok(app.build('wide').body[1].includes('WIDE INC REF 12345'));
});

test('right-to-left text carries a caution', async () => {
    await load([tx(1, 'SQUARE שלום')]);
    await app.generate('square');
    assert.match(app.$('generatedPdfsList').textContent, /right-to-left/i);
});

test('PDF names use the User ID as it is when generating', async () => {
    await load([tx(1), tx(2, 'OTHER')]);
    app.$('clientName').value = 'FIXED';
    await app.generate('square');
    assert.equal(app.downloads[0].name, 'FIXED_SQUARE_POD_1.pdf');
    app.$('clientName').value = ' ';
    await app.generate('other');
    assert.equal(app.downloads.length, 1);
    assert.match(app.messages('step4Messages'), /User ID/);
});

test('a PDF with leading bytes loads, and a refused file can be chosen again', async () => {
    const pdf = Buffer.concat([Buffer.from('\n'), Buffer.from(app.pdf())]);
    await app.agreement(pdf, 'leading.pdf');
    assert.ok(app.state.data.agreement.bytes);
    let cleared = false;
    Object.defineProperty(app.$('agreementFile'), 'value', { set: (v) => { cleared = v === ''; }, get: () => '', configurable: true });
    await app.agreement(Buffer.from('not a pdf'), 'bad.pdf');
    assert.equal(cleared, true);
});

test('processing again during a merge waits instead of cancelling the POD', async () => {
    await app.agreement(app.pdf(30));
    await load([tx(100)]);
    app.type('keywordInput', 'square');
    app.enter();
    app.$('processBtn').click();
    assert.match(app.messages('step1Messages'), /being generated/);
    await sleep(1200);
    assert.equal(app.downloads.length, 2);
});

test('generating while an agreement is being checked asks to wait', async () => {
    await load([tx(100)]);
    app.choose('agreementFile', [app.file(app.pdf(5), 'a.pdf')]);
    app.type('keywordInput', 'square');
    app.enter();
    assert.match(app.messages('step4Messages'), /still being checked/);
    await sleep(400);
    assert.equal(app.downloads.length, 0);
});

test('the last agreement chosen wins', async () => {
    app.choose('agreementFile', [app.file(app.pdf(150), 'wrong.pdf')]);
    await sleep(5);
    app.choose('agreementFile', [app.file(app.pdf(1), 'right.pdf')]);
    await sleep(1200);
    assert.equal(app.state.data.agreement.name, 'right.pdf');
});

test('replacing the agreement during a merge cancels that POD', async () => {
    await app.agreement(app.pdf(40), 'old.pdf');
    await load([tx(100)]);
    app.type('keywordInput', 'square');
    app.enter();
    app.choose('agreementFile', [app.file(app.pdf(1), 'new.pdf')]);
    await sleep(1200);
    assert.equal(app.downloads.length, 0);
    assert.equal(app.state.activeDeposits().length, 1);
    assert.match(app.messages('step4Messages'), /agreement was changed/);
    await app.generate('square');
    assert.match(app.$('generatedPdfsList').textContent, /new\.pdf/);
});

test('a keyword typed during a merge is kept', async () => {
    await app.agreement(app.pdf(30));
    await load([tx(100), tx(5, 'STRIPE')]);
    app.type('keywordInput', 'square');
    app.enter();
    app.type('keywordInput', 'stripe');
    await sleep(1200);
    assert.equal(app.downloads.length, 2);
    assert.equal(app.$('keywordInput').value, 'stripe');
});

test('an amount without a currency code is not printed as dollars', async () => {
    await load([tx(2500.5, 'SQUARE', { currency: '' })]);
    const { head, body } = app.build('square');
    assert.equal(body[0][head.indexOf('Amount')], '2,500.50');
});

test('the replaced-character count covers printed rows only', async () => {
    await load([...Array.from({ length: 150 }, () => tx(1000)), tx(1, 'SQUARE 日本')]);
    const { stats } = app.build('square');
    assert.ok(stats.totalTrimmed > 0);
    assert.equal(stats.replacedCharacters, 0);
});

test('a long unbroken description never splits the date, account or amount', async () => {
    await load([tx(12345.67, `SQ${'X'.repeat(300)}`, { id: 'a'.repeat(37) })]);
    const { doc } = app.build('sq');
    const { cells } = doc.lastAutoTable.body[0];
    for (const i of [0, 1, 2]) assert.equal(cells[i].text.length, 1);
});
