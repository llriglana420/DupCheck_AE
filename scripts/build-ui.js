// Сборка React + Motion UI в один локальный IIFE-бандл для CEP (без CDN и внешних зависимостей).
// Запуск: npm run build (node scripts/build-ui.js)
const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');
const entry = path.join(root, 'src', 'panel-ui.jsx');
const outfile = path.join(root, 'ui-bundle.js');

if (!fs.existsSync(entry)) {
    console.error('Не найден исходник UI: ' + entry);
    process.exit(1);
}

esbuild.build({
    entryPoints: [entry],
    bundle: true,
    outfile: outfile,
    format: 'iife',
    minify: true,
    target: 'chrome74',
    platform: 'browser',
    legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"' }
}).then(function (result) {
    const size = fs.statSync(outfile).size;
    console.log('Built ui-bundle.js (' + size + ' bytes, target chrome74)');
}).catch(function (err) {
    console.error(err);
    process.exit(1);
});
