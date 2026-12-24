// Сборка панели в единый main.js:
//   [собранный React + Motion UI (IIFE, window.DUP_UI)] + [src/host-bridge.js]
// Почему в один файл: прежние версии панели принимают пакет обновления строго из прежних
// 6 файлов version.json.files и не скачивают дополнительные файлы. Встраивая UI в main.js,
// мы сохраняем совместимость самообновления со ВСЕМИ ранее установленными версиями.
//
// Запуск: npm run build (node scripts/build-ui.js)
const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');
const entry = path.join(root, 'src', 'panel-ui.jsx');
const bridgePath = path.join(root, 'src', 'host-bridge.js');
const outMain = path.join(root, 'main.js');

if (!fs.existsSync(entry)) {
    console.error('Не найден исходник UI: ' + entry);
    process.exit(1);
}
if (!fs.existsSync(bridgePath)) {
    console.error('Не найден мост хоста: ' + bridgePath);
    process.exit(1);
}

esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'iife',
    minify: true,
    target: 'chrome74',
    platform: 'browser',
    legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"' }
}).then(function (result) {
    const uiCode = result.outputFiles[0].text;
    const bridgeCode = fs.readFileSync(bridgePath, 'utf8');
    const combined = uiCode + '\n;\n' + bridgeCode;
    fs.writeFileSync(outMain, combined, 'utf8');
    console.log('Built main.js with embedded React/Motion UI (' + Buffer.byteLength(combined, 'utf8') + ' bytes, target chrome74, 6-file package compatible)');
}).catch(function (err) {
    console.error(err);
    process.exit(1);
});
