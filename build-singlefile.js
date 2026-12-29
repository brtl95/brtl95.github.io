#!/usr/bin/env node
/**
 * POD Generator — single-file bundler.
 *
 * Inlines every stylesheet, font, library and module into
 * dist/pod-generator.html, which then works fully offline. The page's content
 * security policy is rewritten to allow exactly those inlined blocks, by hash.
 *
 * Usage:  node build-singlefile.js   (or `npm run build` to refresh everything)
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
// Browsers hash inline blocks after normalizing newlines, so hash LF text.
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const sha256 = (text) => `'sha256-${crypto.createHash('sha256').update(text, 'utf8').digest('base64')}'`;

const scriptHashes = [];
const styleHashes = [];
let html = read('index.html');

html = html.replace(/<link rel="stylesheet" href="(css\/[\w.-]+\.css)">/g, (_, file) => {
    const css = `\n${read(file)}\n`.replace(/url\("?fonts\/([\w.-]+)"?\)/g, (__, font) => {
        const data = fs.readFileSync(path.join(ROOT, 'css/fonts', font)).toString('base64');
        return `url(data:font/woff2;base64,${data})`;
    });
    styleHashes.push(sha256(css));
    return `<style>${css}</style>`;
});

html = html.replace(/<script src="(js\/[\w./-]+\.js)"><\/script>/g, (_, file) => {
    // Keep string literals inside libraries from ending or confusing the block.
    const code = `\n${read(file)}\n`.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
    scriptHashes.push(sha256(code));
    return `<script>${code}</script>`;
});

const inlined = html
    .replace(/script-src 'self'/, () => `script-src ${scriptHashes.join(' ')}`)
    .replace(/style-src 'self'/, () => `style-src ${styleHashes.join(' ')}`)
    .replace(/font-src 'self'/, () => 'font-src data:');
if (/<script src=|<link rel="stylesheet"/.test(inlined) || inlined.includes("-src 'self'")) {
    throw new Error('Some assets were not inlined — check the tags in index.html.');
}

const outDir = path.join(ROOT, 'dist');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'pod-generator.html');
fs.writeFileSync(outFile, inlined);
console.log(`Built ${outFile} (${(fs.statSync(outFile).size / 1024 / 1024).toFixed(1)} MB)`);
