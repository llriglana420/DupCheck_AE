/* Панель «Проверка имён» v3.2 (CEP) — мост к ExtendScript-движку dupcheck.jsxbin */
(function () {
    var cs = new CSInterface();
    var busy = false;

    var el = function (id) { return document.getElementById(id); };
    var statusEl = el('status'), reportEl = el('report');
    var scopeSel = el('scope'), marksChk = el('marks');
    var rerunBtn = el('rerun'), importBtn = el('import');
    var saveTxtBtn = el('saveTxt'), saveJsonBtn = el('saveJson');

    var SCOPE_RU = { active: 'активная композиция', project: 'весь проект', selected: 'выбранные в Project' };
    var collapsed = {};    // свёрнутые секции/группы: ключ → true
    var lastTree = null;
    var filter = null;     // активный фильтр по типу метки (клик по пилюле сводки)
    var backupAvailable = false;

    // ==================== обновления с GitHub ====================
    var UPDATE_BASE = 'https://raw.githubusercontent.com/llriglana420/DupCheck_AE/main';
    var PANEL_VER = '1.1.1';
    var UPDATE_FILES = ['CSXS/manifest.xml', 'index.html', 'main.js', 'CSInterface.js', 'jsx/dupcheck.jsxbin', 'version.json'];
    var lastCheckAt = 0;
    var updateCheckBusy = false;
    var pendingUpdate = null;

    function setStatus(text, cls) {
        statusEl.className = cls || '';
        statusEl.textContent = text;
    }

    function setBusy(b) {
        busy = b;
        rerunBtn.disabled = b;
        importBtn.disabled = b;
        saveTxtBtn.disabled = b;
        saveJsonBtn.disabled = b;
        el('checkUpdBtn').disabled = b;
        el('updBtn').disabled = b;
        el('updSkip').disabled = b;
        el('rollbackBtn').disabled = b || !backupAvailable;
    }

    function esc(s) {
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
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

    // ==================== дерево отчёта ====================

    // действие по типу метки — короткий глагол вместо названия цвета
    var ACT = {
        red: 'Удалить', purple: 'Переименовать', yellow: 'Проверить',
        orange: 'Проверить', cyan: 'Сверить', ok: 'Оставить',
        renamed: 'Готово', err: 'Ошибка'
    };
    // пояснение под заголовком каждой секции
    var SEC_SUB = {
        compMarks: 'имя композиции совпадает с именем слоя или другой композиции',
        sets: 'слои с одним именем — красные опасно, правьте PSD',
        dirty: 'пробелы по краям и другие дефекты имён',
        cross: 'одно имя в разных композициях — чаще всего это норма, просто проверьте глазами',
        restore: 'метки сняты, прежние цвета возвращены'
    };

    // SVG-иконки типов слоёв (как в таймлайне AE)
    function icon(kind, color) {
        switch (kind) {
            case 'comp':
                return '<svg class="licon k-yellow" viewBox="0 0 16 16"><path d="M1.5 4.5 h4 l1.5 2 h7.5 v6.5 h-13 z" fill="currentColor"/></svg>';
            case 'precomp':
                return '<svg class="licon k-yellow" viewBox="0 0 16 16"><rect x="3.5" y="1.5" width="11" height="8" fill="none" stroke="currentColor"/><rect x="1.5" y="5.5" width="11" height="8" fill="#1b1b1b" stroke="currentColor"/></svg>';
            case 'text':
                return '<svg class="licon" viewBox="0 0 16 16"><rect x="1.5" y="1.5" width="13" height="13" fill="none" stroke="currentColor"/><text x="8" y="12" text-anchor="middle" font-size="10" font-weight="bold" fill="currentColor" font-family="Arial">T</text></svg>';
            case 'solid':
                return '<svg class="licon" viewBox="0 0 16 16"><rect x="1.5" y="1.5" width="13" height="13"' +
                    (color ? ' style="fill:' + color + ';stroke:none"' : ' fill="none" stroke="currentColor"') + '/></svg>';
            case 'footage': {
                var holes = '';
                for (var i = 0; i < 3; i++) {
                    holes += '<rect x="2.6" y="' + (3 + i * 3.6) + '" width="1.6" height="1.6" fill="currentColor"/>' +
                             '<rect x="11.8" y="' + (3 + i * 3.6) + '" width="1.6" height="1.6" fill="currentColor"/>';
                }
                return '<svg class="licon" viewBox="0 0 16 16"><rect x="1.5" y="1.5" width="13" height="13" fill="none" stroke="currentColor"/>' + holes + '</svg>';
            }
            case 'null':
                return '<svg class="licon" viewBox="0 0 16 16"><rect x="2.5" y="2.5" width="11" height="11" fill="none" stroke="currentColor" stroke-dasharray="2.4 1.8"/></svg>';
            case 'adjust':
                return '<svg class="licon" viewBox="0 0 16 16"><rect x="1.5" y="1.5" width="13" height="13" fill="none" stroke="currentColor"/><rect x="1.5" y="1.5" width="6.5" height="13" fill="currentColor"/></svg>';
            case 'shape': {
                var pts = [];
                for (var a = 0; a < 10; a++) {
                    var rad = (a % 2 === 0) ? 6.8 : 3.0;
                    var ang = -Math.PI / 2 + a * Math.PI / 5;
                    pts.push((8 + rad * Math.cos(ang)).toFixed(1) + ',' + (8 + rad * Math.sin(ang)).toFixed(1));
                }
                return '<svg class="licon" viewBox="0 0 16 16"><polygon points="' + pts.join(' ') + '" fill="none" stroke="currentColor"/></svg>';
            }
            case 'camera':
                return '<svg class="licon" viewBox="0 0 16 16"><rect x="1.5" y="4.5" width="9" height="7" fill="none" stroke="currentColor"/><path d="M10.5 7 L14.5 4.8 V11.2 L10.5 9 Z" fill="none" stroke="currentColor"/></svg>';
            case 'light':
                return '<svg class="licon" viewBox="0 0 16 16"><circle cx="8" cy="8" r="3" fill="none" stroke="currentColor"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2" stroke="currentColor"/></svg>';
            default:
                return '<svg class="licon" viewBox="0 0 16 16"><rect x="2.5" y="2.5" width="11" height="11" fill="none" stroke="currentColor"/></svg>';
        }
    }

    function tRow(r, hideComp) {
        var cls = r.cls || '';
        if (filter && cls !== filter) return '';   // фильтр пилюли сводки
        var chip = '<span class="chip ' + (cls || 'empty') + '"></span>';
        var act = '<span class="act a-' + (cls || 'none') + '">' + (ACT[cls] || '') + '</span>';
        var ic = r.isComp ? icon('comp') : icon(r.kind, r.color);
        var main, where = '';
        if (r.isComp) {
            main = '<span class="nm comp">' + esc(r.name) + '</span><span class="badge">композиция</span>';
        } else {
            main = '<span class="nm">' + esc(r.name) + '</span>' + (r.precomp ? '<span class="badge">прекомп</span>' : '');
            if (!hideComp) {
                where = '<span class="where"><span class="cname" data-r="' + r.ref + '" title="Открыть композицию">' +
                        esc(r.comp) + '</span> /</span>';
            }
        }
        var note = r.note ? '<span class="note">' + esc(r.note) + '</span>' : '';
        var dr = (r.ref != null) ? ' data-r="' + r.ref + '"' : '';
        return '<div class="trow ' + cls + '"' + dr + '>' + chip + act + ic + where + main + note + '</div>';
    }

    function tGrp(sid, gi, g) {
        var key = 'g:' + sid + ':' + gi;
        var isC = !!collapsed[key];
        var hideComp = (sid === 'sets'); // композиция уже указана в шапке группы
        var rows = '', vis = 0;
        for (var j = 0; j < g.rows.length; j++) {
            var rw = tRow(g.rows[j], hideComp);
            if (rw) { rows += rw; vis++; }
        }
        if (filter && !vis) return ''; // в группе нет строк выбранной категории
        // подсвеченное кликабельное имя композиции в шапке группы
        var subHtml = '';
        if (sid === 'sets' && g.compRef != null && g.comp) {
            subHtml = '<span class="gsub">×' + vis + ' · в композиции </span>' +
                '<span class="cname" data-cr="' + g.compRef + '" title="Открыть композицию">' + esc(g.comp) + '</span>';
        } else if (g.sub) {
            subHtml = '<span class="gsub">' + esc(g.sub) + '</span>';
        }
        var titleHtml = '<span>' + esc(g.title) + '</span>';
        if (sid === 'compMarks' && g.compRef != null) {
            titleHtml = '<span class="cname" data-cr="' + g.compRef + '" title="Открыть композицию">' + esc(g.title) + '</span>';
        }
        var head = g.title
            ? '<div class="tgrp-h" data-k="' + key + '"><span class="chev">' + (isC ? '&#9656;' : '&#9662;') + '</span>' +
              titleHtml + subHtml + '</div>'
            : '';
        return '<div>' + head + '<div' + (isC ? ' style="display:none"' : '') + '>' + rows + '</div></div>';
    }

    function tSec(sec) {
        var key = 's:' + sec.id;
        var isC = !!collapsed[key];
        var cnt = 0, body = '';
        for (var i = 0; i < sec.groups.length; i++) {
            var gb = tGrp(sec.id, i, sec.groups[i]);
            if (!gb) continue;
            body += gb;
            for (var j = 0; j < sec.groups[i].rows.length; j++) {
                if (!filter || sec.groups[i].rows[j].cls === filter) cnt++;
            }
        }
        if (filter && !cnt) return ''; // в секции нет строк выбранной категории
        return '<div class="tsec"><div class="tsec-h" data-k="' + key + '">' +
            '<div class="tsec-t"><span class="chev">' + (isC ? '&#9656;' : '&#9662;') + '</span>' + esc(sec.title) +
            '<span class="cnt">' + cnt + '</span></div>' +
            (SEC_SUB[sec.id] ? '<div class="tsec-s">' + SEC_SUB[sec.id] + '</div>' : '') +
            '</div><div' + (isC ? ' style="display:none"' : '') + '>' + body + '</div></div>';
    }

    // сводка: пилюли по типам меток вместо длинного предложения
    function tStats(t) {
        var labels = {
            red: 'дубли', purple: 'плохие имена', yellow: 'проверить',
            orange: 'одинаковые имена', cyan: 'в разных композициях',
            renamed: 'переименовано', err: 'ошибки', ok: 'оставлено'
        };
        var order = ['red', 'purple', 'yellow', 'orange', 'cyan', 'renamed', 'err', 'ok'];
        var counts = {};
        var secs = t.sections || [];
        for (var i = 0; i < secs.length; i++) {
            var gs = secs[i].groups || [];
            for (var j = 0; j < gs.length; j++) {
                var rs = gs[j].rows || [];
                for (var k = 0; k < rs.length; k++) {
                    var c = rs[k].cls || 'none';
                    counts[c] = (counts[c] || 0) + 1;
                }
            }
        }
        var html = '';
        for (var m = 0; m < order.length; m++) {
            var oc = order[m];
            if (counts[oc]) html += '<span class="stat' + (filter === oc ? ' on' : '') +
                '" data-f="' + oc + '" title="Показать только эту категорию"><i class="s-' + oc + '"></i>' +
                labels[oc] + ': ' + counts[oc] + '</span>';
        }
        if (filter != null) html += '<span class="stat reset" data-f="" title="Снять фильтр">&#10005; всё</span>';
        return html ? '<div class="tstats">' + html + '</div>' : '';
    }

    function renderTree(t) {
        lastTree = t;
        var meta = [t.countLine, t.modeLine].filter(Boolean).join(' · ');
        if (t.sections && t.sections.length && !('s:cross' in collapsed)) {
            collapsed['s:cross'] = true; // шумная секция — свёрнута по умолчанию
        }
        var html = '<div class="tsum">' + tStats(t) +
            (meta ? '<div class="meta">' + esc(meta) + '</div>' : '') + '</div>';
        if (!t.sections || !t.sections.length) {
            html += '<div class="tempty">&#10004; Проблем не найдено — все имена уникальны и чистые.</div>';
        } else {
            var any = false;
            for (var i = 0; i < t.sections.length; i++) {
                var sb = tSec(t.sections[i]);
                if (sb) { html += sb; any = true; }
            }
            if (!any) html += '<div class="tempty">В этой категории ничего нет — снимите фильтр (× всё).</div>';
        }
        return html;
    }

    // клики по отчёту: пилюли фильтруют, шапки сворачивают, строки прыгают в AE
    reportEl.addEventListener('click', function (ev) {
        var h = ev.target;
        while (h && h !== reportEl && !(h.dataset && (h.dataset.k != null || h.dataset.f != null || h.dataset.r != null || h.dataset.cr != null))) h = h.parentNode;
        if (!h || h === reportEl) return;
        if (h.dataset.f != null) {
            var f = h.dataset.f;
            filter = (f && filter !== f) ? f : null;  // повторный клик / «× всё» сбрасывают
            if (filter === 'cyan') delete collapsed['s:cross']; // фильтр раскрывает шумную секцию
            if (lastTree) reportEl.innerHTML = renderTree(lastTree);
            return;
        }
        if (h.dataset.k) {
            collapsed[h.dataset.k] = !collapsed[h.dataset.k];
            if (lastTree) reportEl.innerHTML = renderTree(lastTree);
            return;
        }
        if (h.dataset.cr != null) { revealInAe(h.dataset.cr); return; }
        if (h.dataset.r != null) revealInAe(h.dataset.r);
    });

    // клик по строке → в AE: открыть композицию, выделить слой
    function revealInAe(ref) {
        callXS('DUP_reveal', [ref], function (r) {
            if (r.ok) setStatus('В AE открыто: ' + (r.name || ''));
            else setStatus(r.error || 'Не удалось перейти в AE.', 'err');
        });
    }

    // ---------- запасной плоский вариант, если движок старый (без tree) ----------
    var KW = {
        'красный': 'red', 'жёлтый': 'yellow', 'фиолетовый': 'purple',
        'оранжевый': 'orange', 'бирюзовый': 'cyan', 'голубой': 'cyan', 'оставлен': 'ok'
    };
    function renderLine(line) {
        if (!line.trim()) return '&nbsp;';
        var lead = line.match(/^\s*/)[0];
        var t = line.slice(lead.length);
        if (!/^«/.test(t) && /:$/.test(t)) return '<span class="f-sec">' + esc(line) + '</span>';
        if (/^«/.test(t)) return '<span class="f-grp">' + esc(line) + '</span>';
        var m = t.match(/^([^\s]+)/);
        if (m && KW[m[1]]) {
            var rest = esc(t.slice(m[1].length))
                .replace(/(\[(?:прекомп|композиция)\])/g, '<span class="f-tag2">$1</span>')
                .replace(/(\([^()]*\))\s*$/, '<span class="f-cmt">$1</span>');
            return esc(lead) + '<span class="f-' + KW[m[1]] + '"><b>' + m[1] + '</b>' + rest + '</span>';
        }
        return esc(line);
    }
    function renderFlat(text) {
        lastTree = null;
        return String(text).split(/\r?\n/).map(renderLine).join('\n');
    }

    // ==================== логика ====================

    function refresh() {
        if (busy) return;
        setBusy(true);
        var scope = scopeSel.value;
        var marks = marksChk.checked;
        setStatus('Проверка: ' + SCOPE_RU[scope] + (marks ? '' : ' (без меток)') + '…', 'busy');
        callXS('DUP_check', [scope, marks], function (r) {
            setBusy(false);
            if (r.ok) {
                reportEl.innerHTML = r.tree ? renderTree(r.tree) : renderFlat(r.report || '(пусто)');
                var c = r.counts || {};
                var parts = [];
                if (c.comps != null) parts.push('композиций: ' + c.comps);
                if (c.layers != null) parts.push('слоёв: ' + c.layers);
                if (c.problems != null) parts.push('проблем: ' + c.problems);
                setStatus('Режим: ' + SCOPE_RU[r.scope] + ' — ' + parts.join(' · '), '');
            } else if (r.empty) {
                reportEl.innerHTML = '';
                setStatus('Режим: ' + SCOPE_RU[r.scope] + ' — нет данных. ' + (r.hint || ''), 'err');
            } else {
                reportEl.innerHTML = '';
                setStatus('Ошибка при проверке: ' + (r.error || 'неизвестно'), 'err');
            }
        });
    }

    // ==================== обновления с GitHub ====================
    // raw.githubusercontent.com отдаёт JSXBIN как ASCII-текст, поэтому бинарный
    // движок не портится при передаче через responseText и ExtendScript.
    function httpGet(url, cb) {
        var x, finished = false;
        function done(err, text) {
            if (finished) return;
            finished = true;
            cb(err, text || '');
        }
        try {
            x = new window.XMLHttpRequest();
            x.open('GET', url + (url.indexOf('?') === -1 ? '?' : '&') + '_=' + Date.now(), true);
            x.timeout = 30000;
            x.onreadystatechange = function () {
                if (x.readyState === 4) done(x.status === 200 ? null : ('HTTP ' + x.status), x.responseText);
            };
            x.onerror = function () { done('сетевая ошибка', ''); };
            x.ontimeout = function () { done('превышено время ожидания', ''); };
            x.onabort = function () { done('запрос отменён', ''); };
            try { x.setRequestHeader('Cache-Control', 'no-cache'); } catch (ignore) {}
            x.send();
        } catch (e) { done(String(e), ''); }
    }

    function verToNum(v) {
        var p = String(v || '0').split('.'), n = 0, i;
        for (i = 0; i < 4; i++) n = n * 1000 + (parseInt(p[i], 10) || 0);
        return n;
    }

    function parseUpdateInfo(txt) {
        var info;
        try { info = JSON.parse(txt); }
        catch (e) { throw new Error('version.json не является корректным JSON.'); }
        if (!info || !/^\d+(?:\.\d+){1,3}$/.test(String(info.version || ''))) {
            throw new Error('В version.json указана некорректная версия.');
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
        return info;
    }

    function syncBackupButton() {
        callXS('DUP_backupExists', [], function (b) {
            backupAvailable = !!(b.ok && b.exists);
            el('rollbackBtn').disabled = busy || !backupAvailable;
        });
    }

    function showUpdate(info) {
        pendingUpdate = info;
        el('updVer').textContent = info.version;
        el('updBanner').style.display = '';
    }

    // silent=true — фоновая проверка без смены статуса при ошибке.
    function checkUpdates(silent) {
        if (!UPDATE_BASE || updateCheckBusy || busy) return;
        updateCheckBusy = true;
        if (!silent) {
            setBusy(true);
            setStatus('Проверяю обновления…', 'busy');
        }
        function finish() {
            updateCheckBusy = false;
            if (!silent) setBusy(false);
        }
        httpGet(UPDATE_BASE + '/version.json', function (err, txt) {
            if (err) {
                finish();
                if (!silent) setStatus('Проверка обновлений не удалась: ' + err, 'err');
                return;
            }
            var info;
            try { info = parseUpdateInfo(txt); }
            catch (e) {
                finish();
                if (!silent) setStatus('Проверка обновлений не удалась: ' + e.message, 'err');
                return;
            }
            if (verToNum(info.version) > verToNum(PANEL_VER)) {
                showUpdate(info);
                if (!silent) setStatus('Доступна новая версия ' + info.version + ' (у вас ' + PANEL_VER + ').');
            } else {
                pendingUpdate = null;
                el('updBanner').style.display = 'none';
                if (!silent) setStatus('У вас актуальная версия ' + PANEL_VER + '.');
            }
            finish();
        });
    }

    // Сначала скачиваем и проверяем все файлы. Только затем ExtendScript
    // делает бэкап и устанавливает пакет с автоматическим откатом при сбое.
    function runUpdate() {
        if (busy) return;
        setBusy(true);
        setStatus('Проверяю пакет обновления…', 'busy');
        httpGet(UPDATE_BASE + '/version.json', function (err, txt) {
            if (err) {
                setBusy(false);
                setStatus('Не удалось получить version.json: ' + err, 'err');
                return;
            }
            var info;
            try { info = parseUpdateInfo(txt); }
            catch (e) {
                setBusy(false);
                setStatus('Обновление отменено: ' + e.message, 'err');
                return;
            }
            if (verToNum(info.version) <= verToNum(PANEL_VER)) {
                pendingUpdate = null;
                el('updBanner').style.display = 'none';
                setBusy(false);
                setStatus('Уже установлена актуальная версия ' + PANEL_VER + '.');
                return;
            }

            var idx = 0;
            function abortUpdate(message) {
                callXS('DUP_discardStaged', [], function () {
                    syncBackupButton();
                    setBusy(false);
                    setStatus(message, 'err');
                });
            }
            function next() {
                if (idx >= UPDATE_FILES.length) {
                    setStatus('Файлы скачаны. Создаю бэкап и устанавливаю обновление…', 'busy');
                    callXS('DUP_installStaged', [], function (r) {
                        if (!r.ok) {
                            var msg = 'Обновление не установлено: ' + (r.error || 'неизвестная ошибка');
                            if (r.rolledBack) msg += '. Прежняя версия восстановлена.';
                            if (r.rollbackErrors && r.rollbackErrors.length) {
                                msg += '. Ошибки восстановления: ' + r.rollbackErrors.join(', ');
                            }
                            abortUpdate(msg);
                            return;
                        }
                        callXS('DUP_clearCache', [], function () {
                            PANEL_VER = info.version;
                            backupAvailable = true;
                            pendingUpdate = null;
                            el('ver').textContent = 'v' + PANEL_VER;
                            el('updBanner').style.display = 'none';
                            setBusy(false);
                            setStatus('Обновлено до ' + PANEL_VER + '. Полностью перезапустите After Effects.');
                        });
                    });
                    return;
                }
                var rel = UPDATE_FILES[idx++];
                setStatus('Скачиваю ' + rel + ' (' + idx + '/' + UPDATE_FILES.length + ')…', 'busy');
                httpGet(UPDATE_BASE + '/' + rel, function (downloadError, body) {
                    if (downloadError) {
                        abortUpdate('Не удалось скачать ' + rel + ': ' + downloadError + '. Текущая версия не изменена.');
                        return;
                    }
                    if (rel === 'jsx/dupcheck.jsxbin' && body.indexOf('@JSXBIN@ES@') !== 0) {
                        abortUpdate('Файл движка JSXBIN повреждён. Текущая версия не изменена.');
                        return;
                    }
                    if (rel === 'version.json') {
                        try {
                            if (parseUpdateInfo(body).version !== info.version) throw new Error('версия изменилась во время загрузки');
                        } catch (e) {
                            abortUpdate('Пакет обновления несогласован: ' + e.message);
                            return;
                        }
                    }
                    callXS('DUP_stageFile', [rel, body], function (w) {
                        if (!w.ok) {
                            abortUpdate('Не удалось подготовить ' + rel + ': ' + (w.error || '') + '. Текущая версия не изменена.');
                            return;
                        }
                        next();
                    });
                });
            }
            next();
        });
    }

    function runRollback() {
        if (busy) return;
        setBusy(true);
        setStatus('Откатываю к предыдущей версии…', 'busy');
        callXS('DUP_rollback', [], function (r) {
            setBusy(false);
            if (r.ok) {
                pendingUpdate = null;
                el('updBanner').style.display = 'none';
                setStatus('Откат выполнен (' + (r.restored || []).length + ' файлов). Полностью перезапустите After Effects.');
            } else {
                setStatus('Откат не удался: ' + (r.error || ''), 'err');
            }
        });
    }

    el('checkUpdBtn').addEventListener('click', function () { checkUpdates(false); });
    el('updBtn').addEventListener('click', runUpdate);
    el('updSkip').addEventListener('click', function () { el('updBanner').style.display = 'none'; });
    el('rollbackBtn').addEventListener('click', runRollback);

    rerunBtn.addEventListener('click', refresh);
    scopeSel.addEventListener('change', refresh);
    marksChk.addEventListener('change', refresh);

    importBtn.addEventListener('click', function () {
        if (busy) return;
        setBusy(true);
        setStatus('Выберите папку в диалоге AE…', 'busy');
        callXS('DUP_importPsd', [], function (r) {
            setBusy(false);
            if (r.cancelled) { setStatus('Отменено.'); return; }
            if (r.imported) {
                var msg = 'Импортировано PSD: ' + r.imported.length + ' из ' + r.total +
                    ' — ' + r.folder;
                if (r.failed && r.failed.length) {
                    msg += '\nОшибки (' + r.failed.length + '):\n' + r.failed.join('\n');
                    setStatus(msg, 'err');
                } else {
                    setStatus(msg);
                }
                refresh();
            } else {
                setStatus('Ошибка импорта: ' + (r.error || 'неизвестно'), 'err');
            }
        });
    });

    saveTxtBtn.addEventListener('click', function () {
        if (busy) return;
        setBusy(true);
        callXS('DUP_saveReport', [], function (r) {
            setBusy(false);
            setStatus(r.ok ? 'Отчёт сохранён.' : ('Не сохранено: ' + (r.error || '')), r.ok ? '' : 'err');
        });
    });

    saveJsonBtn.addEventListener('click', function () {
        if (busy) return;
        setBusy(true);
        callXS('DUP_saveJson', [], function (r) {
            setBusy(false);
            setStatus(r.ok ? 'JSON сохранён.' : ('Не сохранено: ' + (r.error || '')), r.ok ? '' : 'err');
        });
    });

    // Старт: версия, резервная копия и первая проверка обновлений.
    callXS('DUP_info', [], function (r) {
        if (r.ok) {
            if (/^\d+(?:\.\d+){1,3}$/.test(String(r.version || ''))) PANEL_VER = String(r.version);
            el('ver').textContent = 'v' + PANEL_VER;
            el('ae').textContent = '[AE ' + r.ae + ']';
        }
        if (UPDATE_BASE) {
            lastCheckAt = Date.now();
            checkUpdates(true);
        }
        syncBackupButton();
        refresh();
    });
    // окно панели получает фокус при переключении на неё в AE
    window.addEventListener('focus', function () {
        if (!UPDATE_BASE) return;
        if (Date.now() - lastCheckAt < 30 * 60 * 1000) return; // не чаще раза в 30 минут
        lastCheckAt = Date.now();
        checkUpdates(true);
    });
})();
