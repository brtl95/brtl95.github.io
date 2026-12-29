/** The published page must not load or contact anything outside the repo. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { openApp, tx, ROOT } = require('./harness');

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
const policy = (html) => html.match(/Content-Security-Policy" content="([^"]+)"/)[1];

test('index.html only loads local files and forbids network requests', () => {
    const html = read('index.html');
    for (const [, url] of html.matchAll(/<(?:script|link)[^>]+(?:src|href)="([^"]+)"/g)) {
        assert.doesNotMatch(url, /^(https?:)?\/\//);
    }
    assert.match(policy(html), /default-src 'none'; script-src 'self'; style-src 'self'/);
    assert.match(policy(html), /connect-src 'none'/);
    assert.doesNotMatch(html, /<script>|\son\w+="|\sstyle="/);
});

test('every inlined block in the single-file build is allowed by its policy', () => {
    const html = read('dist/pod-generator.html');
    const rules = policy(html);
    const blocks = [...html.matchAll(/<(script|style)>([\s\S]*?)<\/\1>/g)];
    assert.ok(blocks.length > 10);
    for (const [, , code] of blocks) {
        assert.ok(rules.includes(crypto.createHash('sha256').update(code, 'utf8').digest('base64')));
    }
});

test('spreadsheet text is never treated as markup', async () => {
    const app = await openApp();
    const attack = '<img src=x onerror=alert(1)>';
    await app.process([app.file(app.workbook({ sheets: { '(1) 0123 tran': [tx(5, attack)], [`(2) <b>1 tran`]: [tx(1)] } }), `${attack}.xlsx`)]);
    await app.generate('img');
    assert.equal(app.window.document.querySelectorAll('main img, main b').length, 0);
    app.close();
});
