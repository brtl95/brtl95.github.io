#!/usr/bin/env node
/**
 * POD Generator — optional single-file bundler.
 *
 * Inlines css/custom.css and every js/*.js module into index.html, producing
 * dist/pod-generator.html — one self-contained file that is convenient to
 * email or drop on a shared drive. CDN libraries remain external.
 *
 * Usage:  node build-singlefile.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let html = read('index.html');

// Inline the stylesheet.
html = html.replace(
    /<link rel="stylesheet" href="css\/custom\.css">/,
    () => `<style>\n${read('css/custom.css')}\n</style>`
);

// Inline each application module, preserving load order.
html = html.replace(
    /<script src="js\/([\w-]+\.js)"><\/script>/g,
    (_, file) => `<script>\n${read(`js/${file}`)}\n</script>`
);

const outDir = path.join(ROOT, 'dist');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'pod-generator.html');
fs.writeFileSync(outFile, html);
console.log(`Built ${outFile} (${(fs.statSync(outFile).size / 1024).toFixed(1)} KB)`);
