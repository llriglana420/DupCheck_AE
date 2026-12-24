// Автотест интерфейса пресетов на реальном DOM (React UI + хост main.js).
const assert = require('assert');
const { createHarness, waitFor } = require('./helpers/panel-harness');

const lastScanItems = [{
    ref: 0, type: 'footage', name: 'old name', fileName: 'old.psd', filePath: 'C:/old.psd',
    folder: '', uses: 1, usedIn: 1, layerNames: [], layerNamesMore: 0,
    suggested: 'GAME_old_asset_v01',
    issues: [{ rule: 'template', level: 'error', cls: 'red', text: 'Имя не по шаблону' }],
    hasIssues: true
}];

async function run() {
    const h = await createHarness({
        remoteVersion: '1.3.5',
        onXs: function (fn, args) {
            if (fn === 'DUP_scanFiles') {
                const preset = JSON.parse(args[0]);
                return {
                    ok: true,
                    presetName: preset.name,
                    counts: { items: 1, flagged: 1, errorItems: 1, sources: 1, comps: 0 },
                    items: lastScanItems
                };
            }
            if (fn === 'DUP_testNameTemplate') {
                return { ok: true, suggested: 'GAME_test_asset_v01', issues: [], presetName: 'Игровой' };
            }
            return undefined; // стандартные ответы харнесса (DUP_info, DUP_check)
        }
    });

    try {
        // Панель не в состоянии busy перед началом кликов.
        await waitFor(function () { return !h.elements.tabFilesBtn.disabled; }, 'готовность вкладок после старта');
        h.fire('tabFilesBtn');

        await waitFor(function () { return h.xsCalls.filter(function (c) { return c.fn === 'DUP_scanFiles'; }).length >= 1; }, 'сканирование при открытии вкладки Файлы');
        await new Promise(function (resolve) { setTimeout(resolve, 40); });
        const scans1 = h.xsCalls.filter(function (c) { return c.fn === 'DUP_scanFiles'; });
        assert.strictEqual(scans1.length, 1, 'Первое открытие вкладки запускает DUP_scanFiles один раз');
        assert.strictEqual(JSON.parse(scans1[0].args[0]).prefix, 'PRJ', 'Дефолтный префикс PRJ передан в движок');

        // Новый пресет и сохранение изменённых полей.
        await waitFor(function () { return !h.elements.presetNew.disabled; }, 'кнопка Новый доступна');
        h.fire('presetNew');
        h.setInput('presetName', 'Игровой');
        h.setInput('tplPrefix', 'GAME');
        h.setSelect('tplVersionDigits', '2');
        await waitFor(function () { return documentValue(h, 'presetName') === 'Игровой' && documentValue(h, 'tplPrefix') === 'GAME'; }, 'поля формы обновились');
        h.fire('presetSave');

        await waitFor(function () {
            const raw = h.storage.getItem('dupcheck.namingPresets.v1');
            if (!raw) return false;
            const list = JSON.parse(raw);
            return list.length === 2 && list[1].name === 'Игровой' && list[1].prefix === 'GAME' && list[1].versionDigits === 2;
        }, 'В localStorage сохранены два пресета с новыми полями');

        // Применение и отрисовка отчёта.
        h.fire('presetApply');
        await waitFor(function () { return h.xsCalls.filter(function (c) { return c.fn === 'DUP_scanFiles'; }).length >= 2; }, 'повторное сканирование');
        await waitFor(function () { return h.elements.fileReport.innerHTML.indexOf('GAME_old_asset_v01') !== -1 && h.elements.fileStatus.textContent.indexOf('Пресет:') === 0; }, 'Предлагаемое имя и статус пресета в отчёте после второго сканирования');
        const scans2 = h.xsCalls.filter(function (c) { return c.fn === 'DUP_scanFiles'; });
        const applied = JSON.parse(scans2[scans2.length - 1].args[0]);
        assert.strictEqual(applied.prefix, 'GAME');
        assert.strictEqual(applied.name, 'Игровой');
        assert(h.elements.fileReport.innerHTML.includes('>Ошибка</span>'), 'Метка Ошибка у issue уровня error');
        assert(h.elements.fileStatus.textContent.includes('Пресет:'), 'Статус файлов содержит имя пресета');

        // Тестер шаблона.
        h.setInput('templateTestInput', 'my test name');
        await waitFor(function () { return documentValue(h, 'templateTestInput') === 'my test name'; }, 'поле тестера заполнено');
        h.fire('templateTestBtn');
        await waitFor(function () {
            return h.xsCalls.some(function (c) { return c.fn === 'DUP_testNameTemplate'; }) &&
                h.elements.templateTestResult && h.elements.templateTestResult.innerHTML.indexOf('GAME_test_asset_v01') !== -1;
        }, 'Результат тестера отрисован');
        const testCall = h.xsCalls.filter(function (c) { return c.fn === 'DUP_testNameTemplate'; })[0];
        assert.strictEqual(testCall.args[0], 'my test name');
        assert.strictEqual(JSON.parse(testCall.args[1]).prefix, 'GAME');

        console.log('OK: React UI пресетов — создание, сохранение в localStorage, применение, отчёт и тестер имени.');
        h.cleanup();
        process.exit(0);
        return;
    } finally {
        h.cleanup();
    }
}

function documentValue(h, id) {
    return h.document.getElementById(id).value;
}

run().catch(function (e) {
    console.error(e);
    process.exit(1);
});
