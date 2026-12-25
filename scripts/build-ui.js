// Сборка панели с разделённым UI и авто-докачкой дополнительных файлов:
//   1) esbuild собирает src/panel-ui.jsx (React 18 + motion/react) в ui-bundle.js (IIFE, window.DUP_UI);
//   2) SHA-256 каждого файла из EXTRA_ASSETS записывается в version.json -> поле "assets"
//      (основное поле "files" не меняется — в нём строго прежние 6 файлов ядра для совместимости со старыми клиентами);
//   3) чистый мост src/host-bridge.js копируется в корневой main.js.
// Мост при старте сам проверяет хеши локальных assets и докачивает недостающие по точному SHA коммита ветки.
//
// Чтобы добавить новый файл (например, шрифт или иконку) в авто-докачку и проверку хеша,
// достаточно добавить его путь в массив EXTRA_ASSETS ниже — править main.js / host-bridge.js не нужно.
//
// Запуск: npm run build (node scripts/build-ui.js)
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const esbuild = require('esbuild');

const EXTRA_ASSETS = ['ui-bundle.js'];

const root = path.resolve(__dirname, '..');
const entry = path.join(root, 'src', 'panel-ui.jsx');
const bridgePath = path.join(root, 'src', 'host-bridge.js');
const outMain = path.join(root, 'main.js');
const outUi = path.join(root, 'ui-bundle.js');
const versionPath = path.join(root, 'version.json');

if (!fs.existsSync(entry)) {
    console.error('Не найден исходник UI: ' + entry);
    process.exit(1);
}
if (!fs.existsSync(bridgePath)) {
    console.error('Не найден мост хоста: ' + bridgePath);
    process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(versionPath, 'utf8'));
const bridgeCode = fs.readFileSync(bridgePath, 'utf8');
if (bridgeCode.trim().slice(0, 14) !== '(function () {') {
    console.error('src/host-bridge.js должен содержать только чистый мост (начинаться с "(function () {"), без вшитого бандла UI.');
    process.exit(1);
}
const expectedVerLine = "var PANEL_VER = '" + manifest.version + "';";
if (bridgeCode.indexOf(expectedVerLine) === -1) {
    console.error('Рассинхрон версий: в src/host-bridge.js ожидается ' + expectedVerLine);
    process.exit(1);
}

esbuild.build({
    entryPoints: [entry],
    bundle: true,
    outfile: outUi,
    write: true,
    format: 'iife',
    minify: true,
    target: 'chrome74',
    platform: 'browser',
    legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"' }
}).then(function () {
    const assets = {};
    for (const rel of EXTRA_ASSETS) {
        const abs = path.join(root, rel);
        if (!fs.existsSync(abs)) {
            throw new Error('Не найден дополнительный файл ассета: ' + rel);
        }
        const bytes = fs.readFileSync(abs);
        assets[rel] = crypto.createHash('sha256').update(bytes).digest('hex');
    }
    // files намеренно остаётся строго прежним набором из 6 файлов ядра.
    manifest.files = [
        'CSXS/manifest.xml',
        'index.html',
        'main.js',
        'CSInterface.js',
        'jsx/dupcheck.jsxbin',
        'version.json'
    ];
    manifest.assets = assets;
    fs.writeFileSync(versionPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

    fs.writeFileSync(outMain, bridgeCode, 'utf8');
    const uiSize = fs.statSync(outUi).size;
    console.log('Built ui-bundle.js (' + uiSize + ' bytes, target chrome74) + assets hashes in version.json + main.js host bridge');
}).catch(function (err) {
    console.error(err);
    process.exit(1);
});
