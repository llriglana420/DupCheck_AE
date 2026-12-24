const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const project = path.resolve(__dirname, '..');
const mainSource = fs.readFileSync(path.join(project, 'main.js'), 'utf8');
const expectedVersion = JSON.parse(fs.readFileSync(path.join(project, 'version.json'), 'utf8')).version;

const elements = {};
function element(id) {
    if (!elements[id]) {
        elements[id] = {
            id: id,
            disabled: false,
            textContent: '',
            className: '',
            innerHTML: '',
            style: {},
            dataset: {},
            value: id === 'scope' ? 'active' : '',
            checked: id === 'marks' || id === 'tplUseType' || id === 'tplIncludeVersion',
            listeners: {},
            addEventListener: function (name, fn) { this.listeners[name] = fn; }
        };
    }
    return elements[id];
}

const storage = {
    'dupcheck.updateChannel': 'beta'
};
const xsCalls = [];
const lastScan = {
    ok: true,
    presetName: 'Игровой',
    counts: { items: 1, flagged: 1, errorItems: 1, sources: 1, comps: 0 },
    items: [{
        ref: 0, type: 'footage', name: 'old name', fileName: 'old.psd', filePath: 'C:/old.psd',
        folder: '', uses: 1, usedIn: 1, layerNames: [], layerNamesMore: 0,
        suggested: 'GAME_old_asset_v01',
        issues: [{ rule: 'template', level: 'error', cls: 'red', text: 'Имя не по шаблону' }],
        hasIssues: true
    }]
};

function CSInterface() {}
CSInterface.prototype.evalScript = function (script, callback) {
    if (script.indexOf('try { $.evalFile(') === 0) {
        setTimeout(function () { callback('ok'); }, 0);
        return;
    }
    const m = script.match(/^([A-Za-z0-9_]+)\(([\s\S]*)\)$/);
    assert(m, 'Некорректный evalScript: ' + script);
    const fn = m[1];
    const args = m[2].trim() ? vm.runInNewContext('[' + m[2] + ']', {}) : [];
    xsCalls.push({ fn: fn, args: args });
    let resp = { ok: true };
    if (fn === 'DUP_info') resp = { ok: true, version: expectedVersion, ae: '26.0' };
    else if (fn === 'DUP_scanFiles') resp = lastScan;
    else if (fn === 'DUP_testNameTemplate') resp = { ok: true, suggested: 'GAME_test_asset_v01', issues: [], presetName: 'Игровой' };
    else if (fn === 'DUP_check') resp = { ok: false, empty: true };
    setTimeout(function () { callback(JSON.stringify(resp)); }, 0);
};

const window = {
    location: { pathname: '/index.html', reload: function () {} },
    localStorage: {
        getItem: function (k) { return Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null; },
        setItem: function (k, v) { storage[k] = String(v); }
    },
    addEventListener: function () {},
    require: undefined,
    cep_node: undefined
};
const context = vm.createContext({
    window: window,
    document: { getElementById: element },
    CSInterface: CSInterface,
    console: console,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    Date: Date
});

vm.runInContext(mainSource, context, { filename: 'main.js' });

function click(id) {
    assert(elements[id] && elements[id].listeners.click, 'Нет click-обработчика у ' + id);
    elements[id].listeners.click();
}
function wait(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

(async function () {
    // Открываем вкладку «Файлы» — запускается сканирование с пресетом по умолчанию.
    click('tabFilesBtn');
    await wait(30);
    const scans1 = xsCalls.filter(function (c) { return c.fn === 'DUP_scanFiles'; });
    assert.strictEqual(scans1.length, 1, 'Первое открытие вкладки запускает DUP_scanFiles');
    const firstPreset = JSON.parse(scans1[0].args[0]);
    assert.strictEqual(firstPreset.prefix, 'PRJ', 'Дефолтный префикс PRJ передан в движок');

    // Создаём новый профиль и сохраняем в него изменённые поля.
    click('presetNew');
    element('presetName').value = 'Игровой';
    element('tplPrefix').value = 'GAME';
    element('tplVersionDigits').value = '2';
    click('presetSave');

    const savedList = JSON.parse(storage['dupcheck.namingPresets.v1']);
    assert.strictEqual(savedList.length, 2, 'В localStorage сохранены два пресета');
    assert.strictEqual(savedList[1].name, 'Игровой');
    assert.strictEqual(savedList[1].prefix, 'GAME');
    assert.strictEqual(savedList[1].versionDigits, 2);

    // Применяем и проверяем передачу пресета и отрисовку отчёта.
    click('presetApply');
    await wait(30);
    const scans2 = xsCalls.filter(function (c) { return c.fn === 'DUP_scanFiles'; });
    assert.strictEqual(scans2.length, 2);
    const appliedPreset = JSON.parse(scans2[1].args[0]);
    assert.strictEqual(appliedPreset.prefix, 'GAME');
    assert.strictEqual(appliedPreset.name, 'Игровой');
    assert(element('fileReport').innerHTML.includes('GAME_old_asset_v01'), 'В отчёте отображается предлагаемое имя');
    assert(element('fileReport').innerHTML.includes('>Ошибка</span>'), 'У issue уровня error выводится метка Ошибка');
    assert(element('fileStatus').textContent.includes('Пресет:'), 'Статус содержит имя применённого пресета');

    // Тестер шаблона.
    element('templateTestInput').value = 'my test name';
    click('templateTestBtn');
    await wait(30);
    const tests = xsCalls.filter(function (c) { return c.fn === 'DUP_testNameTemplate'; });
    assert.strictEqual(tests.length, 1, 'Тестер вызывает DUP_testNameTemplate');
    assert.strictEqual(tests[0].args[0], 'my test name');
    assert.strictEqual(JSON.parse(tests[0].args[1]).prefix, 'GAME');
    assert(element('templateTestResult').innerHTML.includes('GAME_test_asset_v01'), 'Результат тестера отрисован');

    console.log('OK: UI пресетов — создание, сохранение в localStorage, применение и тестер имени.');
})().catch(function (e) {
    console.error(e);
    process.exit(1);
});
