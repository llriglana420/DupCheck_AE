const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');

const project = path.resolve(__dirname, '..');
const mainSource = fs.readFileSync(path.join(project, 'main.js'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(project, 'version.json'), 'utf8'));
const base = 'https://raw.githubusercontent.com/llriglana420/DupCheck_AE/main';

function ensureDir(dir) {
    fs.mkdirSync(dir, { recursive: true });
}

function filePath(root, rel) {
    return path.join.apply(path, [root].concat(rel.split('/')));
}

function fileBody(rel, version, prefix) {
    if (rel === 'version.json') return JSON.stringify({ version: version, files: manifest.files });
    if (rel === 'jsx/dupcheck.jsxbin') return '@JSXBIN@ES@2.0@' + prefix;
    return prefix + ':' + rel;
}

function writePanel(root, version, prefix) {
    for (const rel of manifest.files) {
        const target = filePath(root, rel);
        ensureDir(path.dirname(target));
        fs.writeFileSync(target, fileBody(rel, version, prefix), 'utf8');
    }
}

function snapshot(root) {
    const result = {};
    for (const rel of manifest.files) result[rel] = fs.readFileSync(filePath(root, rel), 'utf8');
    return result;
}

function assertPanel(root, expected) {
    for (const rel of manifest.files) {
        assert.strictEqual(fs.readFileSync(filePath(root, rel), 'utf8'), expected[rel], rel);
    }
}

function createHarness(options) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dupcheck-panel-test-'));
    const currentVersion = options.currentVersion || '1.1.1';
    let reloadCount = 0;
    const engineReloads = [];
    writePanel(root, currentVersion, 'old');
    const oldSnapshot = snapshot(root);

    const elements = {};
    function element(id) {
        if (!elements[id]) {
            elements[id] = {
                id: id,
                disabled: false,
                textContent: '',
                className: '',
                innerHTML: '',
                style: { display: id === 'updBanner' ? 'none' : '' },
                dataset: {},
                value: id === 'scope' ? 'active' : '',
                checked: id === 'marks',
                listeners: {},
                addEventListener: function (name, fn) { this.listeners[name] = fn; }
            };
        }
        return elements[id];
    }
    ['updBanner', 'updVer', 'status', 'ver'].forEach(element);

    let installFailureInjected = false;
    const fsProxy = Object.create(fs);
    fsProxy.copyFileSync = function (source, target) {
        const isInstall = String(source).includes('dupcheck-update-');
        const isTarget = options.failInstallRel && path.resolve(target) === path.resolve(filePath(root, options.failInstallRel));
        if (isInstall && isTarget && !installFailureInjected) {
            installFailureInjected = true;
            const error = new Error('EPERM: simulated antivirus lock');
            error.code = 'EPERM';
            throw error;
        }
        return fs.copyFileSync(source, target);
    };

    const requests = [];
    const fakeHttps = {
        get: function (url, requestOptions, callback) {
            const req = new EventEmitter();
            req.setTimeout = function () {};
            req.abort = function () {};
            setTimeout(function () {
                requests.push(url);
                const cleanUrl = url.replace(/[?&]_=\d+$/, '');
                const res = new EventEmitter();
                res.headers = {};
                res.resume = function () {};
                res.destroy = function () {};
                let body = '';
                if (cleanUrl === base + '/version.json') {
                    res.statusCode = 200;
                    body = JSON.stringify({ version: options.remoteVersion, files: manifest.files });
                } else {
                    const rel = cleanUrl.slice((base + '/').length);
                    if (rel === options.failFile) {
                        res.statusCode = 503;
                    } else {
                        res.statusCode = 200;
                        body = fileBody(rel, options.remoteVersion, 'new');
                    }
                }
                callback(res);
                if (res.statusCode === 200) {
                    res.emit('data', Buffer.from(body, 'utf8'));
                    res.emit('end');
                }
            }, 0);
            return req;
        }
    };

    function CSInterface() {}
    CSInterface.prototype.getSystemPath = function () { return options.fileUri ? 'file:\\' + root : root; };
    CSInterface.prototype.evalScript = function (script, callback) {
        if (script.indexOf('try { $.evalFile(') === 0) {
            engineReloads.push(script);
            setTimeout(function () { callback('ok'); }, 0);
            return;
        }
        const match = script.match(/^([A-Za-z0-9_]+)\(([\s\S]*)\)$/);
        assert(match, 'Некорректный evalScript: ' + script);
        const fn = match[1];
        const responses = {
            DUP_info: { ok: true, version: currentVersion, ae: '26.0' },
            DUP_check: { ok: false, empty: true, scope: 'active', hint: 'Тестовый проект.' }
        };
        setTimeout(function () {
            callback(JSON.stringify(responses[fn] || { ok: false, error: 'Неожиданный ExtendScript-вызов: ' + fn }));
        }, 0);
    };

    function nodeRequire(name) {
        if (name === 'fs') return fsProxy;
        if (name === 'https') return fakeHttps;
        return require(name);
    }
    const window = {
        location: { pathname: '/index.html', reload: function () { reloadCount++; } },
        require: options.nodeMode === 'cep_node' ? undefined : nodeRequire,
        cep_node: options.nodeMode === 'cep_node' ? { require: nodeRequire } : undefined,
        addEventListener: function () {}
    };
    const context = vm.createContext({
        window: window,
        document: { getElementById: element },
        CSInterface: CSInterface,
        Buffer: Buffer,
        console: console,
        setTimeout: setTimeout,
        clearTimeout: clearTimeout
    });
    vm.runInContext(mainSource, context, { filename: 'main.js' });

    return {
        root: root,
        oldSnapshot: oldSnapshot,
        elements: elements,
        requests: requests,
        setRemoteVersion: function (version) { options.remoteVersion = version; },
        reloadCount: function () { return reloadCount; },
        engineReloads: engineReloads,
        fire: function (id) {
            assert(elements[id] && elements[id].listeners.click, 'Нет click-обработчика: ' + id);
            elements[id].listeners.click();
        },
        cleanup: function () { fs.rmSync(root, { recursive: true, force: true }); }
    };
}

async function waitFor(predicate, message) {
    const started = Date.now();
    while (!predicate()) {
        if (Date.now() - started > 3000) throw new Error('Таймаут: ' + message);
        await new Promise(function (resolve) { setTimeout(resolve, 10); });
    }
}

async function testSuccessAndRollback() {
    const h = createHarness({ remoteVersion: '1.2.0', nodeMode: 'cep_node', fileUri: true });
    try {
        await waitFor(function () { return h.elements.updBanner.style.display !== 'none'; }, 'баннер обновления');
        h.fire('updBtn');
        await waitFor(function () { return h.elements.status.textContent.indexOf('Обновлено до 1.2.0') === 0; }, 'успешная установка');

        for (const rel of manifest.files) {
            assert.strictEqual(fs.readFileSync(filePath(h.root, rel), 'utf8'), fileBody(rel, '1.2.0', 'new'), 'обновлённый ' + rel);
            assert.strictEqual(fs.readFileSync(filePath(path.join(h.root, '_backup'), rel), 'utf8'), h.oldSnapshot[rel], 'бэкап ' + rel);
        }
        assert.strictEqual(h.elements.ver.textContent, 'v1.2.0');
        await waitFor(function () { return h.reloadCount() === 1; }, 'перезагрузка CEP после обновления');
        assert.strictEqual(h.engineReloads.length, 1, 'JSXBIN должен быть загружен перед перезагрузкой CEP');
        assert(h.engineReloads[0].includes('jsx/dupcheck.jsxbin'), 'В reload должен передаваться JSXBIN');

        h.fire('rollbackBtn');
        await waitFor(function () { return h.elements.status.textContent.indexOf('Откат выполнен') === 0; }, 'ручной откат');
        assertPanel(h.root, h.oldSnapshot);
        assert.strictEqual(h.elements.ver.textContent, 'v1.1.1');
        await waitFor(function () { return h.reloadCount() === 2; }, 'перезагрузка CEP после отката');
        assert.strictEqual(h.engineReloads.length, 2, 'JSXBIN должен быть загружен перед перезагрузкой после отката');
    } finally {
        h.cleanup();
    }
}

async function testDownloadFailure() {
    const h = createHarness({ remoteVersion: '1.2.1', failFile: 'main.js' });
    try {
        await waitFor(function () { return h.elements.updBanner.style.display !== 'none'; }, 'баннер обновления');
        h.fire('updBtn');
        await waitFor(function () { return h.elements.status.textContent.indexOf('Текущая версия не изменена') !== -1; }, 'ошибка скачивания');
        assertPanel(h.root, h.oldSnapshot);
        assert.strictEqual(fs.existsSync(path.join(h.root, '_backup')), false, 'Бэкап не должен создаваться до полной загрузки');
    } finally {
        h.cleanup();
    }
}

async function testInstallFailure() {
    const h = createHarness({ remoteVersion: '1.2.2', failInstallRel: 'main.js' });
    try {
        await waitFor(function () { return h.elements.updBanner.style.display !== 'none'; }, 'баннер обновления');
        h.fire('updBtn');
        await waitFor(function () { return h.elements.status.textContent.indexOf('Прежняя версия восстановлена') !== -1; }, 'автоматический откат после EPERM');
        assertPanel(h.root, h.oldSnapshot);
        assert.strictEqual(fs.existsSync(path.join(h.root, '_backup')), true, 'Бэкап должен сохраниться');
        assert(h.elements.status.textContent.includes('EPERM'), 'В статусе должна быть системная ошибка');
    } finally {
        h.cleanup();
    }
}

async function testPrereleaseSequence() {
    const h = createHarness({ remoteVersion: '1.3.0a', currentVersion: '1.2.5' });
    try {
        await waitFor(function () { return h.elements.updBanner.style.display !== 'none'; }, 'баннер 1.3.0a');
        h.fire('updBtn');
        await waitFor(function () { return h.elements.status.textContent.indexOf('Обновлено до 1.3.0a.') === 0; }, 'установка 1.3.0a');
        await waitFor(function () { return h.reloadCount() === 1; }, 'перезагрузка после 1.3.0a');

        h.setRemoteVersion('1.3.0b');
        h.fire('updBtn');
        await waitFor(function () { return h.elements.status.textContent.indexOf('Обновлено до 1.3.0b.') === 0; }, 'установка 1.3.0b поверх a');
        await waitFor(function () { return h.reloadCount() === 2; }, 'перезагрузка после 1.3.0b');

        h.setRemoteVersion('1.3.0');
        h.fire('updBtn');
        await waitFor(function () { return h.elements.status.textContent.indexOf('Обновлено до 1.3.0.') === 0; }, 'финальная 1.3.0 новее 1.3.0b');
        await waitFor(function () { return h.reloadCount() === 3; }, 'перезагрузка после финала');
        assert.strictEqual(JSON.parse(fs.readFileSync(filePath(h.root, 'version.json'), 'utf8')).version, '1.3.0');
    } finally {
        h.cleanup();
    }
}

async function testPrereleaseRejectsOlderAndInvalid() {
    const older = createHarness({ remoteVersion: '1.3.0a', currentVersion: '1.3.0b' });
    try {
        await new Promise(function (resolve) { setTimeout(resolve, 50); });
        older.fire('checkUpdBtn');
        await waitFor(function () { return older.elements.status.textContent === 'У вас актуальная версия 1.3.0b.'; }, 'старая тестовая версия не предлагается');
        assert.strictEqual(older.elements.updBanner.style.display, 'none');
    } finally {
        older.cleanup();
    }

    const invalid = createHarness({ remoteVersion: '1.3.0aa', currentVersion: '1.2.5' });
    try {
        await new Promise(function (resolve) { setTimeout(resolve, 50); });
        invalid.fire('checkUpdBtn');
        await waitFor(function () { return invalid.elements.status.textContent.indexOf('некорректная версия') !== -1; }, 'двойной суффикс отклоняется');
        assert.strictEqual(invalid.elements.updBanner.style.display, 'none');
    } finally {
        invalid.cleanup();
    }
}

(async function () {
    await testSuccessAndRollback();
    await testDownloadFailure();
    await testInstallFailure();
    await testPrereleaseSequence();
    await testPrereleaseRejectsOlderAndInvalid();
    console.log('OK: обновление, откат, восстановление и цепочка версий a → b → финал.');
})().catch(function (error) {
    console.error(error.stack || error);
    process.exit(1);
});
