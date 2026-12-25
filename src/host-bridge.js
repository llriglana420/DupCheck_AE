(function () {
    var cs = new CSInterface();
    var busy = false;
    var SCOPE_RU = { active: 'активная композиция', project: 'весь проект', selected: 'выбранные в Project' };
    var backupAvailable = false;

    var UPDATE_RAW_ROOT = 'https://raw.githubusercontent.com/llriglana420/DupCheck_AE';
    var UPDATE_API_BASE = 'https://api.github.com/repos/llriglana420/DupCheck_AE';
    var PANEL_VER = '1.3.5c';
    var lastCheckAt = 0;
    var updateCheckBusy = false;
    var pendingUpdate = null;
    var UPDATE_FILES = ['CSXS/manifest.xml', 'index.html', 'main.js', 'CSInterface.js', 'jsx/dupcheck.jsxbin', 'version.json'];

    var viewListeners = [];
    var view = {
        busy: false,
        statusText: 'Готово.',
        statusCls: '',
        ver: 'v' + PANEL_VER,
        aeText: '',
        updBanner: false,
        updVer: '',
        channel: getUpdateChannel(),
        rollbackDisabled: true,
        stableDisabled: false,
        notesVisible: false,
        notesVersionText: '',
        notesData: { mode: 'flat', notes: [] },
        ready: false,
        autoCheckTick: 0
    };

    function patchView(p) {
        var next = {}, k;
        for (k in view) { if (view.hasOwnProperty(k)) next[k] = view[k]; }
        for (k in p) { if (p.hasOwnProperty(k)) next[k] = p[k]; }
        view = next;
        for (var i = 0; i < viewListeners.length; i++) viewListeners[i]();
    }

    function subscribeView(fn) {
        viewListeners.push(fn);
        return function () {
            for (var i = 0; i < viewListeners.length; i++) {
                if (viewListeners[i] === fn) { viewListeners.splice(i, 1); break; }
            }
        };
    }

    function setStatus(text, cls) {
        patchView({ statusText: String(text), statusCls: cls || '' });
    }

    function setBusy(b) {
        busy = b;
        patchView({ busy: b, rollbackDisabled: b || !backupAvailable, stableDisabled: b });
    }

    // Вызов ExtendScript: всегда ждём JSON-строку в ответе.
    function callXS(fn, args, cb) {
        var argStr = (args || []).map(function (a) {
            return typeof a === 'string' ? JSON.stringify(a) : String(a);
        }).join(',');
        cs.evalScript(fn + '(' + argStr + ')', function (raw) {
            var data = null;
            if (typeof raw === 'string' && raw.indexOf('__ERR__') === 0) {
                cb({ ok: false, error: 'Нет связи с AE: ' + raw });
                return;
            }
            try { data = JSON.parse(raw); }
            catch (e) { cb({ ok: false, error: 'Плохой ответ движка: ' + raw }); return; }
            cb(data);
        });
    }

    var PRESETS_KEY = 'dupcheck.namingPresets.v1';
    var ACTIVE_PRESET_KEY = 'dupcheck.activeNamingPreset';


    var RULE_DEFS = [
        { key: 'dirty', label: 'Дефекты имён (пробелы, символы)' },
        { key: 'copyMarkers', label: 'Маркеры копий (copy, final, (1))' },
        { key: 'duplicates', label: 'Одинаковые имена в Project' },
        { key: 'extensionMismatch', label: 'Несовпадение расширений' },
        { key: 'homoglyphs', label: 'Кириллица внутри латиницы' },
        { key: 'versionFormat', label: 'Число разрядов версии' },
        { key: 'template', label: 'Отклонение от шаблона' },
        { key: 'pattern', label: 'Свой regex-шаблон' }
    ];

    function defaultUiPreset() {
        var rules = {}, levels = {};
        for (var i = 0; i < RULE_DEFS.length; i++) {
            var k = RULE_DEFS[i].key;
            rules[k] = (k !== 'pattern');
            levels[k] = (k === 'duplicates' || k === 'pattern') ? 'error' : 'warning';
        }
        return {
            id: 'default',
            name: 'Основной',
            prefix: 'PRJ',
            separator: '_',
            useType: true,
            typeText: 'asset',
            includeVersion: true,
            versionDigits: 3,
            caseMode: 'keep',
            pattern: '^[A-Z]+_[a-z0-9]+_asset_v\\d{3}$',
            rules: rules,
            levels: levels
        };
    }

    function normalizeUiPreset(input) {
        var d = defaultUiPreset(), out = defaultUiPreset(), k, i;
        if (input && typeof input === 'object') {
            if (input.id != null && String(input.id).length) out.id = String(input.id).slice(0, 80);
            if (input.name != null && String(input.name).length) out.name = String(input.name).slice(0, 80);
            if (input.prefix != null) out.prefix = String(input.prefix).slice(0, 30);
            if (input.separator != null) out.separator = String(input.separator).slice(0, 3);
            if (typeof input.useType === 'boolean') out.useType = input.useType;
            if (input.typeText != null) out.typeText = String(input.typeText).slice(0, 30);
            if (typeof input.includeVersion === 'boolean') out.includeVersion = input.includeVersion;
            var vd = parseInt(input.versionDigits, 10);
            if (!isNaN(vd)) out.versionDigits = Math.max(2, Math.min(5, vd));
            if (input.caseMode === 'keep' || input.caseMode === 'lower' || input.caseMode === 'upper' || input.caseMode === 'title') out.caseMode = input.caseMode;
            if (input.pattern != null) out.pattern = String(input.pattern).slice(0, 200);
            if (input.rules && typeof input.rules === 'object') {
                for (k in d.rules) {
                    if (d.rules.hasOwnProperty(k) && typeof input.rules[k] === 'boolean') out.rules[k] = input.rules[k];
                }
            }
            if (input.levels && typeof input.levels === 'object') {
                for (k in d.levels) {
                    if (d.levels.hasOwnProperty(k) && (input.levels[k] === 'warning' || input.levels[k] === 'error')) out.levels[k] = input.levels[k];
                }
            }
        }
        for (i = 0; i < RULE_DEFS.length; i++) {
            if (!out.levels[RULE_DEFS[i].key]) out.levels[RULE_DEFS[i].key] = 'warning';
        }
        return out;
    }

    function fileMatchesFilter(item, filterValue, query) {
        if (filterValue === 'issues' && !item.hasIssues) return false;
        if (filterValue === 'errors') {
            var hasErr = false;
            for (var j = 0; j < (item.issues || []).length; j++) {
                if (item.issues[j].level === 'error') hasErr = true;
            }
            if (!hasErr) return false;
        }
        if (filterValue === 'footage' && item.type !== 'footage') return false;
        if (filterValue === 'comp' && item.type !== 'comp') return false;
        if (!query) return true;
        var hay = [item.name, item.fileName, item.filePath, item.folder, item.suggested, (item.layerNames || []).join(' ')].join(' ').toLowerCase();
        return hay.indexOf(query) !== -1;
    }

    function safePresetFileName(name) {
        return String(name || 'preset').replace(/[<>:"\/\\|?*]+/g, '_').replace(/^\s+|\s+$/g, '') || 'preset';
    }

    function getDiskPanelVersion() {
        try {
            var ctx = getUpdaterContext();
            var p = panelPath(ctx, panelRoot(ctx), 'version.json');
            var vj = JSON.parse(ctx.fs.readFileSync(p, 'utf8'));
            if (vj && isValidVersion(String(vj.version || ''))) return String(vj.version);
        } catch (ignore) {}
        return PANEL_VER;
    }

    function loadPresetsStore() {
        var list = null;
        try { list = JSON.parse(storeGet(PRESETS_KEY) || 'null'); } catch (e) { list = null; }
        var out = [], i, p;
        if (list && list.length) {
            for (i = 0; i < list.length; i++) {
                p = normalizeUiPreset(list[i]);
                var dup = false;
                for (var j = 0; j < out.length; j++) { if (out[j].id === p.id) dup = true; }
                if (!dup) out.push(p);
            }
        }
        if (!out.length) out.push(defaultUiPreset());
        var activeId = storeGet(ACTIVE_PRESET_KEY) || out[0].id;
        var found = false;
        for (i = 0; i < out.length; i++) { if (out[i].id === activeId) found = true; }
        if (!found) activeId = out[0].id;
        return { list: out, activeId: activeId };
    }

    function savePresetsStore(list, activeId) {
        storeSet(PRESETS_KEY, JSON.stringify(list));
        storeSet(ACTIVE_PRESET_KEY, activeId);
    }

    // Проверка слоёв — та же логика refresh(), но scope/marks и колбэк результата
    // приходят из React UI, а статус пишется в общий view через setStatus.
    function runLayerCheck(scope, marks, cb) {
        if (busy) return;
        scope = scope || 'active';
        marks = !!marks;
        setBusy(true);
        setStatus('Проверка: ' + SCOPE_RU[scope] + (marks ? '' : ' (без меток)') + '…', 'busy');
        callXS('DUP_check', [scope, marks], function (r) {
            setBusy(false);
            if (r && r.ok) {
                var c = r.counts || {}, parts = [];
                if (c.comps != null) parts.push('композиций: ' + c.comps);
                if (c.layers != null) parts.push('слоёв: ' + c.layers);
                if (c.problems != null) parts.push('проблем: ' + c.problems);
                setStatus('Режим: ' + SCOPE_RU[r.scope] + ' — ' + parts.join(' · '), '');
            } else if (r && r.empty) {
                setStatus('Режим: ' + SCOPE_RU[r.scope] + ' — нет данных. ' + (r.hint || ''), 'err');
            } else {
                setStatus('Ошибка при проверке: ' + ((r && r.error) || 'неизвестно'), 'err');
            }
            if (cb) cb(r);
        });
    }

    function hostImportPsd(scope, marks, cb) {
        if (busy) return;
        setBusy(true);
        setStatus('Выберите папку в диалоге AE…', 'busy');
        callXS('DUP_importPsd', [], function (r) {
            setBusy(false);
            r = r || {};
            if (r.cancelled) { setStatus('Отменено.'); if (cb) cb(r); return; }
            if (r.imported) {
                var msg = 'Импортировано PSD: ' + r.imported.length + ' из ' + r.total + ' — ' + r.folder;
                if (r.failed && r.failed.length) {
                    msg += '\nОшибки (' + r.failed.length + '):\n' + r.failed.join('\n');
                    setStatus(msg, 'err');
                } else {
                    setStatus(msg);
                }
                runLayerCheck(scope, marks, cb);
            } else {
                setStatus('Ошибка импорта: ' + (r.error || 'неизвестно'), 'err');
                if (cb) cb(r);
            }
        });
    }

    function hostSaveReport(cb) {
        if (busy) return;
        setBusy(true);
        callXS('DUP_saveReport', [], function (r) {
            setBusy(false);
            r = r || {};
            setStatus(r.ok ? 'Отчёт сохранён.' : ('Не сохранено: ' + (r.error || '')), r.ok ? '' : 'err');
            if (cb) cb(r);
        });
    }

    function hostSaveJson(cb) {
        if (busy) return;
        setBusy(true);
        callXS('DUP_saveJson', [], function (r) {
            setBusy(false);
            r = r || {};
            setStatus(r.ok ? 'JSON сохранён.' : ('Не сохранено: ' + (r.error || '')), r.ok ? '' : 'err');
            if (cb) cb(r);
        });
    }

    function hostRevealInAe(ref, cb) {
        callXS('DUP_reveal', [ref], function (r) {
            r = r || {};
            if (r.ok) setStatus('В AE открыто: ' + (r.name || ''));
            else setStatus(r.error || 'Не удалось перейти в AE.', 'err');
            if (cb) cb(r);
        });
    }

    // Вкладка «Файлы»: движковые вызовы с теми же именами функций и аргументами.
    function hostScanFiles(preset, cb) {
        if (busy) { cb(null); return; }
        setBusy(true);
        callXS('DUP_scanFiles', [JSON.stringify(preset)], function (r) {
            setBusy(false);
            cb(r);
        });
    }

    function hostTestTemplate(name, preset, cb) {
        if (busy) return;
        callXS('DUP_testNameTemplate', [name, JSON.stringify(preset)], function (r) {
            cb(r || { ok: false, error: 'нет ответа движка' });
        });
    }

    function hostExportPreset(preset, cb) {
        if (busy) return;
        setBusy(true);
        callXS('DUP_savePresetText', [safePresetFileName(preset.name) + '.json', JSON.stringify(preset, null, 2)], function (r) {
            setBusy(false);
            cb(r || { ok: false, error: 'ошибка сохранения' });
        });
    }

    function hostImportPreset(cb) {
        if (busy) return;
        setBusy(true);
        callXS('DUP_openPresetText', [], function (r) {
            setBusy(false);
            cb(r || { ok: false, error: 'ошибка чтения' });
        });
    }

    function hostRevealProjectItem(ref, cb) {
        callXS('DUP_revealProjectItem', [Number(ref)], cb);
    }

    // ==================== обновления с GitHub ====================
    // Сеть и файлы обслуживает встроенный в CEP Node.js. ExtendScript больше
    // не участвует в обновлении, поэтому права на запись сценариев AE не нужны.
    function getUpdaterContext() {
        var req = window.require;
        if (typeof req !== 'function' && window.cep_node && typeof window.cep_node.require === 'function') {
            req = window.cep_node.require;
        }
        if (typeof req !== 'function' && typeof cep_node !== 'undefined' && cep_node && typeof cep_node.require === 'function') {
            req = cep_node.require;
        }
        if (typeof req !== 'function' && typeof require === 'function') req = require;
        if (typeof req !== 'function') {
            throw new Error('Node.js недоступен: проверьте --enable-nodejs и --mixed-context в CSXS/manifest.xml и перезапустите AE.');
        }
        return {
            fs: req('fs'), path: req('path'), os: req('os'),
            https: req('https'), url: req('url'), Buffer: req('buffer').Buffer, crypto: req('crypto')
        };
    }

    function normalizePanelPath(value) {
        var root = String(value || '').trim();
        try { root = decodeURIComponent(root); } catch (ignore) {}
        if (/^file:/i.test(root)) {
            root = root.replace(/^file:/i, '');
            root = root.replace(/^[\\\/]+/, '');
            // Windows-диск: C:\...; иначе считаем адрес UNC: //server/share.
            if (!/^[A-Za-z]:[\\\/]/.test(root)) root = '//' + root;
        }
        if (/^[\\\/][A-Za-z]:[\\\/]/.test(root)) root = root.slice(1);
        return root;
    }

    function panelRoot(ctx) {
        var root = cs.getSystemPath ? cs.getSystemPath('extension') : '';
        if (!root && window.location && window.location.pathname) {
            var pathname = window.location.pathname;
            root = pathname.slice(0, pathname.lastIndexOf('/'));
        }
        if (!root) throw new Error('CEP не сообщил путь к папке панели.');
        return ctx.path.normalize(normalizePanelPath(root));
    }

    function panelPath(ctx, root, rel) {
        return ctx.path.join.apply(ctx.path, [root].concat(String(rel).split('/')));
    }

    function httpGet(url, cb, redirects, asBuffer) {
        var ctx, req, finished = false;
        function done(err, text) {
            if (finished) return;
            finished = true;
            if (err) { cb(err, asBuffer ? null : ''); return; }
            cb(null, text != null ? text : (asBuffer ? null : ''));
        }
        try { ctx = getUpdaterContext(); }
        catch (e) { done(e.message, ''); return; }
        var target = url + (url.indexOf('?') === -1 ? '?' : '&') + '_=' + Date.now();
        try {
            req = ctx.https.get(target, {
                headers: {
                    'User-Agent': 'DupCheck-CEP-Updater',
                    'Cache-Control': 'no-cache',
                    'Accept': '*/*'
                }
            }, function (res) {
                if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                    res.resume();
                    if ((redirects || 0) >= 5) { done('Слишком много перенаправлений.', ''); return; }
                    httpGet(ctx.url.resolve(target, res.headers.location), cb, (redirects || 0) + 1, asBuffer);
                    return;
                }
                if (res.statusCode !== 200) {
                    res.resume();
                    done('HTTP ' + res.statusCode, '');
                    return;
                }
                var chunks = [], total = 0;
                res.on('data', function (chunk) {
                    total += chunk.length;
                    if (total > 16 * 1024 * 1024) {
                        done('Файл обновления слишком большой.', '');
                        res.destroy();
                        return;
                    }
                    chunks.push(chunk);
                });
                res.on('error', function (e) { done(String(e.message || e), ''); });
                res.on('end', function () { var buf = ctx.Buffer.concat(chunks); done(null, asBuffer ? buf : buf.toString('utf8')); });
            });
            req.setTimeout(30000, function () {
                done('Превышено время ожидания.', '');
                req.abort();
            });
            req.on('error', function (e) { done(String(e.message || e), ''); });
        } catch (e) { done(String(e.message || e), ''); }
    }

    // Тестовые версии: 1.3.0a < 1.3.0b < 1.3.0.
    // В manifest.xml буквенный суффикс не записывается — там остаётся числовая база.
    function versionParts(v) {
        var m = String(v || '').match(/^(\d+(?:\.\d+){1,3})(?:([a-z]))?$/);
        if (!m) return null;
        return { nums: m[1].split('.'), suffix: m[2] || '' };
    }

    function isValidVersion(v) {
        return !!versionParts(v);
    }

    function compareVersions(a, b) {
        var pa = versionParts(a), pb = versionParts(b), i, na, nb;
        if (!pa || !pb) return 0;
        for (i = 0; i < 4; i++) {
            na = parseInt(pa.nums[i] || '0', 10) || 0;
            nb = parseInt(pb.nums[i] || '0', 10) || 0;
            if (na !== nb) return na < nb ? -1 : 1;
        }
        if (pa.suffix === pb.suffix) return 0;
        if (!pa.suffix) return 1;
        if (!pb.suffix) return -1;
        return pa.suffix < pb.suffix ? -1 : 1;
    }

    // Дополнительные файлы пакета (assets): version.json.files остаётся прежним 6-файловым
    // ядром (чтобы его принимали старые клиенты), а любые новые файлы идут в assets с SHA-256.
    function assetMap(info) {
        if (!info || !info.assets || Object.prototype.toString.call(info.assets) !== '[object Object]') return {};
        return info.assets;
    }

    function isSafeAssetPath(rel) {
        rel = String(rel || '');
        if (!rel || rel.length > 120) return false;
        if (!/^[A-Za-z0-9_.\-\/]+$/.test(rel)) return false;
        if (rel.charAt(0) === '/' || rel.indexOf('//') !== -1) return false;
        var parts = rel.split('/'), i;
        for (i = 0; i < parts.length; i++) {
            if (!parts[i] || parts[i] === '.' || parts[i] === '..') return false;
        }
        return true;
    }

    function packageAssetPaths(info) {
        var map = assetMap(info), keys = [], k;
        for (k in map) { if (map.hasOwnProperty(k)) keys.push(k); }
        return keys;
    }

    function packageInstallFiles(info) {
        var files = UPDATE_FILES.slice(), extra = packageAssetPaths(info), i;
        for (i = 0; i < extra.length; i++) {
            if (UPDATE_FILES.indexOf(extra[i]) === -1) files.push(extra[i]);
        }
        return files;
    }

    function sha256Hex(ctx, data) {
        return ctx.crypto.createHash('sha256').update(data).digest('hex').toLowerCase();
    }

    function verifySha256(ctx, data, expectedSha) {
        var exp = String(expectedSha || '').toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(exp)) return false;
        return sha256Hex(ctx, data) === exp;
    }

    function localAssetState(ctx, root, info) {
        var map = assetMap(info), paths = packageAssetPaths(info), missing = [];
        for (var i = 0; i < paths.length; i++) {
            var rel = paths[i], ok = false;
            try {
                var p = panelPath(ctx, root, rel);
                if (ctx.fs.existsSync(p)) ok = verifySha256(ctx, ctx.fs.readFileSync(p), map[rel]);
            } catch (e) { ok = false; }
            if (!ok) missing.push(rel);
        }
        return { allOk: missing.length === 0, missing: missing };
    }

    function parseUpdateInfo(txt) {
        var info;
        try { info = JSON.parse(txt); }
        catch (e) { throw new Error('version.json не является корректным JSON.'); }
        if (!info || !isValidVersion(info.version)) {
            throw new Error('В version.json указана некорректная версия.');
        }
        if (info.notes != null && (Object.prototype.toString.call(info.notes) !== '[object Array]' || info.notes.length > 30)) {
            throw new Error('В version.json указан некорректный список notes.');
        }
        if (info.notesHistory != null && (Object.prototype.toString.call(info.notesHistory) !== '[object Array]' || info.notesHistory.length > 50)) {
            throw new Error('В version.json указан некорректный список notesHistory.');
        }
        if (!info.files || Object.prototype.toString.call(info.files) !== '[object Array]' ||
            info.files.length !== UPDATE_FILES.length) {
            throw new Error('Список файлов в version.json неполный.');
        }
        var allowed = {}, seen = {}, i, rel;
        for (i = 0; i < UPDATE_FILES.length; i++) allowed[UPDATE_FILES[i]] = true;
        for (i = 0; i < info.files.length; i++) {
            rel = String(info.files[i]);
            if (!allowed[rel] || seen[rel]) throw new Error('Недопустимый список файлов обновления.');
            seen[rel] = true;
        }
        for (i = 0; i < UPDATE_FILES.length; i++) {
            if (!seen[UPDATE_FILES[i]]) throw new Error('В обновлении отсутствует ' + UPDATE_FILES[i]);
        }
        if (info.assets != null) {
            if (Object.prototype.toString.call(info.assets) !== '[object Object]') throw new Error('Поле assets в version.json должно быть объектом.');
            var aKeys = [], ak;
            for (ak in info.assets) { if (info.assets.hasOwnProperty(ak)) aKeys.push(ak); }
            if (aKeys.length > 50) throw new Error('Слишком много файлов в поле assets version.json.');
            for (var ai = 0; ai < aKeys.length; ai++) {
                var ap = aKeys[ai], av = String(info.assets[ap] || '').toLowerCase();
                if (!isSafeAssetPath(ap)) throw new Error('Небезопасный путь в assets: ' + ap);
                if (UPDATE_FILES.indexOf(ap) !== -1) throw new Error('Файл ' + ap + ' уже входит в основной список files.');
                if (!/^[0-9a-f]{64}$/.test(av)) throw new Error('Некорректный SHA-256 у файла в assets: ' + ap);
            }
        }
        return info;
    }

    function ensureDir(ctx, dir) {
        if (ctx.fs.existsSync(dir)) return;
        var parent = ctx.path.dirname(dir);
        if (parent !== dir) ensureDir(ctx, parent);
        try { ctx.fs.mkdirSync(dir); }
        catch (e) { if (!ctx.fs.existsSync(dir)) throw e; }
    }

    function removeTree(ctx, target) {
        if (!target || !ctx.fs.existsSync(target)) return;
        var stat = ctx.fs.lstatSync(target);
        if (!stat.isDirectory()) { ctx.fs.unlinkSync(target); return; }
        var names = ctx.fs.readdirSync(target);
        for (var i = 0; i < names.length; i++) removeTree(ctx, ctx.path.join(target, names[i]));
        ctx.fs.rmdirSync(target);
    }

    function copyPanelFiles(ctx, sourceRoot, targetRoot, relList, allowMissing) {
        var list = relList || UPDATE_FILES, copied = [], missing = [];
        for (var i = 0; i < list.length; i++) {
            var rel = list[i];
            var source = panelPath(ctx, sourceRoot, rel);
            var target = panelPath(ctx, targetRoot, rel);
            if (!ctx.fs.existsSync(source)) {
                if (allowMissing) { missing.push(rel); continue; }
                throw new Error('Не найден файл: ' + source);
            }
            ensureDir(ctx, ctx.path.dirname(target));
            ctx.fs.copyFileSync(source, target);
            copied.push(rel);
        }
        return { copied: copied, missing: missing };
    }

    function readVersionFileSafe(ctx, dir) {
        try {
            var p = panelPath(ctx, dir, 'version.json');
            if (!ctx.fs.existsSync(p)) return null;
            return JSON.parse(ctx.fs.readFileSync(p, 'utf8'));
        } catch (e) { return null; }
    }

    function hasCompleteBackup(ctx, root) {
        try {
            var backup = ctx.path.join(root, '_backup');
            for (var i = 0; i < UPDATE_FILES.length; i++) {
                if (!ctx.fs.existsSync(panelPath(ctx, backup, UPDATE_FILES[i]))) return false;
            }
            return true;
        } catch (e) { return false; }
    }

    function syncBackupButton() {
        try {
            var ctx = getUpdaterContext();
            backupAvailable = hasCompleteBackup(ctx, panelRoot(ctx));
        } catch (e) { backupAvailable = false; }
        patchView({ rollbackDisabled: busy || !backupAvailable, stableDisabled: busy });
    }

    function showUpdate(info) {
        pendingUpdate = info;
        patchView({ updVer: info.version, updBanner: true });
    }

    // Сначала получаем SHA коммита из GitHub API, затем берём version.json и файлы
    // только из raw/<sha>/... — без кэша ветки main и без смешивания версий файлов.
    function loadRemotePackageAtSha(sha, cb) {
        var base = UPDATE_RAW_ROOT + '/' + sha;
        httpGet(base + '/version.json', function (vErr, versionText) {
            if (vErr) { cb('version.json по SHA: ' + vErr, null); return; }
            var info;
            try { info = parseUpdateInfo(versionText); }
            catch (e) { cb(e.message, null); return; }
            cb(null, { info: info, base: base, sha: sha });
        });
    }

    function getUpdateChannel() {
        var saved = storeGet('dupcheck.updateChannel');
        if (saved === 'main' || saved === 'beta') return saved;
        var parts = versionParts(PANEL_VER);
        return parts && parts.suffix ? 'beta' : 'main';
    }

    function fetchBranchShaOnly(cb, channelName) {
        var channel = channelName === 'beta' ? 'beta' : (channelName === 'main' ? 'main' : getUpdateChannel());
        httpGet(UPDATE_API_BASE + '/commits/' + channel, function (err, txt) {
            var data, sha = '', reason = '';
            if (!err) {
                try { data = JSON.parse(txt); }
                catch (e) { reason = 'ответ не JSON'; }
                if (data && typeof data === 'object') {
                    if (data.sha) sha = String(data.sha);
                    else if (data.object && data.object.sha) sha = String(data.object.sha);
                    if (data.message) reason = String(data.message);
                }
                sha = sha.replace(/^\s+|\s+$/g, '');
                if (/^([0-9a-f]{40}|[0-9a-f]{64})$/i.test(sha)) { cb(null, sha); return; }
                if (!reason) reason = 'нет SHA: ' + String(txt || '').slice(0, 160);
            } else {
                reason = String(err);
            }

            var atomUrl = 'https://github.com/llriglana420/DupCheck_AE/commits/' + channel + '.atom';
            httpGet(atomUrl, function (aErr, xml) {
                var m = aErr ? null : String(xml || '').match(/Commit\/([0-9a-f]{40,64})(?![0-9a-f])|commit\/([0-9a-f]{40,64})(?![0-9a-f])/i);
                var atomSha = m ? (m[1] || m[2]) : '';
                if (atomSha && /^([0-9a-f]{40}|[0-9a-f]{64})$/i.test(atomSha)) { cb(null, atomSha); return; }
                cb('GitHub API: ' + reason + '; резерв Atom: ' + (aErr || 'SHA не найден'), null);
            });
        });
    }

    function fetchRemotePackage(cb, channelName) {
        var channel = channelName === 'beta' ? 'beta' : (channelName === 'main' ? 'main' : getUpdateChannel());
        fetchBranchShaOnly(function (err, sha) {
            if (err || !sha) { cb(err || 'SHA коммита не найден', null); return; }
            loadRemotePackageAtSha(sha, cb);
        }, channel);
    }

    // silent=true — фоновая проверка без смены статуса при ошибке.
    function checkUpdates(silent) {
        if (!UPDATE_API_BASE || updateCheckBusy || busy) return;
        updateCheckBusy = true;
        var channelAtStart = getUpdateChannel();
        if (!silent) {
            setBusy(true);
            setStatus('Проверяю обновления…', 'busy');
        }
        function finish() {
            updateCheckBusy = false;
            if (!silent) setBusy(false);
        }
        fetchRemotePackage(function (err, pack) {
            if (channelAtStart !== getUpdateChannel()) { finish(); return; }
            if (err || !pack) {
                finish();
                if (!silent) setStatus('Проверка обновлений не удалась: ' + (err || 'пустой ответ'), 'err');
                return;
            }
            var info = pack.info;
            if (compareVersions(info.version, PANEL_VER) > 0) {
                showUpdate(info);
                if (!silent) setStatus('Доступна новая версия ' + info.version + ' (у вас ' + PANEL_VER + ', коммит ' + pack.sha.slice(0, 7) + ').');
            } else {
                pendingUpdate = null;
                patchView({ updBanner: false });
                if (!silent) {
                    if (compareVersions(info.version, PANEL_VER) < 0) {
                        var chLabel = channelAtStart === 'beta' ? 'Beta' : 'Stable';
                        setStatus('В канале ' + chLabel + ' последняя версия ' + info.version + ', у вас установлена более новая сборка ' + PANEL_VER + ' — обновление не требуется.');
                    } else {
                        setStatus('У вас актуальная версия ' + PANEL_VER + '.');
                    }
                }
            }
            finish();
        }, channelAtStart);
    }

    // После замены файлов загружаем JSXBIN вручную и перезагружаем CEP-страницу.
    // Простого location.reload() недостаточно, если ExtendScript уже кэшировал JSX.
    // Формируем ExtendScript-скрипт жёсткой перезагрузки: сбрасываем кэши в $.global,
    // загружаем JSXBIN и сразу сверяем версию реального движка через DUP_info().
    // Ошибки НЕ глотаются — возвращаем строку с описанием для диагностики и повторов.
    function buildEngineReloadScript(jsxPath) {
        return 'var __dupOut = "ERR:неизвестно"; try {' +
            '$.global.AE_DUP_LAST_ST = null; $.global.AE_DUP_REFS = null;' +
            '$.global.AE_DUP_FILE_REFS = null; $.global.AE_DUP_CHECK = null;' +
            '$.evalFile(' + JSON.stringify(jsxPath) + ');' +
            'var __dupInfo = JSON.parse(DUP_info());' +
            '__dupOut = "OK:" + String(__dupInfo && __dupInfo.version ? __dupInfo.version : "?");' +
            '} catch (e) { __dupOut = "ERR:" + String(e) + (e && e.line ? " (строка " + e.line + ")" : ""); } __dupOut;';
    }

    // Повторяем загрузку до 3 раз (0, 300, 900 мс) — сразу после копирования файлов
    // антивирус или файловый кэш могут недолго держать старый/незаблокированный JSXBIN.
    function loadEngineVerified(jsxPath, expectedVer, cb) {
        var delays = [0, 300, 900], attempt = 0, lastDetail = '';
        function run() {
            var doneCb = false;
            var timer = setTimeout(function () {
                if (doneCb) return;
                doneCb = true;
                lastDetail = 'таймаут ответа ExtendScript';
                nextAttempt();
            }, 3000);
            cs.evalScript(buildEngineReloadScript(jsxPath), function (raw) {
                if (doneCb) return;
                doneCb = true;
                clearTimeout(timer);
                var s = String(raw == null ? '' : raw);
                if (s.indexOf('OK:') === 0 && (!expectedVer || s.slice(3) === expectedVer)) {
                    cb(true, s.slice(3));
                    return;
                }
                if (s.indexOf('OK:') === 0) lastDetail = 'движок отдал версию ' + s.slice(3) + ' вместо ' + expectedVer;
                else lastDetail = s || 'пустой ответ ExtendScript';
                nextAttempt();
            });
        }
        function nextAttempt() {
            attempt++;
            if (attempt < delays.length) setTimeout(run, delays[attempt]);
            else cb(false, lastDetail);
        }
        run();
    }

    // Жёсткая перезагрузка окна панели с cache-buster: обходим браузерный кэш CEF.
    function reloadPanelWindowHard() {
        if (typeof window.__dupReloadWindow === 'function') {
            var __ts = new Date().getTime();
            var __base = String(window.location.pathname || 'index.html').split('/').pop() || 'index.html';
            window.__dupReloadWindow(__base + '?_=' + __ts);
            return;
        }
        var ts = new Date().getTime();
        try {
            if (window.location && typeof window.location.replace === 'function') {
                var base = String(window.location.pathname || 'index.html').split('/').pop() || 'index.html';
                window.location.replace(base + '?_=' + ts);
                return;
            }
        } catch (ignoreReplace) {}
        if (window.location && typeof window.location.reload === 'function') {
            window.location.reload();
        }
    }

    function restartCepPanel(message, expectedVer) {
        var targetVer = expectedVer || PANEL_VER;
        setBusy(true);
        setStatus(message + ' Жёстко перезагружаю движок панели…', 'busy');
        var jsxPath = null;
        try {
            var ctx = getUpdaterContext();
            jsxPath = panelPath(ctx, panelRoot(ctx), 'jsx/dupcheck.jsxbin').replace(/\\/g, '/');
        } catch (e) {}
        if (!jsxPath) {
            setBusy(false);
            reloadPanelWindowHard();
            return;
        }
        var finished = false;
        var guard = setTimeout(function () {
            if (finished) return;
            finished = true;
            setBusy(false);
            reloadPanelWindowHard();
        }, 8000);
        loadEngineVerified(jsxPath, targetVer, function (ok, detail) {
            if (finished) return;
            finished = true;
            clearTimeout(guard);
            setBusy(false);
            if (ok) {
                setStatus(message + ' Движок перезагружен (v' + detail + '). Перезапускаю окно панели…', '');
                setTimeout(reloadPanelWindowHard, 120);
            } else {
                setStatus(message + ' Движок не подтвердил перезагрузку (' + detail + '). Повторю при открытии окна…', 'err');
                setTimeout(reloadPanelWindowHard, 900);
            }
        });
    }

    // Пакет скачивается в %TEMP%, затем Node.js создаёт бэкап и заменяет
    // файлы. Если замена прервалась, уже изменённые файлы восстанавливаются.
    // Общая установка скачанного пакета из точного SHA: %TEMP% -> проверка целостности ->
    // бэкап текущих файлов в _backup -> копирование 6 файлов (с автооткатом при ошибке) ->
    // жёсткая перезагрузка движка и окна. opts.switchToMain переключает канал на Stable.
    function installPackageFromBase(pack, opts) {
        opts = opts || {};
        var info = pack.info, packageBase = pack.base;
        var ctx, root, stage;
        try {
            ctx = getUpdaterContext();
            root = panelRoot(ctx);
            stage = ctx.fs.mkdtempSync(ctx.path.join(ctx.os.tmpdir(), 'dupcheck-update-'));
        } catch (e) {
            setBusy(false);
            setStatus('Не удалось создать временную папку в %TEMP%: ' + String(e.message || e), 'err');
            return;
        }

        function abortUpdate(message) {
            try { removeTree(ctx, stage); } catch (ignore) {}
            syncBackupButton();
            setBusy(false);
            setStatus(message, 'err');
        }

        var installFiles = packageInstallFiles(info), assetHashes = assetMap(info);

        function install() {
            setStatus(opts.statusPrefix || 'Файлы скачаны. Создаю бэкап и устанавливаю обновление…', 'busy');
            var backup = ctx.path.join(root, '_backup');
            try { removeTree(ctx, backup); } catch (ignoreOldBackup) {}
            try {
                // Ядро из 6 файлов должно существовать локально; новые ассеты могли ещё не скачиваться.
                copyPanelFiles(ctx, root, backup, UPDATE_FILES, false);
                copyPanelFiles(ctx, root, backup, packageAssetPaths(info), true);
            } catch (backupError) {
                abortUpdate('Обновление отменено — бэкап не удался: ' +
                    String(backupError.message || backupError) + '. Текущая версия не изменена.');
                return;
            }

            var replaced = [], backupExisted = {};
            for (var bi = 0; bi < installFiles.length; bi++) {
                backupExisted[installFiles[bi]] = ctx.fs.existsSync(panelPath(ctx, backup, installFiles[bi]));
            }
            try {
                for (var i = 0; i < installFiles.length; i++) {
                    var rel = installFiles[i];
                    var target = panelPath(ctx, root, rel);
                    ensureDir(ctx, ctx.path.dirname(target));
                    replaced.push(rel);
                    ctx.fs.copyFileSync(panelPath(ctx, stage, rel), target);
                }
            } catch (installError) {
                var rollbackErrors = [];
                for (var j = 0; j < replaced.length; j++) {
                    try {
                        if (backupExisted[replaced[j]]) {
                            ctx.fs.copyFileSync(panelPath(ctx, backup, replaced[j]), panelPath(ctx, root, replaced[j]));
                        } else {
                            removeTree(ctx, panelPath(ctx, root, replaced[j]));
                        }
                    } catch (restoreError) { rollbackErrors.push(replaced[j] + ': ' + String(restoreError.message || restoreError)); }
                }
                var message = 'Обновление не установлено: ' + String(installError.message || installError);
                if (!rollbackErrors.length) message += '. Прежняя версия восстановлена.';
                else message += '. Ошибки восстановления: ' + rollbackErrors.join('; ');
                abortUpdate(message);
                return;
            }

            try { removeTree(ctx, stage); } catch (ignoreCleanup) {}
            PANEL_VER = info.version;
            backupAvailable = true;
            pendingUpdate = null;
            patchView({ ver: 'v' + PANEL_VER, updBanner: false });
            if (opts.switchToMain) {
                patchView({ channel: 'main' });
                storeSet('dupcheck.updateChannel', 'main');
            }
            setBusy(false);
            var doneMessage = opts.doneMessage || ('Обновлено до ' + PANEL_VER + '.');
            restartCepPanel(doneMessage, PANEL_VER);
        }

        var idx = 0;
        function next() {
            if (idx >= installFiles.length) { install(); return; }
            var rel = installFiles[idx++], isAsset = Object.prototype.hasOwnProperty.call(assetHashes, rel);
            setStatus('Скачиваю ' + rel + ' (' + idx + '/' + installFiles.length + ')…', 'busy');
            httpGet(packageBase + '/' + rel, function (downloadError, body) {
                if (downloadError) {
                    abortUpdate('Не удалось скачать ' + rel + ': ' + downloadError + '. Текущая версия не изменена.');
                    return;
                }
                if (isAsset && !verifySha256(ctx, body, assetHashes[rel])) {
                    abortUpdate('Файл ' + rel + ' не прошёл проверку SHA-256. Текущая версия не изменена.');
                    return;
                }
                if (rel === 'jsx/dupcheck.jsxbin' && String(body).indexOf('@JSXBIN@ES@') !== 0) {
                    abortUpdate('Файл движка JSXBIN повреждён. Текущая версия не изменена.');
                    return;
                }
                if (rel === 'version.json') {
                    try {
                        if (parseUpdateInfo(String(body)).version !== info.version) throw new Error('версия изменилась во время загрузки');
                    } catch (e) {
                        abortUpdate('Пакет обновления несогласован: ' + e.message);
                        return;
                    }
                }
                try {
                    var target = panelPath(ctx, stage, rel);
                    ensureDir(ctx, ctx.path.dirname(target));
                    ctx.fs.writeFileSync(target, body);
                } catch (writeError) {
                    abortUpdate('Не удалось подготовить ' + rel + ': ' +
                        String(writeError.message || writeError) + '. Текущая версия не изменена.');
                    return;
                }
                next();
            }, 0, isAsset);
        }
        next();
    }

    function runUpdate() {
        if (busy) return;
        setBusy(true);
        setStatus('Проверяю пакет обновления по точному коммиту…', 'busy');
        fetchRemotePackage(function (err, pack) {
            if (err || !pack) {
                setBusy(false);
                setStatus('Не удалось получить пакет обновления: ' + (err || 'пустой ответ'), 'err');
                return;
            }
            var info = pack.info;
            if (compareVersions(info.version, PANEL_VER) <= 0) {
                pendingUpdate = null;
                patchView({ updBanner: false });
                setBusy(false);
                setStatus('Уже установлена актуальная версия ' + PANEL_VER + '.');
                return;
            }
            installPackageFromBase(pack, { doneMessage: 'Обновлено до ' + info.version + '.' });
        });
    }

    // Возврат на последнюю СТАБИЛЬНУЮ числовую версию из ветки main (без букв).
    // Разрешён явный откат с более новой тестовой сборки; текущая версия бэкапится в _backup.
    function runStableRollback() {
        if (busy) return;
        setBusy(true);
        setStatus('Ищу последний стабильный релиз в канале Stable…', 'busy');
        fetchRemotePackage(function (err, pack) {
            if (err || !pack) {
                setBusy(false);
                setStatus('Не удалось получить стабильный релиз: ' + (err || 'пустой ответ') + '. Текущая версия не изменена.', 'err');
                return;
            }
            var info = pack.info;
            var parts = versionParts(info.version);
            if (!parts || parts.suffix) {
                setBusy(false);
                setStatus('В канале Stable ожидалась числовая версия без букв, а получена ' + info.version + '. Возврат отменён, файлы не тронуты.', 'err');
                return;
            }
            if (info.version === PANEL_VER) {
                patchView({ channel: 'main' });
                storeSet('dupcheck.updateChannel', 'main');
                pendingUpdate = null;
                patchView({ updBanner: false });
                setBusy(false);
                setStatus('У вас уже установлена стабильная версия ' + PANEL_VER + '. Канал переключён на Stable.', '');
                return;
            }
            installPackageFromBase(pack, {
                switchToMain: true,
                doneMessage: 'Установлена стабильная версия ' + info.version + '.',
                statusPrefix: 'Файлы стабильного релиза скачаны. Создаю бэкап текущей версии и возвращаю Stable…'
            });
        }, 'main');
    }

    function runRollback() {
        if (busy) return;
        setBusy(true);
        setStatus('Откатываю к предыдущей версии…', 'busy');
        var ctx, root, safety;
        try {
            ctx = getUpdaterContext();
            root = panelRoot(ctx);
            if (!hasCompleteBackup(ctx, root)) throw new Error('Полный бэкап в папке _backup не найден.');
            safety = ctx.fs.mkdtempSync(ctx.path.join(ctx.os.tmpdir(), 'dupcheck-rollback-'));
            copyPanelFiles(ctx, root, safety, packageInstallFiles(readVersionFileSafe(ctx, root)), true); // страховка текущего состояния
        } catch (e) {
            try { if (ctx && safety) removeTree(ctx, safety); } catch (ignore) {}
            setBusy(false);
            setStatus('Откат не удался: ' + String(e.message || e), 'err');
            return;
        }

        var backup = ctx.path.join(root, '_backup'), replaced = [];
        var backupInfo = readVersionFileSafe(ctx, backup);
        var curInfo = readVersionFileSafe(ctx, root);
        var backupFiles = packageInstallFiles(backupInfo), curFiles = packageInstallFiles(curInfo);
        try {
            for (var i = 0; i < backupFiles.length; i++) {
                var bRel = backupFiles[i];
                if (!ctx.fs.existsSync(panelPath(ctx, backup, bRel))) continue;
                replaced.push(bRel);
                ensureDir(ctx, ctx.path.dirname(panelPath(ctx, root, bRel)));
                ctx.fs.copyFileSync(panelPath(ctx, backup, bRel), panelPath(ctx, root, bRel));
            }
            // Удаляем файлы текущей версии, которых не было в восстанавливаемом бэкапе (например, ассеты).
            for (var d = 0; d < curFiles.length; d++) {
                if (UPDATE_FILES.indexOf(curFiles[d]) !== -1) continue; // ядро уже восстановлено
                if (backupFiles.indexOf(curFiles[d]) === -1) removeTree(ctx, panelPath(ctx, root, curFiles[d]));
            }
        } catch (rollbackError) {
            var restoreErrors = [];
            for (var j = 0; j < replaced.length; j++) {
                try { ctx.fs.copyFileSync(panelPath(ctx, safety, replaced[j]), panelPath(ctx, root, replaced[j])); }
                catch (restoreError) { restoreErrors.push(replaced[j] + ': ' + String(restoreError.message || restoreError)); }
            }
            try { removeTree(ctx, safety); } catch (ignoreCleanup) {}
            setBusy(false);
            var message = 'Откат не удался: ' + String(rollbackError.message || rollbackError);
            if (!restoreErrors.length) message += '. Состояние до отката восстановлено.';
            else message += '. Ошибки восстановления: ' + restoreErrors.join('; ');
            setStatus(message, 'err');
            return;
        }

        try {
            removeTree(ctx, safety);
            var restored = readVersionFileSafe(ctx, root);
            if (restored && isValidVersion(String(restored.version || ''))) {
                PANEL_VER = String(restored.version);
                patchView({ ver: 'v' + PANEL_VER });
            }
        } catch (ignoreVersion) {}
        pendingUpdate = null;
        patchView({ updBanner: false });
        setBusy(false);
        restartCepPanel('Откат выполнен (' + replaced.length + ' файлов).', PANEL_VER);
    }

    // ==================== окно «Что нового» ====================
    var NOTES_LAST_KEY = 'dupcheck.lastVersionSeen';
    var NOTES_SHOWN_KEY = 'dupcheck.updateNotesShownFor';
    var currentNotesUrl = '';

    function storeGet(key) {
        try { return window.localStorage ? window.localStorage.getItem(key) : null; }
        catch (e) { return null; }
    }

    function storeSet(key, value) {
        try { if (window.localStorage) window.localStorage.setItem(key, value); }
        catch (ignore) {}
    }

    function readPanelVersionFile(ctx, root, subdir) {
        var p = panelPath(ctx, subdir ? panelPath(ctx, root, subdir) : root, 'version.json');
        if (!ctx.fs.existsSync(p)) return null;
        try { return JSON.parse(ctx.fs.readFileSync(p, 'utf8')); } catch (e) { return null; }
    }

    function openNotesUrl() {
        try {
            if (window.cep && window.cep.util && window.cep.util.openURLInDefaultBrowser) {
                window.cep.util.openURLInDefaultBrowser(currentNotesUrl);
                return;
            }
            if (typeof window.open === 'function') window.open(currentNotesUrl, '_blank');
        } catch (ignore) {}
    }

    function cleanNotesList(value) {
        var result = [];
        if (Object.prototype.toString.call(value) !== '[object Array]') return result;
        for (var i = 0; i < value.length && result.length < 20; i++) {
            if (String(value[i] || '').trim()) result.push(String(value[i]));
        }
        return result;
    }

    // Те же правила выбора, что были в buildUpdateNotesHtml, но возвращают данные для React.
    function buildUpdateNotesData(localInfo, previous, current) {
        var prevBase = versionParts(previous), currBase = versionParts(current), groups = [], i, g, notes;
        if (prevBase && currBase) {
            var prevNumeric = prevBase.nums.join('.'), currNumeric = currBase.nums.join('.');
            if (compareVersions(prevNumeric, currNumeric) < 0 &&
                    Object.prototype.toString.call(localInfo.notesHistory) === '[object Array]') {
                for (i = 0; i < localInfo.notesHistory.length; i++) {
                    g = localInfo.notesHistory[i];
                    if (!g || !isValidVersion(g.version)) continue;
                    var gp = versionParts(g.version);
                    if (!gp || gp.suffix || compareVersions(g.version, prevNumeric) <= 0 || compareVersions(g.version, currNumeric) > 0) continue;
                    notes = cleanNotesList(g.items);
                    if (notes.length) groups.push({ version: g.version, title: String(g.title || ''), notes: notes });
                }
                groups.sort(function (a, b) { return compareVersions(a.version, b.version); });
                if (groups.length) return { mode: 'groups', groups: groups };
            }
        }
        notes = cleanNotesList(localInfo.notes);
        if (!notes.length) notes = ['Файлы панели обновлены. Подробности — в CHANGELOG.md и на странице релизов.'];
        return { mode: 'flat', notes: notes };
    }

    function maybeShowUpdateNotes() {
        try {
            var ctx = getUpdaterContext(), root = panelRoot(ctx);
            var localInfo = readPanelVersionFile(ctx, root, '');
            if (!localInfo) return;
            var current = String(localInfo.version || PANEL_VER);
            var previous = storeGet(NOTES_LAST_KEY) || '';
            if (!previous) {
                var backupInfo = readPanelVersionFile(ctx, root, '_backup');
                if (backupInfo && isValidVersion(String(backupInfo.version || ''))) previous = String(backupInfo.version);
            }
            if (previous && isValidVersion(current) && compareVersions(current, previous) > 0 &&
                    storeGet(NOTES_SHOWN_KEY) !== current) {
                patchView({
                    notesVersionText: 'Переход: ' + previous + ' → ' + current,
                    notesData: buildUpdateNotesData(localInfo, previous, current),
                    notesVisible: true
                });
                currentNotesUrl = String(localInfo.releaseUrl || 'https://github.com/llriglana420/DupCheck_AE/blob/main/CHANGELOG.md');
                storeSet(NOTES_SHOWN_KEY, current);
            }
            storeSet(NOTES_LAST_KEY, current);
        } catch (ignoreNotes) {}
    }

    // Старт: сверка версии движка с диском и жёсткая догрузка при рассинхроне (логика 1.3.4).
    function startPanelUi(info) {
        patchView({
            ver: 'v' + PANEL_VER,
            aeText: (info && info.ok && info.ae) ? ('[AE ' + info.ae + ']') : view.aeText,
            autoCheckTick: view.autoCheckTick + 1
        });
        if (UPDATE_API_BASE) {
            lastCheckAt = Date.now();
            checkUpdates(true);
        }
        syncBackupButton();
        maybeShowUpdateNotes();
        patchView({ ready: true });
    }

    function bootPanel(attempt) {
        var diskVer = getDiskPanelVersion();
        if (diskVer !== PANEL_VER && isValidVersion(diskVer)) PANEL_VER = diskVer;
        callXS('DUP_info', [], function (r) {
            if (r && r.ok && String(r.version || '') === PANEL_VER) {
                startPanelUi(r);
                return;
            }
            var detail = (r && r.ok) ? ('в памяти v' + r.version + ', на диске v' + PANEL_VER) : ((r && r.error) || 'нет ответа DUP_info');
            if (attempt >= 3) {
                setStatus('Движок панели не удалось перезагрузить (' + detail + '). Закройте и откройте панель через Window → Extensions.', 'err');
                startPanelUi(r && r.ok ? r : null);
                return;
            }
            setStatus('Движок не совпадает с файлами (' + detail + ') — жёстко перезагружаю движок…', 'busy');
            var jsxPath = null;
            try {
                var ctx = getUpdaterContext();
                jsxPath = panelPath(ctx, panelRoot(ctx), 'jsx/dupcheck.jsxbin').replace(/\\/g, '/');
            } catch (ePath) {}
            if (!jsxPath) {
                startPanelUi(r && r.ok ? r : null);
                return;
            }
            loadEngineVerified(jsxPath, PANEL_VER, function () {
                setTimeout(function () { bootPanel(attempt + 1); }, 100);
            });
        });
    }

    function setChannel(ch) {
        ch = ch === 'beta' ? 'beta' : 'main';
        storeSet('dupcheck.updateChannel', ch);
        pendingUpdate = null;
        patchView({ channel: ch, updBanner: false });
        checkUpdates(false);
    }

    window.addEventListener('focus', function () {
        if (!UPDATE_API_BASE) return;
        if (Date.now() - lastCheckAt < 30 * 60 * 1000) return;
        lastCheckAt = Date.now();
        checkUpdates(true);
    });

    var hostApi = {
        getView: function () { return view; },
        subscribe: subscribeView,
        scopeRu: SCOPE_RU,
        presetRules: RULE_DEFS,
        defaultPreset: defaultUiPreset,
        normalizePreset: normalizeUiPreset,
        fileMatchesFilter: fileMatchesFilter,
        loadPresetsStore: loadPresetsStore,
        savePresetsStore: savePresetsStore,
        runLayerCheck: runLayerCheck,
        importPsd: hostImportPsd,
        saveReport: hostSaveReport,
        saveJson: hostSaveJson,
        revealInAe: hostRevealInAe,
        scanFiles: hostScanFiles,
        testTemplate: hostTestTemplate,
        exportPreset: hostExportPreset,
        importPreset: hostImportPreset,
        revealProjectItem: hostRevealProjectItem,
        actions: {
            checkUpdates: function () { checkUpdates(false); },
            runUpdate: runUpdate,
            runRollback: runRollback,
            runStableRollback: runStableRollback,
            skipUpdate: function () { patchView({ updBanner: false }); },
            setChannel: setChannel,
            closeNotes: function () { patchView({ notesVisible: false }); },
            openNotesUrl: openNotesUrl
        }
    };

    // Автодокачка ассетов из version.json.assets при старте. Старый клиент скачивает только
    // 6 файлов ядра (включая этот main.js) — после перезагрузки мы сами докачиваем ui-bundle.js
    // по точному SHA коммита ветки, проверяем SHA-256 и только тогда загружаем UI в window.
    function showAssetBoot(message, isError, retryCb) {
        var rootEl = document.getElementById('root');
        if (!rootEl) return;
        rootEl.innerHTML = '';
        var wrap = document.createElement('div');
        wrap.style.cssText = 'padding:20px;font-family:"Segoe UI",sans-serif;color:#eaecef;font-size:12px;line-height:1.5;';
        var title = document.createElement('div');
        title.style.cssText = 'font-weight:600;margin-bottom:8px;color:' + (isError ? '#ff9a9e' : '#b9d5ff') + ';';
        title.textContent = isError ? 'Не удалось загрузить файлы интерфейса' : 'Подготовка панели…';
        var txt = document.createElement('div');
        txt.id = 'assetBootStatus';
        txt.style.cssText = 'color:#b9bec7;white-space:pre-line;margin-bottom:12px;';
        txt.textContent = String(message || '');
        wrap.appendChild(title);
        wrap.appendChild(txt);
        if (retryCb) {
            var btn = document.createElement('button');
            btn.id = 'assetRetryBtn';
            btn.className = 'primary';
            btn.type = 'button';
            btn.textContent = 'Повторить загрузку';
            btn.onclick = function () { retryCb(); };
            wrap.appendChild(btn);
        }
        rootEl.appendChild(wrap);
    }

    function ensureAssetsReady(onReady) {
        var running = false;
        function attempt() {
            if (running) return;
            running = true;
            var ctx, root, localInfo;
            try {
                ctx = getUpdaterContext();
                root = panelRoot(ctx);
                localInfo = readVersionFileSafe(ctx, root);
            } catch (e) {
                running = false;
                onReady(false, 'Не удалось прочитать папку панели: ' + String(e.message || e));
                return;
            }
            var state = localAssetState(ctx, root, localInfo);
            if (state.allOk) { running = false; onReady(true, ''); return; }

            var missingList = state.missing, total = missingList.length;
            var vp = versionParts(localInfo && localInfo.version);
            var branch = (vp && vp.suffix) ? 'beta' : 'main';
            showAssetBoot('Докачиваю недостающие файлы интерфейса (' + total + ' шт.) для версии ' +
                ((localInfo && localInfo.version) || '') + '…', false, null);

            fetchBranchShaOnly(function (shaErr, sha) {
                if (shaErr || !sha) {
                    running = false;
                    onReady(false, 'Не удалось получить коммит ветки ' + branch + ': ' + (shaErr || 'пустой SHA'));
                    return;
                }
                var stage;
                try {
                    stage = ctx.fs.mkdtempSync(ctx.path.join(ctx.os.tmpdir(), 'dupcheck-assets-'));
                } catch (stErr) {
                    running = false;
                    onReady(false, 'Не удалось создать временную папку: ' + String(stErr.message || stErr));
                    return;
                }

                var idx = 0;
                function nextAsset() {
                    if (idx >= missingList.length) {
                        // Все скачаны и проверены по SHA-256 — переносим в папку панели.
                        try {
                            for (var k = 0; k < missingList.length; k++) {
                                var targetRel = missingList[k];
                                var dst = panelPath(ctx, root, targetRel);
                                ensureDir(ctx, ctx.path.dirname(dst));
                                ctx.fs.copyFileSync(panelPath(ctx, stage, targetRel), dst);
                            }
                            removeTree(ctx, stage);
                        } catch (cpErr) {
                            running = false;
                            try { removeTree(ctx, stage); } catch (i1) {}
                            onReady(false, 'Не удалось записать файлы интерфейса в папку панели: ' + String(cpErr.message || cpErr));
                            return;
                        }
                        var after = localAssetState(ctx, root, localInfo);
                        running = false;
                        if (after.allOk) onReady(true, '');
                        else onReady(false, 'Файлы после записи не прошли проверку SHA-256.');
                        return;
                    }
                    var rel = missingList[idx++];
                    var expSha = assetMap(localInfo)[rel];
                    showAssetBoot('Скачиваю ' + rel + ' (' + idx + '/' + total + ') и проверяю контрольную сумму…', false, null);
                    httpGet(UPDATE_RAW_ROOT + '/' + sha + '/' + rel, function (dErr, buf) {
                        if (dErr || !buf) {
                            running = false;
                            try { removeTree(ctx, stage); } catch (i2) {}
                            onReady(false, 'Скачивание ' + rel + ' не удалось: ' + (dErr || 'пустой ответ'));
                            return;
                        }
                        if (!verifySha256(ctx, buf, expSha)) {
                            running = false;
                            try { removeTree(ctx, stage); } catch (i3) {}
                            onReady(false, 'Контрольная сумма SHA-256 файла ' + rel + ' не совпала с version.json. Повторите попытку.');
                            return;
                        }
                        try {
                            var stFile = panelPath(ctx, stage, rel);
                            ensureDir(ctx, ctx.path.dirname(stFile));
                            ctx.fs.writeFileSync(stFile, buf);
                        } catch (wErr) {
                            running = false;
                            try { removeTree(ctx, stage); } catch (i4) {}
                            onReady(false, 'Ошибка записи временного файла ' + rel + ': ' + String(wErr.message || wErr));
                            return;
                        }
                        nextAsset();
                    }, 0, true);
                }
                nextAsset();
            }, branch);
        }
        attempt();
    }

    function mountUiFromVerifiedFile() {
        ensureAssetsReady(function (ok, err) {
            if (!ok) {
                var rootEl = document.getElementById('root');
                if (rootEl) {
                    rootEl.innerHTML = '';
                    var d = document.createElement('div');
                    d.style.cssText = 'padding:20px;font-family:"Segoe UI",sans-serif;color:#eaecef;font-size:12px;line-height:1.5;';
                    var t = document.createElement('div');
                    t.style.cssText = 'font-weight:600;color:#ff9a9e;margin-bottom:8px;';
                    t.textContent = 'Не удалось загрузить файлы интерфейса';
                    var msg = document.createElement('div');
                    msg.id = 'assetBootStatus';
                    msg.style.cssText = 'color:#ffb1b4;white-space:pre-line;margin-bottom:12px;';
                    msg.textContent = String(err || 'неизвестная ошибка');
                    var b = document.createElement('button');
                    b.id = 'assetRetryBtn';
                    b.className = 'primary';
                    b.type = 'button';
                    b.textContent = 'Повторить загрузку';
                    b.onclick = function () { mountUiFromVerifiedFile(); };
                    d.appendChild(t); d.appendChild(msg); d.appendChild(b);
                    rootEl.appendChild(d);
                }
                return;
            }
            try {
                var ctx = getUpdaterContext(), root = panelRoot(ctx);
                var code = ctx.fs.readFileSync(panelPath(ctx, root, 'ui-bundle.js'), 'utf8');
                (0, window.eval)(code);
            } catch (eLoad) {
                // Битый локальный файл или сбой чтения — показываем путь восстановления.
                var rEl = document.getElementById('root');
                if (rEl) rEl.innerHTML = '';
                showAssetBoot('Ошибка запуска файла ui-bundle.js: ' + String(eLoad && eLoad.message || eLoad), true, mountUiFromVerifiedFile);
                return;
            }
            if (window.DUP_UI && typeof window.DUP_UI.mount === 'function') {
                window.DUP_UI.mount(document.getElementById('root'), hostApi);
                bootPanel(0);
            } else {
                showAssetBoot('Файл ui-bundle.js не предоставил интерфейс DUP_UI.', true, mountUiFromVerifiedFile);
            }
        });
    }

    mountUiFromVerifiedFile();
})();
