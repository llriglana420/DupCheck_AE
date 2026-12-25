// Общий jsdom-харнесс: поднимает настоящий React UI (ui-bundle.js) и хост main.js в реальном DOM.
// Внешняя сеть (GitHub API/raw) и часть Node fs заменены моками; файловая папка панели — временная на диске.
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');
const { JSDOM } = require('jsdom');

const project = path.resolve(__dirname, '..', '..');
const rawRoot = 'https://raw.githubusercontent.com/llriglana420/DupCheck_AE';
const apiBase = 'https://api.github.com/repos/llriglana420/DupCheck_AE';

const mainSource = fs.readFileSync(path.join(project, 'main.js'), 'utf8');
const csInterfaceSource = fs.readFileSync(path.join(project, 'CSInterface.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(project, 'index.html'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(project, 'version.json'), 'utf8'));

function ensureDir(dir) {
    fs.mkdirSync(dir, { recursive: true });
}

function filePath(root, rel) {
    return path.join.apply(path, [root].concat(rel.split('/')));
}

function uiBundleBytes() {
    return fs.readFileSync(path.join(project, 'ui-bundle.js'));
}

function fileBody(rel, version, prefix) {
    if (rel === 'version.json') {
        const data = { version: version, files: manifest.files };
        if (manifest.assets) data.assets = manifest.assets;
        if (manifest.notes) data.notes = manifest.notes;
        if (manifest.notesHistory) data.notesHistory = manifest.notesHistory;
        return JSON.stringify(data);
    }
    if (rel === 'ui-bundle.js') return uiBundleBytes();
    if (rel === 'jsx/dupcheck.jsxbin') return '@JSXBIN@ES@2.0@' + prefix;
    return prefix + ':' + rel;
}

function writePanel(root, version, prefix, options) {
    options = options || {};
    for (const rel of manifest.files) {
        const target = filePath(root, rel);
        ensureDir(path.dirname(target));
        fs.writeFileSync(target, fileBody(rel, version, prefix), 'utf8');
    }
    // Ассеты по умолчанию уже лежат локально с правильным хешем.
    // omitLocalAssets моделирует клиента <=1.3.4/1.3.5b, который скачал только 6 файлов ядра.
    if (!options.omitLocalAssets && manifest.assets) {
        for (const rel of Object.keys(manifest.assets)) {
            const target = filePath(root, rel);
            ensureDir(path.dirname(target));
            fs.writeFileSync(target, uiBundleBytes());
        }
    }
}

function snapshot(root) {
    const result = {};
    for (const rel of manifest.files) result[rel] = fs.readFileSync(filePath(root, rel), 'utf8');
    return result;
}

function assertPanel(root, expected) {
    const assert = require('assert');
    for (const rel of manifest.files) {
        assert.strictEqual(fs.readFileSync(filePath(root, rel), 'utf8'), expected[rel], rel);
    }
}

async function waitFor(predicate, message, timeoutMs) {
    const started = Date.now();
    const limit = timeoutMs || 4000;
    while (true) {
        let ok = false;
        try { ok = !!predicate(); } catch (e) { ok = false; }
        if (ok) return;
        if (Date.now() - started > limit) throw new Error('Таймаут: ' + message);
        await new Promise(function (resolve) { setTimeout(resolve, 10); });
    }
}

async function createHarness(options) {
    options = options || {};
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dupcheck-panel-test-'));
    const currentVersion = options.currentVersion || '1.1.1';
    const defaultSha = '1111111111111111111111111111111111111111';
    let reloadCount = 0;
    const branchShas = {
        main: options.commitSha || defaultSha,
        beta: options.betaCommitSha || options.commitSha || defaultSha
    };
    const versionMap = Object.assign({ main: options.remoteVersion, beta: options.remoteVersion }, options.branchVersions || {});
    let activeSha = branchShas.main;
    let activeBranch = 'main';
    let shaSequence = 0;
    const engineReloads = [];
    const replacedUrls = [];
    const requests = [];

    writePanel(root, currentVersion, 'old', options);
    const oldSnapshot = snapshot(root);
    let assetFailLeft = options.failAssetRequests || 0;

    let mockEngineVer = options.engineVersion || currentVersion;
    let staleEngineReloadsLeft = options.staleReloads || 0;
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
                        if (manifest.assets) info.assets = manifest.assets;
                        if (manifest.notes) info.notes = manifest.notes;
                        if (manifest.notesHistory) info.notesHistory = manifest.notesHistory;
                        body = JSON.stringify(info);
                    } else if (rel === options.failFile || (rel === 'ui-bundle.js' && assetFailLeft > 0)) {
                        if (rel === 'ui-bundle.js' && assetFailLeft > 0) assetFailLeft--;
                        res.statusCode = 503;
                    } else {
                        res.statusCode = 200;
                        body = fileBody(rel, remoteVersion, 'new');
                    }
                }
                callback(res);
                if (res.statusCode === 200) {
                    res.emit('data', Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8'));
                    res.emit('end');
                }
            }, 0);
            return req;
        }
    };

    function nodeRequire(name) {
        if (name === 'fs') return fsProxy;
        if (name === 'https') return fakeHttps;
        return require(name);
    }

    const storageSeed = Object.assign({ 'dupcheck.updateChannel': 'main' }, options.storageSeed || {});
    const xsCalls = [];

    function MockCSInterface() {}
    MockCSInterface.prototype.getSystemPath = function () {
        return options.fileUri ? 'file:\\' + root : root;
    };
    MockCSInterface.prototype.getHostEnvironment = function () {
        return JSON.stringify({ appName: 'AEFT', appVersion: '26.0' });
    };
    MockCSInterface.prototype.evalScript = function (script, callback) {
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
        if (!match) {
            setTimeout(function () { callback('EvalScript error.'); }, 0);
            return;
        }
        const fn = match[1];
        const args = match[2].trim() ? vm.runInNewContext('[' + match[2] + ']', {}) : [];
        xsCalls.push({ fn: fn, args: args });

        let custom;
        if (typeof options.onXs === 'function') custom = options.onXs(fn, args);
        if (custom !== undefined) {
            setTimeout(function () { callback(typeof custom === 'string' ? custom : JSON.stringify(custom)); }, 0);
            return;
        }

        const responses = {
            DUP_info: { ok: true, version: mockEngineVer, ae: '26.0' },
            DUP_check: { ok: false, empty: true, scope: args[0] || 'active', hint: 'Тестовый проект.' }
        };
        const payload = Object.prototype.hasOwnProperty.call(responses, fn)
            ? responses[fn]
            : { ok: false, error: 'Неожиданный ExtendScript-вызов: ' + fn };
        setTimeout(function () { callback(JSON.stringify(payload)); }, 0);
    };

    // Собираем HTML с тегами скриптов (код выполняем сами в нужном порядке в контексте window).
    const dom = new JSDOM(indexHtml, {
        url: 'https://cep.local/index.html',
        runScripts: 'outside-only',
        pretendToBeVisual: true,
        beforeParse: function (window) {
            window.CSInterface = MockCSInterface;
            window.require = options.nodeMode === 'cep_node' ? undefined : nodeRequire;
            if (options.nodeMode === 'cep_node') {
                window.cep_node = { require: nodeRequire };
            }
            window.__DUP_REDUCED_MOTION__ = true;
            window.__dupReloadWindow = function (url) {
                reloadCount++;
                replacedUrls.push(String(url));
            };
            if (!window.matchMedia) {
                window.matchMedia = function () {
                    return {
                        matches: false, media: '', onchange: null,
                        addListener: function () {}, removeListener: function () {},
                        addEventListener: function () {}, removeEventListener: function () {}, dispatchEvent: function () { return false; }
                    };
                };
            }
            if (!window.MessageChannel) window.MessageChannel = MessageChannel;
            if (!window.queueMicrotask) window.queueMicrotask = queueMicrotask;
            if (!window.requestAnimationFrame) window.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 16);
            if (!window.cancelAnimationFrame) window.cancelAnimationFrame = (id) => clearTimeout(id);
            for (const k of Object.keys(storageSeed)) window.localStorage.setItem(k, String(storageSeed[k]));
        }
    });

    const window = dom.window;
    // Убираем внешние <script src> чтобы jsdom ничего не пытался скачать.
    for (const s of Array.from(window.document.querySelectorAll('script'))) s.remove();

    window.eval(csInterfaceSource);
    window.CSInterface = MockCSInterface; // мок поверх реального CSInterface.js
    window.eval(mainSource);

    // Дожидаемся монтирования корневых контролов React (если не тестируем экран ошибки докачки).
    if (!options.deferUiWait) {
        await waitFor(function () {
            return window.document.getElementById('status') &&
                window.document.getElementById('updateChannel') &&
                window.document.getElementById('updBanner') &&
                window.document.getElementById('fileScan');
        }, 'монтирование React-панели');
    }

    const elementsProxy = new Proxy({}, {
        get: function (target, prop) {
            if (typeof prop === 'string') return window.document.getElementById(prop);
            return undefined;
        }
    });

    return {
        root: root,
        window: window,
        document: window.document,
        dom: dom,
        elements: elementsProxy,
        oldSnapshot: oldSnapshot,
        requests: requests,
        engineReloads: engineReloads,
        replacedUrls: replacedUrls,
        xsCalls: xsCalls,
        reloadCount: function () { return reloadCount; },
        storage: window.localStorage,
        setRemoteVersion: function (version) {
            versionMap[activeBranch] = version;
            versionMap.main = version;
            options.remoteVersion = version;
            shaSequence++;
            activeSha = shaSequence.toString(16).padStart(40, '0');
            branchShas[activeBranch] = activeSha;
            branchShas.main = activeSha;
        },
        fire: function (id) {
            const clickNow = () => {
                const el = window.document.getElementById(id);
                if (!el) throw new Error('Нет элемента #' + id);
                el.click();
            };
            const el = window.document.getElementById(id);
            if (el && !el.disabled) { clickNow(); return; }
            waitFor(function () {
                const n = window.document.getElementById(id);
                return n && !n.disabled;
            }, 'кнопка доступна для клика #' + id).then(clickNow).catch(function (err) {
                console.error(err);
                process.exitCode = 1;
            });
        },
        setSelect: function (id, value) {
            const el = window.document.getElementById(id);
            Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(el, String(value));
            el.dispatchEvent(new window.Event('change', { bubbles: true }));
        },
        setInput: function (id, value) {
            const el = window.document.getElementById(id);
            Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, String(value));
            el.dispatchEvent(new window.Event('input', { bubbles: true }));
        },
        setChecked: function (id, checked) {
            const el = window.document.getElementById(id);
            if (el.checked !== !!checked) el.click();
        },
        cleanup: function () {
            try { if (window.DUP_UI && window.DUP_UI.unmount) window.DUP_UI.unmount(); } catch (e) {}
            try { window.close(); } catch (e) {}
            try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) {}
        }
    };
}

module.exports = {
    createHarness,
    waitFor,
    assertPanel,
    writePanel,
    snapshot,
    filePath,
    fileBody,
    rawRoot,
    apiBase,
    project
};
