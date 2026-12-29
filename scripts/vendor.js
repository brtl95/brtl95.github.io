#!/usr/bin/env node
/**
 * Copies the pinned browser libraries and fonts from node_modules into the
 * repo, so the page runs no third-party-hosted code. Usage: npm run vendor
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const mod = (rel) => path.join(ROOT, 'node_modules', rel);
const out = (rel) => path.join(ROOT, rel);
const lf = (text) => text.replace(/\r\n/g, '\n');

fs.mkdirSync(out('js/vendor'), { recursive: true });
fs.mkdirSync(out('css/fonts'), { recursive: true });

const scripts = {
    'xlsx.full.min.js': 'xlsx/dist/xlsx.full.min.js',
    'jspdf.umd.min.js': 'jspdf/dist/jspdf.umd.min.js',
    'jspdf.plugin.autotable.min.js': 'jspdf-autotable/dist/jspdf.plugin.autotable.min.js',
    'pdf-lib.min.js': 'pdf-lib/dist/pdf-lib.min.js',
};
for (const [name, source] of Object.entries(scripts)) {
    const code = lf(fs.readFileSync(mod(source), 'utf8')).replace(/\n?\/\/# sourceMappingURL=.*\s*$/, '\n');
    fs.writeFileSync(out(`js/vendor/${name}`), code);
}

// The PDF font ships as a script because fetch() is unavailable on file://.
const ttf = fs.readFileSync(mod('dejavu-fonts-ttf/ttf/DejaVuSans.ttf')).toString('base64');
fs.writeFileSync(
    out('js/vendor/dejavu-sans.js'),
    `/* DejaVu Sans (base64 TTF) — PDF fallback font for text Helvetica cannot encode. */\nwindow.POD_UNICODE_FONT = '${ttf}';\n`
);

for (const [name, source] of Object.entries({
    'inter.woff2': '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
    'jetbrains-mono.woff2': '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2',
})) {
    fs.copyFileSync(mod(source), out(`css/fonts/${name}`));
}

const licenses = {
    SheetJS: 'xlsx/LICENSE',
    jsPDF: 'jspdf/LICENSE',
    'jsPDF-AutoTable': 'jspdf-autotable/LICENSE.txt',
    'pdf-lib': 'pdf-lib/LICENSE.md',
    'DejaVu Sans': 'dejavu-fonts-ttf/LICENSE',
    Inter: '@fontsource-variable/inter/LICENSE',
    'JetBrains Mono': '@fontsource-variable/jetbrains-mono/LICENSE',
};
fs.writeFileSync(
    out('THIRD_PARTY_LICENSES.txt'),
    Object.entries(licenses)
        .map(([name, file]) => `===== ${name} =====\n\n${lf(fs.readFileSync(mod(file), 'utf8')).trim()}\n`)
        .join('\n')
);
console.log('Vendored libraries and fonts.');
