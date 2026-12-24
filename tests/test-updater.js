const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');

const project = path.resolve(__dirname, '..');
const mainSource = fs.readFileSync(path.join(project, 'main.js'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(project, 'version.json'), 'utf8'));
const rawRoot = 'https://raw.githubusercontent.com/llriglana420/DupCheck_AE';
const apiBase = 'https://api.github.com/repos/llriglana420/DupCheck_AE';
const defaultSha = '1111111111111111111111111111111111111111';

function ensureDir(dir) {
    fs.mkdirSync(dir, { recursive: true });
}

function filePath(root, rel) {
    return path.join.apply(path, [root].concat(rel.split('/')));
}

function fileBody(rel, version, prefix) {
    if (rel === 'version.json') {
        const data = { version: version, files: manifest.files };
        if (manifest.notes) data.notes = manifest.notes;
        if (manifest.notesHistory) data.notesHistory = manifest.notesHistory;
        return JSON.stringify(data);
    }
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
    const branchShas = { main: options.commitSha || defaultSha, beta: options.betaCommitSha || (options.commitSha || defaultSha) };
    const versionMap = Object.assign({ main: options.remoteVersion, beta: options.remoteVersion }, options.branchVersions || {});
    let activeSha = branchShas.main;
    let activeBranch = 'main';
    let shaSequence = 0;
    const engineReloads = [];
    const replacedUrls = [];
    let mockEngineVer = options.engineVersion || currentVersion;
    let staleEngineReloadsLeft = options.staleReloads || 0;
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
                style: { display: (id === 'updBanner' || id === 'updNotesOverlay') ? 'none' : '' },
                dataset: {},
                value: id === 'scope' ? 'active' : '',
                checked: id === 'marks',
                listeners: {},
                addEventListener: function (name, fn) { this.listeners[name] = fn; }
            };
        }
        return elements[id];
    }
    ['updBanner', 'updVer', 'status', 'ver', 'updNotesOverlay', 'updNotesVersion', 'updNotesList'].forEach(element);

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
                const expectedRaw = rawRoot + '/' + activeSha + '/';
                if (cleanUrl === apiBase + '/commits/main' || cleanUrl === apiBase + '/commits/beta') {
                    activeBranch = cleanUrl.endsWith('/beta') ? 'beta' : 'main';
                    activeSha = branchShas[activeBranch];
                    res.statusCode = 200;
                    body = options.badApiResponse ? options.badApiResponse : JSON.stringify({ sha: activeSha });
                } else if (/commits\/(main|beta)\.atom/.test(cleanUrl)) {
                    res.statusCode = 200;
                    body = '<feed><entry><id>tag:github.com,2008:Grit::Commit/' + activeSha + '</id></entry></feed>';
                } else if (cleanUrl.indexOf(expectedRaw) !== 0) {
                    res.statusCode = 404;
                } else {
                    const rel = cleanUrl.slice(expectedRaw.length);
                    const remoteVersion = versionMap[activeBranch];
                    if (rel === 'version.json') {
                        res.statusCode = 200;
                        const info = { version: remoteVersion, files: manifest.files };
                        if (manifest.notes) info.notes = manifest.notes;
                        if (manifest.notesHistory) info.notesHistory = manifest.notesHistory;
                        body = JSON.stringify(info);
                    } else if (rel === options.failFile) {
                        res.statusCode = 503;
                    } else {
                        res.statusCode = 200;
                        body = fileBody(rel, remoteVersion, 'new');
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
        if (script.indexOf('$.evalFile(') !== -1) {
            engineReloads.push(script);
            setTimeout(function () {
                if (staleEngineReloadsLeft > 0) {
                    staleEngineReloadsLeft--;
                    callback('OK:' + currentVersion);
                    return;
                }
                try {
                    mockEngineVer = JSON.parse(fs.readFileSync(filePath(root, 'version.json'), 'utf8')).version;
                    callback('OK:' + mockEngineVer);
                } catch (e) {
                    callback('ERR:' + e.message);
                }
            }, 0);
            return;
        }
        const match = script.match(/^([A-Za-z0-9_]+)\(([\s\S]*)\)$/);
        assert(match, 'Некорректный evalScript: ' + script);
        const fn = match[1];
        const responses = {
            DUP_info: { ok: true, version: mockEngineVer, ae: '26.0' },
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
        location: {
            pathname: '/index.html',
            reload: function () { reloadCount++; },
            replace: function (url) { replacedUrls.push(String(url)); reloadCount++; }
        },
        require: options.nodeMode === 'cep_node' ? undefined : nodeRequire,
        cep_node: options.nodeMode === 'cep_node' ? { require: nodeRequire } : undefined,
        localStorage: {
            _data: Object.assign({ 'dupcheck.updateChannel': 'main' }, options.storageSeed || {}),
            getItem: function (k) { return Object.prototype.hasOwnProperty.call(this._data, k) ? this._data[k] : null; },
            setItem: function (k, v) { this._data[k] = String(v); }
        },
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
        setRemoteVersion: function (version) {
            versionMap[activeBranch] = version;
            versionMap.main = version;
            options.remoteVersion = version;
            shaSequence++;
            activeSha = shaSequence.toString(16).padStart(40, '0');
            branchShas[activeBranch] = activeSha;
            branchShas.main = activeSha;
        },
        reloadCount: function () { return reloadCount; },
        engineReloads: engineReloads,
        replacedUrls: replacedUrls,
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
        assert(h.requests.some(function (u) { return u.indexOf(apiBase + '/commits/main') === 0; }), 'SHA коммита должен запрашиваться через GitHub API');
        assert(h.requests.some(function (u) { return u.indexOf(rawRoot + '/' + defaultSha + '/main.js') === 0; }), 'Файлы должны скачиваться по точному SHA');
        assert(!h.requests.some(function (u) { return u.indexOf(rawRoot + '/main/') === 0; }), 'Нельзя скачивать пакет по плавающему /main/');
        await waitFor(function () { return h.reloadCount() === 1; }, 'перезагрузка CEP после обновления');
        assert.strictEqual(h.engineReloads.length, 1, 'JSXBIN должен быть загружен перед перезагрузкой CEP');
        assert(h.engineReloads[0].includes('jsx/dupcheck.jsxbin'), 'В reload должен передаваться JSXBIN');
        assert(h.replacedUrls.length === 1 && /index\.html\?_=\d+$/.test(h.replacedUrls[0]), 'Окно перезагружается через cache-buster URL: ' + JSON.stringify(h.replacedUrls));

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
        await waitFor(function () { return older.elements.status.textContent === 'В канале Stable последняя версия 1.3.0a, у вас установлена более новая сборка 1.3.0b — обновление не требуется.'; }, 'старая тестовая версия не предлагается');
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

async function testUpdateNotesWindow() {
    assert(Array.isArray(manifest.notes) && manifest.notes.length > 0, 'В version.json должны быть notes для теста.');
    assert(Array.isArray(manifest.notesHistory) && manifest.notesHistory.length >= 2, 'Должна быть история релизов.');
    const target = manifest.version;
    const g130 = manifest.notesHistory.filter(function (g) { return g.version === '1.3.0'; })[0];
    const g131 = manifest.notesHistory.filter(function (g) { return g.version === '1.3.1'; })[0];

    // Большой скачок: 1.2.5 → текущая версия — группы всех промежуточных релизов.
    const big = createHarness({
        remoteVersion: target,
        currentVersion: target,
        storageSeed: { 'dupcheck.lastVersionSeen': '1.2.5' }
    });
    try {
        await waitFor(function () { return big.elements.updNotesOverlay.style.display === 'flex'; }, 'окно истории после большого скачка');
        assert.strictEqual(big.elements.updNotesVersion.textContent, 'Переход: 1.2.5 → ' + target);
        assert(big.elements.updNotesList.innerHTML.indexOf('Версия 1.3.0') < big.elements.updNotesList.innerHTML.indexOf('Версия 1.3.1'), 'Релизы идут по порядку');
        assert(big.elements.updNotesList.innerHTML.includes(g130.items[0]) && big.elements.updNotesList.innerHTML.includes(g131.items[0]), 'Показаны изменения обоих релизов');
        assert(!big.elements.updNotesList.innerHTML.includes('<b>Версия 1.2.5'), 'Текущая исходная версия пользователя не повторяется в changelog');
        big.fire('updNotesClose');
        assert.strictEqual(big.elements.updNotesOverlay.style.display, 'none', 'Окно закрывается кнопкой');
    } finally {
        big.cleanup();
    }

    // Внутри одной номерной базы: только notes текущей тестовой сборки.
    const sameVersion = /a$/.test(target) ? target.replace(/a$/, 'b') : target;
    const numericBase = sameVersion.replace(/[a-z]$/, '');
    const same = createHarness({
        remoteVersion: sameVersion,
        currentVersion: sameVersion,
        storageSeed: { 'dupcheck.lastVersionSeen': numericBase + 'a' }
    });
    try {
        await waitFor(function () { return same.elements.updNotesOverlay.style.display === 'flex'; }, 'окно текущей сборки внутри серии');
        assert(same.elements.updNotesList.innerHTML.includes(manifest.notes[0]), 'Внутри серии показаны notes текущей сборки');
        assert(!same.elements.updNotesList.innerHTML.includes('<b>Версия 1.3.0'), 'При переходе внутри серии не подмешивается старый релиз');
    } finally {
        same.cleanup();
    }

    const fresh = createHarness({ remoteVersion: target, currentVersion: target });
    try {
        await new Promise(function (resolve) { setTimeout(resolve, 60); });
        assert.strictEqual(fresh.elements.updNotesOverlay.style.display, 'none', 'При первом запуске окно не показывается');
    } finally {
        fresh.cleanup();
    }
}

async function testAtomFallback() {
    const longSha = 'f'.repeat(64);
    const h = createHarness({
        remoteVersion: '1.3.1b',
        currentVersion: '1.3.1a',
        commitSha: longSha,
        badApiResponse: JSON.stringify({ message: 'нестандартный JSON без sha' })
    });
    try {
        await waitFor(function () { return h.elements.updBanner.style.display !== 'none'; }, 'баннер через Atom fallback');
        assert(h.requests.some(function (u) { return u.indexOf('commits/main.atom') !== -1; }), 'Atom-фид должен быть использован при пустом sha в API');
        assert(h.requests.some(function (u) { return u.indexOf(rawRoot + '/' + longSha + '/version.json') === 0; }), 'Из Atom должен извлекаться полный 64-символьный SHA');
        assert(!h.requests.some(function (u) { return u.indexOf(rawRoot + '/' + longSha.slice(0, 40) + '/version.json') === 0; }), 'Нельзя запрашивать урезанный 40-символьный путь');
        h.fire('updBtn');
        await waitFor(function () { return h.elements.status.textContent.indexOf('Обновлено до 1.3.1b.') === 0; }, 'установка через Atom fallback');
        assert.strictEqual(JSON.parse(fs.readFileSync(filePath(h.root, 'version.json'), 'utf8')).version, '1.3.1b');
    } finally {
        h.cleanup();
    }
}

async function testChannelSwitch() {
    const betaSha = 'b'.repeat(64);
    const h = createHarness({
        currentVersion: '1.3.1',
        remoteVersion: '1.3.1',
        branchVersions: { main: '1.3.1', beta: '1.3.2a' },
        betaCommitSha: betaSha
    });
    try {
        await new Promise(function (resolve) { setTimeout(resolve, 60); });
        assert.strictEqual(h.elements.updateChannel.value, 'main', 'Стабильная версия по умолчанию на Stable');
        assert.strictEqual(h.elements.updBanner.style.display, 'none', 'Stable не видит буквенную версию из beta');

        h.elements.updateChannel.value = 'beta';
        h.elements.updateChannel.listeners.change();
        await waitFor(function () { return h.elements.updBanner.style.display !== 'none'; }, 'предложение beta-версии');
        assert.strictEqual(h.elements.updVer.textContent, '1.3.2a');
        assert(h.requests.some(function (u) { return u.indexOf(apiBase + '/commits/beta') === 0; }), 'Проверяется ветка beta');
        assert(h.requests.some(function (u) { return u.indexOf(rawRoot + '/' + betaSha + '/version.json') === 0; }), 'version.json скачивается из SHA ветки beta');

        h.elements.updateChannel.value = 'main';
        h.elements.updateChannel.listeners.change();
        await waitFor(function () { return h.elements.status.textContent === 'У вас актуальная версия 1.3.1.'; }, 'возврат на Stable');
        assert.strictEqual(h.elements.updBanner.style.display, 'none');
    } finally {
        h.cleanup();
    }
    const betaNewer = createHarness({
        currentVersion: '1.3.2a',
        branchVersions: { main: '1.3.1', beta: '1.3.2a' },
        storageSeed: { 'dupcheck.updateChannel': 'beta' }
    });
    try {
        await new Promise(function (resolve) { setTimeout(resolve, 60); });
        betaNewer.elements.updateChannel.value = 'main';
        betaNewer.elements.updateChannel.listeners.change();
        await waitFor(function () { return betaNewer.elements.status.textContent.indexOf('В канале Stable последняя версия 1.3.1') === 0; }, 'понятный статус Stable при более новой Beta-сборке');
        assert.strictEqual(betaNewer.elements.ver.textContent, 'v1.3.2a', 'Номер установленной версии остаётся 1.3.2a');
        assert.strictEqual(betaNewer.elements.updBanner.style.display, 'none', 'Баннер понижения не показывается');
    } finally {
        betaNewer.cleanup();
    }
}

async function testStableRollbackToMain() {
    const mainSha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const betaSha = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const h = createHarness({
        currentVersion: '1.4.0b',
        branchVersions: { main: '1.3.3', beta: '1.4.0b' },
        commitSha: mainSha,
        betaCommitSha: betaSha,
        nodeMode: 'cep_node',
        storageSeed: { 'dupcheck.updateChannel': 'beta' }
    });
    try {
        await new Promise(function (resolve) { setTimeout(resolve, 60); });
        assert.strictEqual(h.elements.updateChannel.value, 'beta');
        h.fire('stableRollbackBtn');
        await waitFor(function () { return h.reloadCount() === 1; }, 'перезагрузка после возврата на стабильную');

        assert.strictEqual(JSON.parse(fs.readFileSync(filePath(h.root, 'version.json'), 'utf8')).version, '1.3.3', 'С на диск установлена числовая 1.3.3 из main');
        assert.strictEqual(h.elements.ver.textContent, 'v1.3.3');
        assert.strictEqual(h.elements.updateChannel.value, 'main', 'Канал переключён на Stable');
        assert.strictEqual(h.elements.status.textContent.indexOf('Установлена стабильная версия 1.3.3.'), 0, 'Понятный статус стабильного возврата');
        assert.strictEqual(h.elements.status.textContent.indexOf('1.4.0b') !== -1, false);
        assert.strictEqual(JSON.parse(fs.readFileSync(filePath(path.join(h.root, '_backup'), 'version.json'), 'utf8')).version, '1.4.0b', 'Прежняя тестовая версия сохранена в _backup');
        assert(h.requests.some(function (u) { return u.indexOf(apiBase + '/commits/main') === 0; }), 'Запрошена именно ветка main, а не beta');
        assert(h.requests.some(function (u) { return u.indexOf(rawRoot + '/' + mainSha + '/version.json') === 0; }), 'version.json скачан из точного SHA ветки main');
        assert(h.engineReloads.length >= 1, 'После стабильного возврата выполнена перезагрузка движка');
    } finally {
        h.cleanup();
    }

    // Защита: если в main вдруг попала версия с буквой, возврат отменяется.
    const dirty = createHarness({
        currentVersion: '1.4.0b',
        branchVersions: { main: '1.3.4a', beta: '1.4.0b' },
        storageSeed: { 'dupcheck.updateChannel': 'beta' }
    });
    try {
        await new Promise(function (resolve) { setTimeout(resolve, 60); });
        dirty.fire('stableRollbackBtn');
        await waitFor(function () { return dirty.elements.status.textContent.indexOf('числовая версия без букв') !== -1; }, 'отказ от буквенной версии в main');
        assertPanel(dirty.root, dirty.oldSnapshot);
        assert.strictEqual(dirty.reloadCount(), 0, 'Без перезагрузки при отмене');
    } finally {
        dirty.cleanup();
    }

    // Если уже стоит та же числовая версия — просто переключаем канал без переустановки.
    const same = createHarness({
        currentVersion: '1.3.3',
        branchVersions: { main: '1.3.3', beta: '1.4.0b' },
        storageSeed: { 'dupcheck.updateChannel': 'beta' }
    });
    try {
        await new Promise(function (resolve) { setTimeout(resolve, 60); });
        same.fire('stableRollbackBtn');
        await waitFor(function () { return same.elements.updateChannel.value === 'main'; }, 'переключение канала при совпадающей версии');
        assert.strictEqual(same.elements.status.textContent.indexOf('У вас уже установлена стабильная версия 1.3.3'), 0);
        assert.strictEqual(same.reloadCount(), 0);
    } finally {
        same.cleanup();
    }
}

async function testHardReloadRetriesOnStaleEngine() {
    const h = createHarness({
        remoteVersion: '1.3.4',
        currentVersion: '1.3.3',
        staleReloads: 1,
        nodeMode: 'cep_node',
        fileUri: true
    });
    try {
        await waitFor(function () { return h.elements.updBanner.style.display !== 'none'; }, 'баннер 1.3.4');
        h.fire('updBtn');
        await waitFor(function () { return h.reloadCount() === 1; }, 'перезагрузка окна после повторной загрузки движка');
        assert.strictEqual(h.engineReloads.length, 2, 'При ответе со старой версией движок загружается повторно');
        assert(h.engineReloads[0].indexOf('$.global.AE_DUP_LAST_ST = null') !== -1, 'Перед загрузкой сбрасываются кэши $.global');
        assert(h.replacedUrls[0].indexOf('index.html?_=') !== -1, 'Перезагрузка окна идёт с cache-buster параметром');

        const html = fs.readFileSync(path.join(project, 'index.html'), 'utf8');
        assert(/<script src="main\.js\?v=[^"]+"><\/script>/.test(html), 'index.html подключает main.js с cache-buster версией');
        assert(html.includes('http-equiv="Cache-Control"'), 'В index.html отключён кэш CEF через meta-тег');
    } finally {
        h.cleanup();
    }
}

async function testStartupEngineSelfHeal() {
    const h = createHarness({
        remoteVersion: '1.3.3',
        currentVersion: '1.3.3',
        engineVersion: '1.3.2',
        storageSeed: { 'dupcheck.updateChannel': 'main' }
    });
    try {
        await waitFor(function () { return h.engineReloads.length >= 1 && h.elements.ver.textContent === 'v1.3.3'; }, 'автоматическая догрузка движка при старте');
        assert.strictEqual(h.elements.ver.textContent, 'v1.3.3', 'После догрузки в шапке версия с диска');
        assert.strictEqual(h.reloadCount(), 0, 'Самолечение движка при старте не требует перезагрузки окна');
        await waitFor(function () { return h.elements.status.textContent.indexOf('Движок') !== 0; }, 'после догрузки запущен обычный статус панели');
    } finally {
        h.cleanup();
    }
}

(async function () {
    await testSuccessAndRollback();
    await testDownloadFailure();
    await testInstallFailure();
    await testPrereleaseSequence();
    await testPrereleaseRejectsOlderAndInvalid();
    await testUpdateNotesWindow();
    await testAtomFallback();
    await testChannelSwitch();
    await testHardReloadRetriesOnStaleEngine();
    await testStartupEngineSelfHeal();
    await testStableRollbackToMain();
    console.log('OK: SHA-пакет, Atom fallback, каналы Stable/Beta, обновление, откат, версии и окно.');
})().catch(function (error) {
    console.error(error.stack || error);
    process.exit(1);
});
