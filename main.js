/* Панель «Проверка имён» v3.3 (CEP) — мост к ExtendScript-движку dupcheck.jsxbin */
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
    var UPDATE_RAW_ROOT = 'https://raw.githubusercontent.com/llriglana420/DupCheck_AE';
    var UPDATE_API_BASE = 'https://api.github.com/repos/llriglana420/DupCheck_AE';
    var PANEL_VER = '1.3.4b';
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
        el('stableRollbackBtn').disabled = b;
        el('fileScan').disabled = b;
        el('presetApply').disabled = b;
        el('presetSave').disabled = b;
        el('presetNew').disabled = b;
        el('presetExport').disabled = b;
        el('presetImport').disabled = b;
        el('presetSelect').disabled = b;
        el('templateTestBtn').disabled = b;
        el('updateChannel').disabled = b;
        el('tabLayersBtn').disabled = b;
        el('tabFilesBtn').disabled = b;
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
        red: 'Дубль', purple: 'Плохое имя', yellow: 'Проверить',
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

    // ==================== вкладка «Файлы» ====================
    var fileData = null;
    var filesLoaded = false;
    var PRESETS_KEY = 'dupcheck.namingPresets.v1';
    var ACTIVE_PRESET_KEY = 'dupcheck.activeNamingPreset';
    var namingPresets = [];
    var activePresetId = 'default';
    var presetPanelOpen = true;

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

    function findPresetById(id) {
        for (var i = 0; i < namingPresets.length; i++) {
            if (namingPresets[i].id === id) return namingPresets[i];
        }
        return null;
    }

    function saveNamingPresets() {
        storeSet(PRESETS_KEY, JSON.stringify(namingPresets));
        storeSet(ACTIVE_PRESET_KEY, activePresetId);
    }

    function loadNamingPresets() {
        var list = null;
        try { list = JSON.parse(storeGet(PRESETS_KEY) || 'null'); } catch (e) { list = null; }
        namingPresets = [];
        if (list && list.length) {
            for (var i = 0; i < list.length; i++) {
                var p = normalizeUiPreset(list[i]);
                if (!findPresetById(p.id)) namingPresets.push(p);
            }
        }
        if (!namingPresets.length) namingPresets.push(defaultUiPreset());
        activePresetId = storeGet(ACTIVE_PRESET_KEY) || namingPresets[0].id;
        if (!findPresetById(activePresetId)) activePresetId = namingPresets[0].id;
    }

    function writePresetForm(p) {
        p = normalizeUiPreset(p);
        el('presetName').value = p.name;
        el('tplPrefix').value = p.prefix;
        el('tplSeparator').value = p.separator;
        el('tplUseType').checked = p.useType;
        el('tplTypeText').value = p.typeText;
        el('tplIncludeVersion').checked = p.includeVersion;
        el('tplVersionDigits').value = String(p.versionDigits);
        el('tplCaseMode').value = p.caseMode;
        el('tplPattern').value = p.pattern;
        for (var i = 0; i < RULE_DEFS.length; i++) {
            var rk = RULE_DEFS[i].key;
            el('ruleToggle_' + rk).checked = !!p.rules[rk];
            el('ruleLevel_' + rk).value = p.levels[rk] || 'warning';
        }
    }

    function readRulesFromForm(p) {
        for (var i = 0; i < RULE_DEFS.length; i++) {
            var rk = RULE_DEFS[i].key;
            p.rules[rk] = !!el('ruleToggle_' + rk).checked;
            p.levels[rk] = el('ruleLevel_' + rk).value === 'error' ? 'error' : 'warning';
        }
        return p;
    }

    function currentFormPreset() {
        var p = normalizeUiPreset({
            id: activePresetId,
            name: String(el('presetName').value || '').replace(/^\s+|\s+$/g, '') || 'Без имени',
            prefix: el('tplPrefix').value,
            separator: el('tplSeparator').value,
            useType: el('tplUseType').checked,
            typeText: el('tplTypeText').value,
            includeVersion: el('tplIncludeVersion').checked,
            versionDigits: parseInt(el('tplVersionDigits').value, 10),
            caseMode: el('tplCaseMode').value,
            pattern: el('tplPattern').value
        });
        return readRulesFromForm(p);
    }

    function fillPresetSelect() {
        var sel = el('presetSelect'), html = '';
        for (var i = 0; i < namingPresets.length; i++) {
            html += '<option value="' + esc(namingPresets[i].id) + '">' + esc(namingPresets[i].name) + '</option>';
        }
        sel.innerHTML = html;
        sel.value = activePresetId;
    }

    function setFileStatus(text, isError) {
        el('fileStatus').textContent = text;
        el('fileStatus').className = isError ? 'err' : '';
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

    function renderFiles() {
        var report = el('fileReport');
        if (!fileData) { report.innerHTML = ''; return; }
        var filterValue = el('fileFilter').value || 'issues';
        var query = String(el('fileSearch').value || '').toLowerCase().replace(/^\s+|\s+$/g, '');
        var html = '', shown = 0, items = fileData.items || [];

        for (var i = 0; i < items.length; i++) {
            var it = items[i];
            if (!fileMatchesFilter(it, filterValue, query)) continue;
            shown++;
            var typeLabel = it.type === 'comp' ? 'Композиция' : 'Источник';
            var useText = it.type === 'comp'
                ? ('использований: ' + (it.uses || 0))
                : ('слоёв: ' + (it.uses || 0) + ' · композиций: ' + (it.usedIn || 0));
            html += '<div class="fitem"><div class="fitemTop">' +
                '<span class="ftype">' + typeLabel + '</span>' +
                '<span class="fname">' + esc(it.name) + '</span>' +
                '<span class="fcount">' + useText + '</span>' +
                '<button data-file-ref="' + it.ref + '" title="Выделить этот объект в Project">В Project</button></div>';

            if (it.fileName) {
                html += '<div class="fsub">Файл: <b>' + esc(it.fileName) + '</b>' +
                    (it.filePath ? ' · ' + esc(it.filePath) : '') + '</div>';
            }
            if (it.suggested) {
                html += '<div class="fsub">Предлагаемое имя: <b style="color:#8fd6a5">' + esc(it.suggested) + '</b> <span class="filesMeta">(предпросмотр, без переименования)</span></div>';
            }
            if (it.folder) html += '<div class="fsub">Папка в Project: ' + esc(it.folder) + '</div>';
            if (it.layerNames && it.layerNames.length) {
                var layersText = it.layerNames.join(', ') +
                    (it.layerNamesMore ? ' (ещё ' + it.layerNamesMore + ')' : '');
                html += '<div class="fsub">Имена на слоях: ' + esc(layersText) + '</div>';
            }
            for (var j = 0; j < it.issues.length; j++) {
                var issue = it.issues[j];
                var lvl = issue.level === 'error' ? 'error' : 'warning';
                html += '<div class="fissue ' + (issue.cls === 'red' || lvl === 'error' ? 'red' : '') + '">• ' +
                    '<span class="lvlTag ' + lvl + '">' + (lvl === 'error' ? 'Ошибка' : 'Внимание') + '</span>' +
                    esc(issue.text) + '</div>';
            }
            html += '</div>';
        }

        if (!shown) {
            var message = (filterValue === 'issues' || filterValue === 'errors') && !(fileData.items || []).length
                ? 'В Project пока нет источников с файлами или композиций.'
                : (filterValue === 'issues' ? 'Замечаний нет — показаны будут только объекты с проблемами. Можно выбрать «Все объекты».' :
                  (filterValue === 'errors' ? 'Объектов с уровнем «Ошибка» нет.' : 'По текущему фильтру объектов нет.'));
            html = '<div class="fempty">' + esc(message) + '</div>';
        }
        report.innerHTML = html;
        var c = fileData.counts || {};
        setFileStatus('Пресет: ' + (fileData.presetName || '—') + ' · объектов: ' + (c.items || 0) +
            ' · с замечаниями: ' + (c.flagged || 0) + ' · с ошибками: ' + (c.errorItems || 0) +
            ' · источников: ' + (c.sources || 0) + ' · композиций: ' + (c.comps || 0) + ' · показано: ' + shown + '. Имена не изменялись.', false);
    }

    function scanFiles() {
        if (busy) return;
        var preset = currentFormPreset();
        setBusy(true);
        setFileStatus('Проверяю имена по пресету «' + preset.name + '»…', false);
        callXS('DUP_scanFiles', [JSON.stringify(preset)], function (r) {
            setBusy(false);
            if (!r || !r.ok) {
                setFileStatus('Не удалось проверить файлы: ' + ((r && r.error) || 'нет ответа движка'), true);
                return;
            }
            fileData = r;
            filesLoaded = true;
            renderFiles();
        });
    }

    function safePresetFileName(name) {
        return String(name || 'preset').replace(/[<>:"\/\\|?*]+/g, '_').replace(/^\s+|\s+$/g, '') || 'preset';
    }

    loadNamingPresets();
    fillPresetSelect();
    writePresetForm(findPresetById(activePresetId));
    el('presetPanel').style.display = presetPanelOpen ? 'block' : 'none';
    el('presetToggle').textContent = (presetPanelOpen ? '▾' : '▸') + ' Шаблон и пресеты';

    function showPanelTab(name) {
        var isLayers = name === 'layers';
        el('layersView').style.display = isLayers ? 'flex' : 'none';
        el('filesView').style.display = isLayers ? 'none' : 'flex';
        el('tabLayersBtn').className = isLayers ? 'tabBtn active' : 'tabBtn';
        el('tabFilesBtn').className = isLayers ? 'tabBtn' : 'tabBtn active';
        if (!isLayers && !filesLoaded) scanFiles();
    }

    el('tabLayersBtn').addEventListener('click', function () { showPanelTab('layers'); });
    el('tabFilesBtn').addEventListener('click', function () { showPanelTab('files'); });
    el('fileScan').addEventListener('click', scanFiles);
    el('fileFilter').addEventListener('change', renderFiles);
    el('fileSearch').addEventListener('input', renderFiles);
    el('fileReport').addEventListener('click', function (ev) {
        var target = ev.target;
        while (target && target !== el('fileReport') && !(target.dataset && target.dataset.fileRef != null)) target = target.parentNode;
        if (!target || target === el('fileReport')) return;
        callXS('DUP_revealProjectItem', [Number(target.dataset.fileRef)], function (r) {
            if (r && r.ok) setFileStatus('Выделено в Project: ' + r.name, false);
            else setFileStatus('Не удалось перейти: ' + ((r && r.error) || 'объект недоступен'), true);
        });
    });

    el('presetToggle').addEventListener('click', function () {
        presetPanelOpen = !presetPanelOpen;
        el('presetPanel').style.display = presetPanelOpen ? 'block' : 'none';
        el('presetToggle').textContent = (presetPanelOpen ? '▾' : '▸') + ' Шаблон и пресеты';
    });

    el('presetSelect').addEventListener('change', function () {
        activePresetId = el('presetSelect').value;
        var p = findPresetById(activePresetId);
        if (p) {
            saveNamingPresets();
            writePresetForm(p);
            scanFiles();
        }
    });

    el('presetSave').addEventListener('click', function () {
        var p = currentFormPreset(), replaced = false;
        for (var i = 0; i < namingPresets.length; i++) {
            if (namingPresets[i].id === p.id) { namingPresets[i] = p; replaced = true; break; }
        }
        if (!replaced) namingPresets.push(p);
        saveNamingPresets();
        fillPresetSelect();
        setFileStatus('Пресет «' + p.name + '» сохранён. Нажмите «Применить и проверить», чтобы обновить отчёт.', false);
    });

    el('presetNew').addEventListener('click', function () {
        var p = currentFormPreset();
        p.id = 'p' + new Date().getTime();
        p.name = 'Новый пресет ' + (namingPresets.length + 1);
        namingPresets.push(p);
        activePresetId = p.id;
        saveNamingPresets();
        fillPresetSelect();
        writePresetForm(p);
        setFileStatus('Создан пресет «' + p.name + '». Настройте поля и нажмите «Сохранить».', false);
    });

    el('presetApply').addEventListener('click', scanFiles);

    el('presetExport').addEventListener('click', function () {
        if (busy) return;
        var p = currentFormPreset();
        setBusy(true);
        callXS('DUP_savePresetText', [safePresetFileName(p.name) + '.json', JSON.stringify(p, null, 2)], function (r) {
            setBusy(false);
            if (!r || !r.ok) {
                if (!r || !r.cancelled) setFileStatus('Экспорт не выполнен: ' + ((r && r.error) || 'ошибка сохранения'), true);
                return;
            }
            setFileStatus('Пресет экспортирован: ' + r.path, false);
        });
    });

    el('presetImport').addEventListener('click', function () {
        if (busy) return;
        setBusy(true);
        callXS('DUP_openPresetText', [], function (r) {
            setBusy(false);
            if (!r || !r.ok) {
                if (!r || !r.cancelled) setFileStatus('Импорт не выполнен: ' + ((r && r.error) || 'ошибка чтения'), true);
                return;
            }
            var parsed = null;
            try { parsed = JSON.parse(r.content); } catch (e) { parsed = null; }
            if (!parsed || typeof parsed !== 'object') {
                setFileStatus('Файл не похож на пресет: некорректный JSON.', true);
                return;
            }
            var p = normalizeUiPreset(parsed);
            p.id = 'p' + new Date().getTime();
            namingPresets.push(p);
            activePresetId = p.id;
            saveNamingPresets();
            fillPresetSelect();
            writePresetForm(p);
            scanFiles();
        });
    });

    el('templateTestBtn').addEventListener('click', function () {
        if (busy) return;
        var val = String(el('templateTestInput').value || '');
        var out = el('templateTestResult');
        out.style.display = 'block';
        if (!val.replace(/^\s+|\s+$/g, '')) {
            out.innerHTML = '<span class="filesMeta">Введите имя для проверки — например, PRJ_hero_v01.</span>';
            return;
        }
        out.innerHTML = '<span class="filesMeta">Проверяю…</span>';
        callXS('DUP_testNameTemplate', [val, JSON.stringify(currentFormPreset())], function (r) {
            if (!r || !r.ok) {
                out.innerHTML = '<span style="color:#ff8587">Ошибка проверки: ' + esc((r && r.error) || 'нет ответа движка') + '</span>';
                return;
            }
            var html = '<div>Предлагаемое имя: <b style="color:#8fd6a5">' + esc(r.suggested || '') + '</b></div>';
            if (r.issues && r.issues.length) {
                for (var i = 0; i < r.issues.length; i++) {
                    var lv = r.issues[i].level === 'error' ? 'error' : 'warning';
                    html += '<div style="margin-top:2px;color:' + (lv === 'error' ? '#ff8587' : '#d0a7ff') + '">• ' +
                        (lv === 'error' ? 'Ошибка: ' : 'Внимание: ') + esc(r.issues[i].text) + '</div>';
                }
            } else {
                html += '<div style="margin-top:2px;color:#6fbf73">Замечаний нет.</div>';
            }
            out.innerHTML = html;
        });
    });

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
            https: req('https'), url: req('url'), Buffer: req('buffer').Buffer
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

    function httpGet(url, cb, redirects) {
        var ctx, req, finished = false;
        function done(err, text) {
            if (finished) return;
            finished = true;
            cb(err, text || '');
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
                    httpGet(ctx.url.resolve(target, res.headers.location), cb, (redirects || 0) + 1);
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
                res.on('end', function () { done(null, ctx.Buffer.concat(chunks).toString('utf8')); });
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

    function copyPanelFiles(ctx, sourceRoot, targetRoot) {
        for (var i = 0; i < UPDATE_FILES.length; i++) {
            var rel = UPDATE_FILES[i];
            var source = panelPath(ctx, sourceRoot, rel);
            var target = panelPath(ctx, targetRoot, rel);
            if (!ctx.fs.existsSync(source)) throw new Error('Не найден файл: ' + source);
            ensureDir(ctx, ctx.path.dirname(target));
            ctx.fs.copyFileSync(source, target);
        }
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
        el('rollbackBtn').disabled = busy || !backupAvailable;
        el('stableRollbackBtn').disabled = busy;
    }

    function showUpdate(info) {
        pendingUpdate = info;
        el('updVer').textContent = info.version;
        el('updBanner').style.display = '';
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

    function fetchRemotePackage(cb, channelName) {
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
                if (/^([0-9a-f]{40}|[0-9a-f]{64})$/i.test(sha)) {
                    loadRemotePackageAtSha(sha, cb);
                    return;
                }
                if (!reason) reason = 'нет SHA: ' + String(txt || '').slice(0, 160);
            } else {
                reason = String(err);
            }

            // Резерв без GitHub API: первый коммит в публичном Atom-фиде выбранной ветки.
            var atomUrl = 'https://github.com/llriglana420/DupCheck_AE/commits/' + channel + '.atom';
            httpGet(atomUrl, function (aErr, xml) {
                var m = aErr ? null : String(xml || '').match(/Commit\/([0-9a-f]{40,64})(?![0-9a-f])|commit\/([0-9a-f]{40,64})(?![0-9a-f])/i);
                var atomSha = m ? (m[1] || m[2]) : '';
                if (atomSha && /^([0-9a-f]{40}|[0-9a-f]{64})$/i.test(atomSha)) {
                    loadRemotePackageAtSha(atomSha, cb);
                    return;
                }
                cb('GitHub API: ' + reason + '; резерв Atom: ' + (aErr || 'SHA не найден'), null);
            });
        });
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
                el('updBanner').style.display = 'none';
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

        function install() {
            setStatus(opts.statusPrefix || 'Файлы скачаны. Создаю бэкап и устанавливаю обновление…', 'busy');
            var backup = ctx.path.join(root, '_backup');
            try { copyPanelFiles(ctx, root, backup); }
            catch (backupError) {
                abortUpdate('Обновление отменено — бэкап не удался: ' +
                    String(backupError.message || backupError) + '. Текущая версия не изменена.');
                return;
            }

            var replaced = [];
            try {
                for (var i = 0; i < UPDATE_FILES.length; i++) {
                    var rel = UPDATE_FILES[i];
                    var target = panelPath(ctx, root, rel);
                    ensureDir(ctx, ctx.path.dirname(target));
                    replaced.push(rel);
                    ctx.fs.copyFileSync(panelPath(ctx, stage, rel), target);
                }
            } catch (installError) {
                var rollbackErrors = [];
                for (var j = 0; j < replaced.length; j++) {
                    try {
                        ctx.fs.copyFileSync(panelPath(ctx, backup, replaced[j]), panelPath(ctx, root, replaced[j]));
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
            el('ver').textContent = 'v' + PANEL_VER;
            el('updBanner').style.display = 'none';
            if (opts.switchToMain) {
                el('updateChannel').value = 'main';
                storeSet('dupcheck.updateChannel', 'main');
            }
            setBusy(false);
            var doneMessage = opts.doneMessage || ('Обновлено до ' + PANEL_VER + '.');
            restartCepPanel(doneMessage, PANEL_VER);
        }

        var idx = 0;
        function next() {
            if (idx >= UPDATE_FILES.length) { install(); return; }
            var rel = UPDATE_FILES[idx++];
            setStatus('Скачиваю ' + rel + ' (' + idx + '/' + UPDATE_FILES.length + ')…', 'busy');
            httpGet(packageBase + '/' + rel, function (downloadError, body) {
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
                try {
                    var target = panelPath(ctx, stage, rel);
                    ensureDir(ctx, ctx.path.dirname(target));
                    ctx.fs.writeFileSync(target, body, 'utf8');
                } catch (writeError) {
                    abortUpdate('Не удалось подготовить ' + rel + ': ' +
                        String(writeError.message || writeError) + '. Текущая версия не изменена.');
                    return;
                }
                next();
            });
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
                el('updBanner').style.display = 'none';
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
                el('updateChannel').value = 'main';
                storeSet('dupcheck.updateChannel', 'main');
                pendingUpdate = null;
                el('updBanner').style.display = 'none';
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
            copyPanelFiles(ctx, root, safety); // страховка текущего состояния
        } catch (e) {
            try { if (ctx && safety) removeTree(ctx, safety); } catch (ignore) {}
            setBusy(false);
            setStatus('Откат не удался: ' + String(e.message || e), 'err');
            return;
        }

        var backup = ctx.path.join(root, '_backup'), replaced = [];
        try {
            for (var i = 0; i < UPDATE_FILES.length; i++) {
                replaced.push(UPDATE_FILES[i]);
                ctx.fs.copyFileSync(panelPath(ctx, backup, UPDATE_FILES[i]), panelPath(ctx, root, UPDATE_FILES[i]));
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
            var restored = JSON.parse(ctx.fs.readFileSync(panelPath(ctx, root, 'version.json'), 'utf8'));
            if (isValidVersion(String(restored.version || ''))) {
                PANEL_VER = String(restored.version);
                el('ver').textContent = 'v' + PANEL_VER;
            }
        } catch (ignoreVersion) {}
        pendingUpdate = null;
        el('updBanner').style.display = 'none';
        setBusy(false);
        restartCepPanel('Откат выполнен (' + UPDATE_FILES.length + ' файлов).', PANEL_VER);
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

    function buildUpdateNotesHtml(localInfo, previous, current) {
        var prevBase = versionParts(previous), currBase = versionParts(current), groups = [], i, g, notes, html = '';
        // История нужна при скачке между разными номерными базами: 1.2.5 → 1.3.1.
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
                for (i = 0; i < groups.length; i++) {
                    g = groups[i];
                    html += '<li><b>Версия ' + esc(g.version) + (g.title ? ' — ' + esc(g.title) : '') + '</b>' +
                        '<ul>' + g.notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul></li>';
                }
                if (html) return html;
            }
        }
        notes = cleanNotesList(localInfo.notes);
        if (!notes.length) notes = ['Файлы панели обновлены. Подробности — в CHANGELOG.md и на странице релизов.'];
        return notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('');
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
                el('updNotesVersion').textContent = 'Переход: ' + previous + ' → ' + current;
                el('updNotesList').innerHTML = buildUpdateNotesHtml(localInfo, previous, current);
                currentNotesUrl = String(localInfo.releaseUrl || 'https://github.com/llriglana420/DupCheck_AE/blob/main/CHANGELOG.md');
                el('updNotesOverlay').style.display = 'flex';
                storeSet(NOTES_SHOWN_KEY, current);
            }
            storeSet(NOTES_LAST_KEY, current);
        } catch (ignoreNotes) {}
    }

    el('updNotesClose').addEventListener('click', function () {
        el('updNotesOverlay').style.display = 'none';
    });
    el('updNotesGitHub').addEventListener('click', openNotesUrl);

    el('updateChannel').value = getUpdateChannel();
    el('updateChannel').addEventListener('change', function () {
        var ch = el('updateChannel').value === 'beta' ? 'beta' : 'main';
        el('updateChannel').value = ch;
        storeSet('dupcheck.updateChannel', ch);
        pendingUpdate = null;
        el('updBanner').style.display = 'none';
        checkUpdates(false);
    });
    el('checkUpdBtn').addEventListener('click', function () { checkUpdates(false); });
    el('updBtn').addEventListener('click', runUpdate);
    el('updSkip').addEventListener('click', function () { el('updBanner').style.display = 'none'; });
    el('rollbackBtn').addEventListener('click', runRollback);
    el('stableRollbackBtn').addEventListener('click', runStableRollback);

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

    // Старт: сначала сверяем версию движка с version.json на диске. Если в памяти AE
    // остался старый JSX (например, прошлая перезагрузка окна прошла без движка) —
    // жёстко догружаем JSXBIN сами, до первой проверки имён.
    function getDiskPanelVersion() {
        try {
            var ctx = getUpdaterContext();
            var p = panelPath(ctx, panelRoot(ctx), 'version.json');
            var vj = JSON.parse(ctx.fs.readFileSync(p, 'utf8'));
            if (vj && isValidVersion(String(vj.version || ''))) return String(vj.version);
        } catch (ignore) {}
        return PANEL_VER;
    }

    function startPanelUi(info) {
        el('ver').textContent = 'v' + PANEL_VER;
        if (info && info.ok && info.ae) el('ae').textContent = '[AE ' + info.ae + ']';
        if (UPDATE_API_BASE) {
            lastCheckAt = Date.now();
            checkUpdates(true);
        }
        syncBackupButton();
        maybeShowUpdateNotes();
        refresh();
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

    bootPanel(0);
    // окно панели получает фокус при переключении на неё в AE
    window.addEventListener('focus', function () {
        if (!UPDATE_API_BASE) return;
        if (Date.now() - lastCheckAt < 30 * 60 * 1000) return; // не чаще раза в 30 минут
        lastCheckAt = Date.now();
        checkUpdates(true);
    });
})();
