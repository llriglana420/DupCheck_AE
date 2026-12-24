import React, { useState, useEffect, useRef, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { motion, AnimatePresence, MotionConfig } from 'motion/react';

const ACT = {
    red: 'Дубль', purple: 'Плохое имя', yellow: 'Проверить',
    orange: 'Проверить', cyan: 'Сверить', ok: 'Оставить',
    renamed: 'Готово', err: 'Ошибка'
};
const SEC_SUB = {
    compMarks: 'имя композиции совпадает с именем слоя или другой композиции',
    sets: 'слои с одним именем — красные опасно, правьте PSD',
    dirty: 'пробелы по краям и другие дефекты имён',
    cross: 'одно имя в разных композициях — чаще всего это норма, просто проверьте глазами',
    restore: 'метки сняты, прежние цвета возвращены'
};
const STAT_LABELS = {
    red: 'дубли', purple: 'плохие имена', yellow: 'проверить',
    orange: 'одинаковые имена', cyan: 'в разных композициях',
    renamed: 'переименовано', err: 'ошибки', ok: 'оставлено'
};
const STAT_ORDER = ['red', 'purple', 'yellow', 'orange', 'cyan', 'renamed', 'err', 'ok'];
const EASE_OUT = [0.16, 1, 0.3, 1];

// Единый набор авторских SVG-иконок для действий (один вес штриха, без юникод-заменителей)
function Icon({ name, size = 14 }) {
    const common = {
        width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true'
    };
    switch (name) {
        case 'chevron':
            return <svg {...common}><path d="M5.5 3.5 L10 8 L5.5 12.5" /></svg>;
        case 'refresh':
            return <svg {...common}><path d="M13 7 A5 5 0 0 0 3.5 5.2 L2.8 6.2 M2.8 2.8 V6.2 H6.2" /><path d="M3 9 A5 5 0 0 0 12.5 10.8 L13.2 9.8 M13.2 13.2 V9.8 H9.8" /></svg>;
        case 'close':
            return <svg {...common}><path d="M4 4 L12 12 M12 4 L4 12" /></svg>;
        case 'check':
            return <svg {...common}><path d="M3.2 8.4 L6.4 11.4 L12.8 4.8" /></svg>;
        case 'undo':
            return <svg {...common}><path d="M4.5 4 L2.2 6.3 L4.5 8.6" /><path d="M2.6 6.3 H9.4 A3.4 3.4 0 0 1 9.4 13 H6.8" /></svg>;
        case 'export':
            return <svg {...common}><path d="M8 10 V2.8 M5.2 5.4 L8 2.6 L10.8 5.4" /><path d="M3 9.5 V12.5 A1 1 0 0 0 4 13.5 H12 A1 1 0 0 0 13 12.5 V9.5" /></svg>;
        case 'import':
            return <svg {...common}><path d="M8 2.8 V10 M5.2 7.4 L8 10.2 L10.8 7.4" /><path d="M3 10.5 V12.5 A1 1 0 0 0 4 13.5 H12 A1 1 0 0 0 13 12.5 V10.5" /></svg>;
        case 'sliders':
            return <svg {...common}><path d="M2.5 5 H13.5 M2.5 11 H13.5" /><circle cx="6" cy="5" r="1.6" fill="#26282d" /><circle cx="10.5" cy="11" r="1.6" fill="#26282d" /></svg>;
        case 'info':
            return <svg {...common}><circle cx="8" cy="8" r="5.6" /><path d="M8 7.4 V11 M8 5.1 V5.3" /></svg>;
        case 'alert':
            return <svg {...common}><path d="M8 2.5 L14 13 H2 Z" /><path d="M8 6.5 V9.5 M8 11.1 V11.3" /></svg>;
        default:
            return null;
    }
}

// SVG-иконки слоёв как в таймлайне AE (портированы без изменения форм)
function LayerIcon({ kind, color, isComp }) {
    if (isComp) {
        return <svg className="licon k-yellow" viewBox="0 0 16 16"><path d="M1.5 4.5 h4 l1.5 2 h7.5 v6.5 h-13 z" fill="currentColor" /></svg>;
    }
    switch (kind) {
        case 'comp':
            return <svg className="licon k-yellow" viewBox="0 0 16 16"><path d="M1.5 4.5 h4 l1.5 2 h7.5 v6.5 h-13 z" fill="currentColor" /></svg>;
        case 'precomp':
            return <svg className="licon k-yellow" viewBox="0 0 16 16"><rect x="3.5" y="1.5" width="11" height="8" fill="none" stroke="currentColor" /><rect x="1.5" y="5.5" width="11" height="8" fill="#18191c" stroke="currentColor" /></svg>;
        case 'text':
            return <svg className="licon" viewBox="0 0 16 16"><rect x="1.5" y="1.5" width="13" height="13" fill="none" stroke="currentColor" /><path d="M5.5 5.2 H10.5 M8 5.2 V11.2" stroke="currentColor" strokeWidth="1.3" /></svg>;
        case 'solid':
            return <svg className="licon" viewBox="0 0 16 16"><rect x="1.5" y="1.5" width="13" height="13" fill={color || 'none'} stroke="currentColor" /></svg>;
        case 'footage':
            return <svg className="licon" viewBox="0 0 16 16"><rect x="1.5" y="1.5" width="13" height="13" fill="none" stroke="currentColor" /><rect x="2.6" y="3" width="1.6" height="1.6" fill="currentColor" /><rect x="11.8" y="3" width="1.6" height="1.6" fill="currentColor" /><rect x="2.6" y="6.6" width="1.6" height="1.6" fill="currentColor" /><rect x="11.8" y="6.6" width="1.6" height="1.6" fill="currentColor" /><rect x="2.6" y="10.2" width="1.6" height="1.6" fill="currentColor" /><rect x="11.8" y="10.2" width="1.6" height="1.6" fill="currentColor" /></svg>;
        case 'null':
            return <svg className="licon" viewBox="0 0 16 16"><rect x="2.5" y="2.5" width="11" height="11" fill="none" stroke="currentColor" strokeDasharray="2.4 1.8" /></svg>;
        case 'adjust':
            return <svg className="licon" viewBox="0 0 16 16"><rect x="1.5" y="1.5" width="13" height="13" fill="none" stroke="currentColor" /><rect x="1.5" y="1.5" width="6.5" height="13" fill="currentColor" /></svg>;
        case 'shape': {
            const pts = [];
            for (let a = 0; a < 10; a++) {
                const rad = a % 2 === 0 ? 6.8 : 3.0;
                const ang = -Math.PI / 2 + a * Math.PI / 5;
                pts.push((8 + rad * Math.cos(ang)).toFixed(1) + ',' + (8 + rad * Math.sin(ang)).toFixed(1));
            }
            return <svg className="licon" viewBox="0 0 16 16"><polygon points={pts.join(' ')} fill="none" stroke="currentColor" /></svg>;
        }
        case 'camera':
            return <svg className="licon" viewBox="0 0 16 16"><rect x="1.5" y="4.5" width="9" height="7" fill="none" stroke="currentColor" /><path d="M10.5 7 L14.5 4.8 V11.2 L10.5 9 Z" fill="none" stroke="currentColor" /></svg>;
        case 'light':
            return <svg className="licon" viewBox="0 0 16 16"><circle cx="8" cy="8" r="3" fill="none" stroke="currentColor" /><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2" stroke="currentColor" /></svg>;
        default:
            return <svg className="licon" viewBox="0 0 16 16"><rect x="2.5" y="2.5" width="11" height="11" fill="none" stroke="currentColor" /></svg>;
    }
}

function Chevron({ open }) {
    return <span className={'chev' + (open ? ' open' : '')}><Icon name="chevron" size={12} /></span>;
}

// ---------- Дерево отчёта вкладки «Слои» ----------

function ReportRow({ r, onReveal, onRevealComp }) {
    const cls = r.cls || '';
    const whereClick = (e) => { e.stopPropagation(); onRevealComp(r.ref); };
    return (
        <div className={'trow ' + cls} onClick={() => onReveal(r.ref)} data-r={r.ref != null ? r.ref : undefined}>
            <span className={'chip ' + (cls || 'empty')}></span>
            <span className={'act a-' + (cls || 'none')}>{ACT[cls] || ''}</span>
            <LayerIcon kind={r.kind} color={r.color} isComp={r.isComp} />
            <div className="rowBody">
                <div className="rowNameLine">
                    {r.isComp
                        ? <span className="nm">{r.name}</span>
                        : <span className="nm">{r.name}</span>}
                    {r.isComp
                        ? <span className="badge">композиция</span>
                        : (r.precomp ? <span className="badge">прекомп</span> : null)}
                </div>
                {(r.comp || r.note) && (
                    <div className="rowSub">
                        {r.comp ? (
                            r.isComp
                                ? <span>{r.comp}</span>
                                : <span className="cname" data-cr={r.ref} onClick={whereClick}>{r.comp}</span>
                        ) : null}
                        {r.comp && r.note ? <span className="noteSep">·</span> : null}
                        {r.note ? <span>{r.note}</span> : null}
                    </div>
                )}
            </div>
        </div>
    );
}

function GroupBlock({ sid, gi, g, hideComp, collapsed, onToggle, filter, onReveal, onRevealComp }) {
    const key = 'g:' + sid + ':' + gi;
    const isCollapsed = !!collapsed[key];
    let vis = 0;
    const rows = g.rows.map((r, idx) => {
        if (filter && (r.cls || '') !== filter) return null;
        vis++;
        return <ReportRow key={key + ':' + idx + ':' + (r.ref != null ? r.ref : idx)} r={r} onReveal={onReveal} onRevealComp={onRevealComp} />;
    });
    if (filter && !vis) return null;
    return (
        <div className="tgrp">
            {g.title ? (
                <button type="button" className="tgrp-h" onClick={onToggle}>
                    <Chevron open={!isCollapsed} />
                    <span>{g.title}</span>
                    {sid === 'sets' && g.compRef != null ? (
                        <span className="gsub">×{vis} · в композиции <span className="cname" onClick={(e) => { e.stopPropagation(); onRevealComp(g.compRef); }}>{g.comp}</span></span>
                    ) : (g.sub ? <span className="gsub">{g.sub}</span> : null)}
                </button>
            ) : null}
            {!isCollapsed ? <div className="tgrp-body">{rows}</div> : null}
        </div>
    );
}

function SectionBlock({ sec, collapsed, onToggle, filter, onReveal, onRevealComp }) {
    const key = 's:' + sec.id;
    const isCollapsed = !!collapsed[key];
    const groupsOut = sec.groups.map((g, gi) => (
        <GroupBlock
            key={key + ':g' + gi}
            sid={sec.id}
            gi={gi}
            g={g}
            collapsed={collapsed}
            onToggle={() => onToggle('g:' + sec.id + ':' + gi)}
            filter={filter}
            onReveal={onReveal}
            onRevealComp={onRevealComp}
        />
    ));
    let cnt = 0;
    for (const g of sec.groups) {
        for (const r of g.rows) if (!filter || (r.cls || '') === filter) cnt++;
    }
    if (filter && !cnt) return null;
    return (
        <div className="tsec">
            <button type="button" className="tsec-h" onClick={() => onToggle(key)}>
                <div className="tsec-t">
                    <Chevron open={!isCollapsed} />
                    <span>{sec.title}</span>
                    <span className="cnt">{cnt}</span>
                </div>
                {SEC_SUB[sec.id] ? <div className="tsec-s">{SEC_SUB[sec.id]}</div> : null}
            </button>
            <AnimatePresence initial={false}>
                {!isCollapsed ? (
                    <motion.div
                        key="secBody"
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.18, ease: EASE_OUT }}
                        style={{ overflow: 'hidden' }}
                    >
                        {groupsOut}
                    </motion.div>
                ) : null}
            </AnimatePresence>
        </div>
    );
}

function LayersReport({ data, filter, onFilter, collapsed, onToggle, onReveal, onRevealComp }) {
    if (!data || !data.tree) return null;
    const t = data.tree;
    const secs = t.sections || [];
    const counts = {};
    for (const sec of secs) {
        for (const g of (sec.groups || [])) {
            for (const r of (g.rows || [])) {
                const c = r.cls || 'none';
                counts[c] = (counts[c] || 0) + 1;
            }
        }
    }
    const statsHtml = [];
    for (const oc of STAT_ORDER) {
        if (!counts[oc]) continue;
        statsHtml.push(
            <motion.button
                type="button"
                key={oc}
                className={'stat' + (filter === oc ? ' on' : '')}
                whileTap={{ scale: 0.95 }}
                transition={{ duration: 0.12 }}
                onClick={() => onFilter(filter === oc ? null : oc)}
            >
                <i className={'statDot s-' + oc}></i>{STAT_LABELS[oc]}: {counts[oc]}
            </motion.button>
        );
    }
    const meta = [t.countLine, t.modeLine].filter(Boolean).join(' · ');
    return (
        <React.Fragment>
            <div className="tsum">
                {statsHtml.length ? <div className="tstats">{statsHtml}</div> : null}
                {filter != null ? (
                    <div className="tstats" style={{ marginTop: 4 }}>
                        <button type="button" className="stat reset" onClick={() => onFilter(null)}>
                            <Icon name="close" size={11} />снять фильтр
                        </button>
                    </div>
                ) : null}
                {meta ? <div className="metaLine">{meta}</div> : null}
            </div>
            {!secs.length ? (
                <div className="tempty"><Icon name="check" size={15} />Проблем не найдено — все имена уникальны и чистые.</div>
            ) : (
                secs.map((sec) => (
                    <SectionBlock
                        key={sec.id}
                        sec={sec}
                        collapsed={collapsed}
                        onToggle={onToggle}
                        filter={filter}
                        onReveal={onReveal}
                        onRevealComp={onRevealComp}
                    />
                ))
            )}
        </React.Fragment>
    );
}

function LayersView({ host, view, active }) {
    const [scope, setScope] = useState('active');
    const [marks, setMarks] = useState(true);
    const [data, setData] = useState(null);
    const [filter, setFilter] = useState(null);
    const [collapsed, setCollapsed] = useState({ 's:cross': true });
    const latestRef = useRef({ scope, marks });
    latestRef.current = { scope, marks };

    function runCheck(sc, mk) {
        const s = sc || latestRef.current.scope, m = mk != null ? mk : latestRef.current.marks;
        host.runLayerCheck(s, m, (r) => {
            if (r && r.ok) setData(r);
            else setData(null);
        });
    }

    // Первая проверка запускается хостом после подтверждения версии движка (bootPanel).
    useEffect(() => {
        if (view.ready && view.autoCheckTick > 0) {
            // движок подтверждён — запускаем начальную проверку один раз на каждый tick
            if (lastTickRef.current !== view.autoCheckTick) {
                lastTickRef.current = view.autoCheckTick;
                runCheck();
            }
        }
    }, [view.ready, view.autoCheckTick]);
    const lastTickRef = useRef(0);

    function toggleKey(k) {
        setCollapsed((prev) => {
            const next = Object.assign({}, prev);
            next[k] = !next[k];
            return next;
        });
    }

    const onReveal = (ref) => { if (ref != null) host.revealInAe(ref); };
    const onRevealComp = (ref) => { if (ref != null) host.revealInAe(ref); };

    return (
        <div id="layersView" className="viewPane" style={{ display: active ? 'flex' : 'none' }}>
            <div className="toolbar">
                <label htmlFor="scope" className="fldLabel">Область</label>
                <select
                    id="scope"
                    value={scope}
                    disabled={view.busy}
                    onChange={(e) => { setScope(e.target.value); runCheck(e.target.value, marks); }}
                >
                    <option value="active">Активная композиция</option>
                    <option value="project">Весь проект</option>
                    <option value="selected">Выбранные в Project</option>
                </select>
                <label className="chk">
                    <input
                        type="checkbox"
                        id="marks"
                        checked={marks}
                        disabled={view.busy}
                        onChange={(e) => { setMarks(e.target.checked); runCheck(scope, e.target.checked); }}
                    />
                    Ставить метки
                </label>
                <span className="grow"></span>
                <motion.button
                    id="rerun"
                    type="button"
                    className="primary"
                    disabled={view.busy}
                    whileTap={{ scale: 0.97 }}
                    onClick={() => runCheck()}
                >
                    <Icon name="refresh" size={13} />Проверить
                </motion.button>
            </div>

            <div id="report" className="reportArea">
                {data && data.tree ? (
                    <LayersReport
                        data={data}
                        filter={filter}
                        onFilter={setFilter}
                        collapsed={collapsed}
                        onToggle={toggleKey}
                        onReveal={onReveal}
                        onRevealComp={onRevealComp}
                    />
                ) : (data && data.report ? <div style={{ padding: 10, whiteSpace: 'pre-wrap' }}>{data.report}</div> : null)}
            </div>

            <div className="bottomBar">
                <div id="legend">
                    <span className="legItem"><i className="dot red"></i>лишняя копия</span>
                    <span className="legItem"><i className="dot yellow"></i>внимание на имя композиции/папки</span>
                    <span className="legItem"><i className="dot purple"></i>«плохое имя»</span>
                    <span className="legItem"><i className="dot orange"></i>одинаковые имена композиций</span>
                    <span className="legItem"><i className="dot cyan"></i>имя в разных композициях</span>
                </div>
                <div className="barActions">
                    <button id="import" type="button" className="ghost" disabled={view.busy} onClick={() => host.importPsd(scope, marks, (r) => {
                        if (r && r.tree) setData(r);
                    })}>Загрузить PSD из папки…</button>
                    <button id="saveTxt" type="button" className="ghost" disabled={view.busy} onClick={() => host.saveReport()}>Сохранить отчёт…</button>
                    <button id="saveJson" type="button" className="ghost" disabled={view.busy} onClick={() => host.saveJson()}>Сохранить JSON…</button>
                </div>
            </div>
        </div>
    );
}

// ---------- Вкладка «Файлы» и пресеты ----------

function FilesView({ host, view, active }) {
    const initStore = useRef(null);
    if (!initStore.current) initStore.current = host.loadPresetsStore();

    const [presets, setPresets] = useState(initStore.current.list);
    const [activePresetId, setActivePresetId] = useState(initStore.current.activeId);
    const [form, setForm] = useState(() => {
        const found = initStore.current.list.filter((p) => p.id === initStore.current.activeId)[0];
        return host.normalizePreset(found || initStore.current.list[0]);
    });
    const [presetOpen, setPresetOpen] = useState(true);
    const [fileData, setFileData] = useState(null);
    const [fileFilter, setFileFilter] = useState('issues');
    const [fileSearch, setFileSearch] = useState('');
    const [statusOverride, setStatusOverride] = useState(null);
    const [testInput, setTestInput] = useState('');
    const [testResult, setTestResult] = useState(null);
    const loadedOnce = useRef(false);
    const formRef = useRef(form);
    formRef.current = form;

    function currentPreset() {
        return host.normalizePreset(formRef.current);
    }

    function doScan(overridePreset) {
        const preset = overridePreset ? host.normalizePreset(overridePreset) : currentPreset();
        setStatusOverride({ text: 'Проверяю имена по пресету «' + preset.name + '»…', err: false });
        host.scanFiles(preset, (r) => {
            if (!r || !r.ok) {
                setStatusOverride({ text: 'Не удалось проверить файлы: ' + ((r && r.error) || 'нет ответа движка'), err: true });
            } else {
                setFileData(r);
                setStatusOverride(null);
            }
        });
    }

    useEffect(() => {
        if (active && !loadedOnce.current) {
            loadedOnce.current = true;
            doScan();
        }
    }, [active]);

    function setField(field, value) {
        setForm((prev) => Object.assign({}, prev, { [field]: value }));
    }
    function setRule(key, value) {
        setForm((prev) => Object.assign({}, prev, { rules: Object.assign({}, prev.rules, { [key]: value }) }));
    }
    function setLevel(key, value) {
        setForm((prev) => Object.assign({}, prev, { levels: Object.assign({}, prev.levels, { [key]: value }) }));
    }

    function handlePresetSelect(e) {
        const id = e.target.value;
        const found = presets.filter((p) => p.id === id)[0];
        if (!found) return;
        const copy = host.normalizePreset(found);
        setActivePresetId(id);
        setForm(copy);
        host.savePresetsStore(presets, id);
        doScan(copy);
    }

    function handlePresetSave() {
        const p = currentPreset();
        const nextList = presets.map((item) => (item.id === p.id ? p : item));
        if (!nextList.some((item) => item.id === p.id)) nextList.push(p);
        setPresets(nextList);
        setActivePresetId(p.id);
        setForm(p);
        host.savePresetsStore(nextList, p.id);
        setStatusOverride({ text: 'Пресет «' + p.name + '» сохранён. Нажмите «Применить и проверить», чтобы обновить отчёт.', err: false });
    }

    function handlePresetNew() {
        const p = host.normalizePreset(Object.assign({}, currentPreset(), {
            id: 'p' + new Date().getTime(),
            name: 'Новый пресет ' + (presets.length + 1)
        }));
        const nextList = presets.concat([p]);
        setPresets(nextList);
        setActivePresetId(p.id);
        setForm(p);
        host.savePresetsStore(nextList, p.id);
        setStatusOverride({ text: 'Создан пресет «' + p.name + '». Настройте поля и нажмите «Сохранить».', err: false });
    }

    function handleExport() {
        const p = currentPreset();
        host.exportPreset(p, (r) => {
            if (r && r.ok) setStatusOverride({ text: 'Пресет экспортирован: ' + r.path, err: false });
            else if (!r || !r.cancelled) setStatusOverride({ text: 'Экспорт не выполнен: ' + ((r && r.error) || 'ошибка сохранения'), err: true });
        });
    }

    function handleImport() {
        host.importPreset((r) => {
            if (!r || !r.ok) {
                if (!r || !r.cancelled) setStatusOverride({ text: 'Импорт не выполнен: ' + ((r && r.error) || 'ошибка чтения'), err: true });
                return;
            }
            let parsed = null;
            try { parsed = JSON.parse(r.content); } catch (err) { parsed = null; }
            if (!parsed || typeof parsed !== 'object') {
                setStatusOverride({ text: 'Файл не похож на пресет: некорректный JSON.', err: true });
                return;
            }
            const p = host.normalizePreset(parsed);
            p.id = 'p' + new Date().getTime();
            const nextList = presets.concat([p]);
            setPresets(nextList);
            setActivePresetId(p.id);
            setForm(p);
            host.savePresetsStore(nextList, p.id);
            doScan(p);
        });
    }

    function handleTest() {
        const val = testInput;
        if (!val.replace(/^\s+|\s+$/g, '')) {
            setTestResult({ emptyInput: true });
            return;
        }
        setTestResult({ loading: true });
        host.testTemplate(val, currentPreset(), (r) => setTestResult(r || { ok: false, error: 'нет ответа движка' }));
    }

    // Фильтрация и сводка отчёта — та же функция и строки, что в прежнем renderFiles.
    const query = String(fileSearch || '').toLowerCase().replace(/^\s+|\s+$/g, '');
    const allItems = (fileData && fileData.items) || [];
    const filteredItems = [];
    for (const it of allItems) {
        if (host.fileMatchesFilter(it, fileFilter, query)) filteredItems.push(it);
    }
    const shown = filteredItems.length;
    const c = (fileData && fileData.counts) || {};
    let fileStatusText, fileStatusErr = false;
    if (statusOverride) {
        fileStatusText = statusOverride.text;
        fileStatusErr = !!statusOverride.err;
    } else if (fileData) {
        fileStatusText = 'Пресет: ' + (fileData.presetName || '—') + ' · объектов: ' + (c.items || 0) +
            ' · с замечаниями: ' + (c.flagged || 0) + ' · с ошибками: ' + (c.errorItems || 0) +
            ' · источников: ' + (c.sources || 0) + ' · композиций: ' + (c.comps || 0) + ' · показано: ' + shown + '. Имена не изменялись.';
    } else {
        fileStatusText = 'В этом режиме имена и файлы не изменяются.';
    }

    let emptyMessage = null;
    if (fileData && !shown) {
        emptyMessage = (fileFilter === 'issues' || fileFilter === 'errors') && !allItems.length
            ? 'В Project пока нет источников с файлами или композиций.'
            : (fileFilter === 'issues' ? 'Замечаний нет — показаны будут только объекты с проблемами. Можно выбрать «Все объекты».' :
              (fileFilter === 'errors' ? 'Объектов с уровнем «Ошибка» нет.' : 'По текущему фильтру объектов нет.'));
    }

    return (
        <div id="filesView" className="viewPane" style={{ display: active ? 'flex' : 'none' }}>
            <div className="toolbar">
                <select id="fileFilter" value={fileFilter} onChange={(e) => setFileFilter(e.target.value)} title="Какие объекты показывать">
                    <option value="issues">Только с замечаниями</option>
                    <option value="errors">Только с ошибками</option>
                    <option value="all">Все объекты</option>
                    <option value="footage">Только источники</option>
                    <option value="comp">Только композиции</option>
                </select>
                <input
                    id="fileSearch"
                    type="text"
                    value={fileSearch}
                    onChange={(e) => setFileSearch(e.target.value)}
                    placeholder="Поиск по имени или пути…"
                    style={{ flex: 1, minWidth: 140 }}
                />
                <button id="fileScan" type="button" disabled={view.busy} onClick={() => doScan()}>
                    <Icon name="refresh" size={13} />Обновить список
                </button>
            </div>

            <div id="presetBox">
                <div className="presetHeadRow">
                    <button
                        id="presetToggle"
                        type="button"
                        className="presetToggleBtn"
                        onClick={() => setPresetOpen((v) => !v)}
                    >
                        <Chevron open={presetOpen} /><span>Шаблон и пресеты</span>
                    </button>
                    <span className="grow"></span>
                    <select id="presetSelect" value={activePresetId} onChange={handlePresetSelect} disabled={view.busy} title="Сохранённый профиль нейминга">
                        {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                    <input
                        id="presetName"
                        type="text"
                        value={form.name}
                        onChange={(e) => setField('name', e.target.value)}
                        placeholder="Имя пресета"
                        style={{ width: 124 }}
                    />
                    <button id="presetSave" type="button" disabled={view.busy} onClick={handlePresetSave} title="Сохранить текущие настройки в выбранный пресет">Сохранить</button>
                    <button id="presetNew" type="button" disabled={view.busy} onClick={handlePresetNew} title="Создать новый пресет на основе текущих настроек">Новый</button>
                </div>

                <AnimatePresence initial={false}>
                    {presetOpen ? (
                        <motion.div
                            id="presetPanel"
                            initial={{ opacity: 0, y: -6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            transition={{ duration: 0.16, ease: EASE_OUT }}
                        >
                            <div className="presetPanelInner">
                                <div className="subHead">Шаблон имени</div>
                                <div className="tplGrid">
                                    <div className="field">
                                        <span className="fldLabel">Префикс</span>
                                        <input id="tplPrefix" type="text" value={form.prefix} maxLength={30} onChange={(e) => setField('prefix', e.target.value)} />
                                    </div>
                                    <div className="field">
                                        <span className="fldLabel">Разделитель</span>
                                        <input id="tplSeparator" type="text" value={form.separator} maxLength={3} onChange={(e) => setField('separator', e.target.value)} />
                                    </div>
                                    <div className="field chkField">
                                        <label className="chk"><input id="tplUseType" type="checkbox" checked={form.useType} onChange={(e) => setField('useType', e.target.checked)} />Тип в имени</label>
                                    </div>
                                    <div className="field">
                                        <span className="fldLabel">Тип</span>
                                        <input id="tplTypeText" type="text" value={form.typeText} maxLength={30} onChange={(e) => setField('typeText', e.target.value)} />
                                    </div>
                                    <div className="field chkField">
                                        <label className="chk"><input id="tplIncludeVersion" type="checkbox" checked={form.includeVersion} onChange={(e) => setField('includeVersion', e.target.checked)} />Версия</label>
                                    </div>
                                    <div className="field">
                                        <span className="fldLabel">Разрядов</span>
                                        <select id="tplVersionDigits" value={String(form.versionDigits)} onChange={(e) => setField('versionDigits', parseInt(e.target.value, 10))}>
                                            <option value="2">2 (v01)</option>
                                            <option value="3">3 (v001)</option>
                                            <option value="4">4 (v0001)</option>
                                            <option value="5">5 (v00001)</option>
                                        </select>
                                    </div>
                                    <div className="field">
                                        <span className="fldLabel">Регистр</span>
                                        <select id="tplCaseMode" value={form.caseMode} onChange={(e) => setField('caseMode', e.target.value)}>
                                            <option value="keep">Как в имени</option>
                                            <option value="lower">нижний регистр</option>
                                            <option value="upper">ВЕРХНИЙ РЕГИСТР</option>
                                            <option value="title">Title Case</option>
                                        </select>
                                    </div>
                                    <div className="field patternField" style={{ gridColumn: 'span 2' }}>
                                        <span className="fldLabel">Свой regex</span>
                                        <input id="tplPattern" type="text" value={form.pattern} placeholder="^[A-Z]+_.*$" onChange={(e) => setField('pattern', e.target.value)} />
                                    </div>
                                </div>

                                <div className="subHead">Правила проверки</div>
                                <div id="ruleList">
                                    {host.presetRules.map((r) => (
                                        <div className="ruleRow" key={r.key}>
                                            <label htmlFor={'ruleToggle_' + r.key} title={r.label}>
                                                <input
                                                    type="checkbox"
                                                    id={'ruleToggle_' + r.key}
                                                    checked={!!form.rules[r.key]}
                                                    onChange={(e) => setRule(r.key, e.target.checked)}
                                                    style={{ marginRight: 6 }}
                                                />
                                                {r.label}
                                            </label>
                                            <select
                                                id={'ruleLevel_' + r.key}
                                                value={form.levels[r.key] || 'warning'}
                                                onChange={(e) => setLevel(r.key, e.target.value)}
                                                title="Важность замечания"
                                            >
                                                <option value="warning">Внимание</option>
                                                <option value="error">Ошибка</option>
                                            </select>
                                        </div>
                                    ))}
                                </div>

                                <div className="row presetActions">
                                    <button id="presetApply" type="button" className="primary" disabled={view.busy} onClick={() => doScan()}>Применить и проверить</button>
                                    <button id="presetExport" type="button" className="ghost" disabled={view.busy} onClick={handleExport}><Icon name="export" size={13} />Экспорт JSON</button>
                                    <button id="presetImport" type="button" className="ghost" disabled={view.busy} onClick={handleImport}><Icon name="import" size={13} />Импорт JSON</button>
                                    <span className="grow"></span>
                                    <span className="hintMeta">Имена не меняются — только предпросмотр</span>
                                </div>
                                <div className="testerRow">
                                    <input
                                        id="templateTestInput"
                                        type="text"
                                        value={testInput}
                                        onChange={(e) => setTestInput(e.target.value)}
                                        placeholder="Проверить имя, например: PRJ_hero_v01"
                                    />
                                    <button id="templateTestBtn" type="button" disabled={view.busy} onClick={handleTest}>Тестер</button>
                                </div>
                                {testResult ? (
                                    <div id="templateTestResult">
                                        {testResult.emptyInput ? <span className="hintMeta">Введите имя для проверки — например, PRJ_hero_v01.</span> : null}
                                        {testResult.loading ? <span className="hintMeta">Проверяю…</span> : null}
                                        {!testResult.emptyInput && !testResult.loading && !testResult.ok ? (
                                            <span style={{ color: 'var(--red-text)' }}>{'Ошибка проверки: ' + (testResult.error || 'нет ответа движка')}</span>
                                        ) : null}
                                        {!testResult.emptyInput && !testResult.loading && testResult.ok ? (
                                            <React.Fragment>
                                                <div>Предлагаемое имя: <b style={{ color: 'var(--green-text)' }}>{testResult.suggested || ''}</b></div>
                                                {testResult.issues && testResult.issues.length ? (
                                                    testResult.issues.map((iss, idx) => {
                                                        const lv = iss.level === 'error' ? 'error' : 'warning';
                                                        return (
                                                            <div key={idx} style={{ marginTop: 2, color: lv === 'error' ? 'var(--red-text)' : 'var(--purple-text)' }}>
                                                                {'• ' + (lv === 'error' ? 'Ошибка: ' : 'Внимание: ') + iss.text}
                                                            </div>
                                                        );
                                                    })
                                                ) : <div style={{ marginTop: 2, color: 'var(--green-text)' }}>Замечаний нет.</div>}
                                            </React.Fragment>
                                        ) : null}
                                    </div>
                                ) : null}
                            </div>
                        </motion.div>
                    ) : null}
                </AnimatePresence>
            </div>

            <div id="fileStatus" className={fileStatusErr ? 'err' : ''}>{fileStatusText}</div>
            <div id="fileReport" className="reportArea">
                {filteredItems.map((it) => {
                    const typeLabel = it.type === 'comp' ? 'Композиция' : 'Источник';
                    const useText = it.type === 'comp'
                        ? ('использований: ' + (it.uses || 0))
                        : ('слоёв: ' + (it.uses || 0) + ' · композиций: ' + (it.usedIn || 0));
                    return (
                        <div className="fitem" key={it.ref}>
                            <div className="fitemTop">
                                <span className="ftype">{typeLabel}</span>
                                <span className="fname">{it.name}</span>
                                <span className="fcount">{useText}</span>
                                <button type="button" className="ghost" data-file-ref={it.ref} onClick={() => {
                                    host.revealProjectItem(it.ref, (r) => {
                                        if (r && r.ok) setStatusOverride({ text: 'Выделено в Project: ' + r.name, err: false });
                                        else setStatusOverride({ text: 'Не удалось перейти: ' + ((r && r.error) || 'объект недоступен'), err: true });
                                    });
                                }}>В Project</button>
                            </div>
                            {it.fileName ? (
                                <div className="fsub">Файл: <b>{it.fileName}</b>{it.filePath ? ' · ' + it.filePath : ''}</div>
                            ) : null}
                            {it.suggested ? (
                                <div className="fsub">Предлагаемое имя: <b className="suggestVal">{it.suggested}</b> <span className="hintMeta">(предпросмотр, без переименования)</span></div>
                            ) : null}
                            {it.folder ? <div className="fsub">Папка в Project: {it.folder}</div> : null}
                            {it.layerNames && it.layerNames.length ? (
                                <div className="fsub">Имена на слоях: {it.layerNames.join(', ') + (it.layerNamesMore ? ' (ещё ' + it.layerNamesMore + ')' : '')}</div>
                            ) : null}
                            {(it.issues || []).map((issue, idx) => {
                                const lvl = issue.level === 'error' ? 'error' : 'warning';
                                return (
                                    <div key={idx} className={'fissue ' + (issue.cls === 'red' || lvl === 'error' ? 'red' : '')}>
                                        <span className={'lvlTag ' + lvl}>{lvl === 'error' ? 'Ошибка' : 'Внимание'}</span>
                                        <span>{issue.text}</span>
                                    </div>
                                );
                            })}
                        </div>
                    );
                })}
                {emptyMessage ? <div className="tempty">{emptyMessage}</div> : null}
            </div>
        </div>
    );
}

// ---------- Приложение ----------

function NotesModal({ host, view }) {
    const d = view.notesData || { mode: 'flat', notes: [] };
    return (
        <div
            id="updNotesOverlay"
            className="notesOverlay"
            style={{ display: view.notesVisible ? 'flex' : 'none' }}
            onClick={(e) => { if (e.target === e.currentTarget) host.actions.closeNotes(); }}
        >
            {view.notesVisible ? (
                <motion.div
                    className="notesDialog"
                    initial={{ opacity: 0, scale: 0.97, y: 10 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    transition={{ duration: 0.26, ease: EASE_OUT }}
                >
                    <div className="notesHeader">
                        <div className="notesTitle">Что нового</div>
                        <button type="button" className="iconBtn" aria-label="Закрыть" onClick={() => host.actions.closeNotes()}><Icon name="close" size={14} /></button>
                    </div>
                    <div id="updNotesVersion" className="notesVersion">{view.notesVersionText}</div>
                    <ul id="updNotesList">
                        {d.mode === 'groups'
                            ? d.groups.map((g) => (
                                <li key={g.version}>
                                    <b>{'Версия ' + g.version + (g.title ? ' — ' + g.title : '')}</b>
                                    <ul>{g.notes.map((n, idx) => <li key={idx}>{n}</li>)}</ul>
                                </li>
                            ))
                            : d.notes.map((n, idx) => <li key={idx}>{n}</li>)}
                    </ul>
                    <div className="row" style={{ marginTop: 14 }}>
                        <span className="grow"></span>
                        <button id="updNotesGitHub" type="button" className="ghost" onClick={() => host.actions.openNotesUrl()}>Открыть на GitHub</button>
                        <motion.button id="updNotesClose" type="button" className="primary" whileTap={{ scale: 0.97 }} onClick={() => host.actions.closeNotes()}>Отлично</motion.button>
                    </div>
                </motion.div>
            ) : null}
        </div>
    );
}

function App({ host }) {
    const view = useSyncExternalStore(host.subscribe, host.getView);
    const [activeTab, setActiveTab] = useState('layers');
    const statusIconName = view.statusCls === 'err' ? 'alert' : (view.statusCls === 'busy' ? null : 'info');

    return (
        <div className="app">
            <div className="hdr">
                <span className="brandMark" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                        <rect x="2" y="2" width="11" height="11" rx="2.5" stroke="currentColor" strokeWidth="1.7" />
                        <rect x="7" y="7" width="11" height="11" rx="2.5" fill="#1e1f22" stroke="#6cb0ff" strokeWidth="1.7" />
                    </svg>
                </span>
                <span id="title" className="title">Проверка дублей имён</span>
                <span id="ver" className="verPill">{view.ver}</span>
                <span id="ae" className="aeTag">{view.aeText}</span>
            </div>

            <div className="segTabs" role="tablist">
                <button
                    id="tabLayersBtn"
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'layers'}
                    className={activeTab === 'layers' ? 'tabBtn active' : 'tabBtn'}
                    disabled={view.busy}
                    onClick={() => setActiveTab('layers')}
                >
                    {activeTab === 'layers' ? (
                        <motion.div
                            layoutId="activeTabPill"
                            className="tabPill"
                            transition={{ type: 'spring', stiffness: 520, damping: 44, mass: 0.7 }}
                        />
                    ) : null}
                    <span className="tabLabel">Слои</span>
                </button>
                <button
                    id="tabFilesBtn"
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'files'}
                    className={activeTab === 'files' ? 'tabBtn active' : 'tabBtn'}
                    disabled={view.busy}
                    onClick={() => setActiveTab('files')}
                >
                    {activeTab === 'files' ? (
                        <motion.div
                            layoutId="activeTabPill"
                            className="tabPill"
                            transition={{ type: 'spring', stiffness: 520, damping: 44, mass: 0.7 }}
                        />
                    ) : null}
                    <span className="tabLabel">Файлы</span>
                </button>
            </div>

            <div id="status" className={view.statusCls || ''}>
                <span className="statusIcon">
                    {view.statusCls === 'busy' ? (
                        <motion.span
                            className="spinRing"
                            animate={{ rotate: 360 }}
                            transition={{ repeat: Infinity, duration: 0.85, ease: 'linear' }}
                        />
                    ) : <Icon name={statusIconName} size={14} />}
                </span>
                <span className="statusText">{view.statusText}</span>
            </div>

            <div id="updBanner" style={{ display: view.updBanner ? 'flex' : 'none' }}>
                {view.updBanner ? (
                    <motion.div className="bannerInner" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: EASE_OUT }}>
                        <span>Доступна версия <b id="updVer">{view.updVer}</b></span>
                        <span className="grow"></span>
                        <button id="updBtn" type="button" className="primary" disabled={view.busy} onClick={() => host.actions.runUpdate()}>Обновить</button>
                        <button id="updSkip" type="button" className="ghost" disabled={view.busy} onClick={() => host.actions.skipUpdate()}>Позже</button>
                    </motion.div>
                ) : null}
            </div>

            <LayersView host={host} view={view} active={activeTab === 'layers'} />
            <FilesView host={host} view={view} active={activeTab === 'files'} />

            <div className="row updateBar">
                <label htmlFor="updateChannel" className="hintMeta">Канал:</label>
                <select
                    id="updateChannel"
                    value={view.channel}
                    disabled={view.busy}
                    onChange={(e) => host.actions.setChannel(e.target.value)}
                    title="Stable — только стабильные версии из main; Beta — тестовые сборки из beta"
                >
                    <option value="main">Stable</option>
                    <option value="beta">Beta</option>
                </select>
                <button id="checkUpdBtn" type="button" disabled={view.busy} onClick={() => host.actions.checkUpdates()}>Проверить обновления</button>
                <span className="grow"></span>
                <button id="rollbackBtn" type="button" className="ghost" disabled={view.rollbackDisabled} title="Вернуть предыдущую версию из _backup" onClick={() => host.actions.runRollback()}>
                    <Icon name="undo" size={13} />Откатить
                </button>
                <button
                    id="stableRollbackBtn"
                    type="button"
                    className="ghost"
                    disabled={view.stableDisabled}
                    title="Установить последнюю числовую стабильную версию из канала Stable (без букв), даже если она старше текущей тестовой"
                    onClick={() => host.actions.runStableRollback()}
                >На стабильную</button>
            </div>

            <NotesModal host={host} view={view} />
        </div>
    );
}

let mountedRoot = null;
window.DUP_UI = {
    mount: function (container, host) {
        const root = createRoot(container);
        mountedRoot = root;
        const rm = (typeof window !== 'undefined' && window.__DUP_REDUCED_MOTION__) ? 'always' : 'user';
        root.render(
            <MotionConfig reducedMotion={rm}>
                <App host={host} />
            </MotionConfig>
        );
        return root;
    },
    unmount: function () {
        if (mountedRoot) {
            try { mountedRoot.unmount(); } catch (e) {}
            mountedRoot = null;
        }
    }
};
