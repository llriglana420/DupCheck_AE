const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const project = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(project, 'jsx', 'dupcheck.jsx'), 'utf8');

function FolderItem(name, id, parentFolder) {
    this.name = name;
    this.id = id;
    this.parentFolder = parentFolder || null;
    this.label = 0;
}

function CompItem(name, id) {
    this.name = name;
    this.id = id;
    this.numLayers = 0;
    this._layers = [];
    this.label = 0;
    this.selected = false;
}
CompItem.prototype.layer = function (index) {
    return this._layers[index - 1];
};
CompItem.prototype.addLayer = function (source, name) {
    this.numLayers++;
    this._layers.push({ source: source, name: name, label: 0 });
};

function footage(id, itemName, fileName, folder) {
    return {
        id: id,
        name: itemName,
        selected: false,
        label: 0,
        parentFolder: folder || null,
        mainSource: { file: { name: fileName, fsName: 'C:/Project/Media/' + fileName } }
    };
}

const folder = new FolderItem('PSD', 10);
const src1 = footage(1, ' bg  final copy .png', 'BG_city_v002.psd', folder);
const src2 = footage(2, ' bg  final copy .png', 'BG_alt.psd', folder);
const clean = footage(3, 'logo', 'logo.ai', folder);
const comp = new CompItem('Precomp_Main', 4);
comp.addLayer(src1, 'Hero');
comp.addLayer(src2, 'icon.jpg');
comp.addLayer(src2, ' layer\u00a0name ');
comp.addLayer(clean, 'logo');

const items = [src1, src2, clean, comp, folder];
const beforeNames = items.map(function (x) { return x.name; });
const app = {
    project: {
        numItems: items.length,
        selection: [],
        item: function (index) { return items[index - 1]; }
    },
    version: '26.0',
    beginUndoGroup: function () { throw new Error('Сканирование «Файлов» не должно менять проект.'); },
    endUndoGroup: function () { throw new Error('Unexpected endUndoGroup'); }
};
const context = {
    app: app,
    CompItem: CompItem,
    FolderItem: FolderItem,
    File: function (p) { this.fsName = p; this.name = String(p).split(/[\\/]/).pop(); },
    Folder: { selectDialog: function () { return null; } },
    ImportOptions: function () {},
    ImportAsType: { COMP_CROPPED_LAYERS: 1 },
    AVLayer: function () {},
    CameraLayer: function () {},
    LightLayer: function () {},
    TextLayer: function () {},
    ShapeLayer: function () {},
    SolidSource: function () {},
    $: { global: {} },
    JSON: JSON,
    alert: function () { throw new Error('Модальный alert не ожидается.'); },
    Number: Number,
    String: String,
    Math: Math
};
vm.createContext(context);
vm.runInContext(source, context, { filename: 'dupcheck.jsx' });

const info = JSON.parse(context.DUP_info());
const expectedVersion = JSON.parse(fs.readFileSync(path.join(project, 'version.json'), 'utf8')).version;
assert.strictEqual(info.version, expectedVersion, 'Версия движка должна совпадать с version.json');

// Базовый сценарий проверяет классические правила без шаблонных ограничений.
const legacyPreset = context.dupDefaultPreset();
legacyPreset.rules.template = false;
legacyPreset.rules.versionFormat = false;
legacyPreset.rules.homoglyphs = false;
const result = JSON.parse(context.DUP_scanFiles(JSON.stringify(legacyPreset)));
assert.strictEqual(result.ok, true, result.error || 'scan failed');
assert.strictEqual(result.counts.items, 4, 'Три файловых источника + одна композиция, папка исключается');
assert.strictEqual(result.counts.sources, 3);
assert.strictEqual(result.counts.comps, 1);
assert.strictEqual(result.counts.flagged, 2, 'Только два дублированных имени имеют замечания');

const r1 = result.items.filter(function (r) { return r.fileName === 'BG_city_v002.psd'; })[0];
const r2 = result.items.filter(function (r) { return r.fileName === 'BG_alt.psd'; })[0];
const cleanRow = result.items.filter(function (r) { return r.fileName === 'logo.ai'; })[0];
assert(r1 && r2 && cleanRow, 'Все источники найдены');

const text1 = r1.issues.map(function (x) { return x.text; }).join('\n');
assert(text1.includes('пробелы по краям'), 'Проверяются пробелы в имени Project');
assert(text1.includes('маркер копии'), 'Проверяется маркер copy');
assert(text1.includes('не совпадает с источником .psd'), 'Проверяется расширение имени Project');
assert(r1.issues.some(function (x) { return x.cls === 'red'; }), 'Дубль имени в Project подсвечивается красным');
assert(r1.suggested && r1.suggested.length > 0, 'Возвращается предлагаемое имя');

const text2 = r2.issues.map(function (x) { return x.text; }).join('\n');
assert(text2.includes('Расширение не совпадает с .psd в слоях'), 'Найдено расширение .jpg в слое источника .psd');
assert(text2.includes('неразрывный пробел'), 'Проверяются дефекты имён слоёв');
assert.strictEqual(cleanRow.hasIssues, false, 'Чистый источник не должен иметь ложных замечаний');
assert.deepStrictEqual(items.map(function (x) { return x.name; }), beforeNames, 'Сканирование не меняет имена');
assert(items.every(function (x) { return x.label === 0; }), 'Сканирование не ставит метки');

const reveal = JSON.parse(context.DUP_revealProjectItem(cleanRow.ref));
assert.strictEqual(reveal.ok, true);
assert.strictEqual(clean.selected, true, 'Целевой объект выделен в Project');
assert.strictEqual(src1.selected, false, 'Прежнее выделение сброшено');
assert.strictEqual(JSON.parse(context.DUP_revealProjectItem(999)).ok, false, 'Старый ref обрабатывается безопасно');

// ==================== Новые тесты: шаблоны, пресеты, правила ====================

// 1. Пресет по умолчанию и нормализация значений.
const def = context.dupParsePreset('');
assert.strictEqual(def.id, 'default');
assert.strictEqual(def.versionDigits, 3);
assert.strictEqual(def.rules.template, true);
const norm = context.dupParsePreset(JSON.stringify({ versionDigits: 99, caseMode: 'weird', levels: { dirty: 'critical' } }));
assert.strictEqual(norm.versionDigits, 5, 'versionDigits ограничен сверху пятёркой');
assert.strictEqual(norm.caseMode, 'keep', 'Неизвестный регистр заменяется значением по умолчанию');
assert.strictEqual(norm.levels.dirty, 'warning', 'Неизвестный уровень важности отклоняется');

// 2. Кастомный шаблон: префикс, разделитель, без типа, lower-case, версия из 2 разрядов.
const custom = context.dupDefaultPreset();
custom.id = 'game';
custom.name = 'Game';
custom.prefix = 'GAME';
custom.separator = '-';
custom.useType = false;
custom.caseMode = 'lower';
custom.versionDigits = 2;
custom.rules.dirty = false;
custom.rules.copyMarkers = false;
custom.rules.extensionMismatch = false;
custom.rules.homoglyphs = false;

const tGame = JSON.parse(context.DUP_testNameTemplate('Hero Big_v3.psd', JSON.stringify(custom)));
assert.strictEqual(tGame.ok, true, tGame.error || 'testNameTemplate failed');
assert.strictEqual(tGame.suggested, 'game-hero-big-v03', 'Собирается имя по кастомному шаблону');
assert(tGame.issues.some(function (i) { return i.rule === 'template'; }), 'Имя вне шаблона отмечается правилом template');
assert(tGame.issues.some(function (i) { return i.rule === 'versionFormat' && /разрядов/.test(i.text); }), 'Проверяется число разрядов версии v3 вместо 2');

const tGameClean = JSON.parse(context.DUP_testNameTemplate('game-hero-big-v03', JSON.stringify(custom)));
assert.strictEqual(tGameClean.suggested, 'game-hero-big-v03', 'Повторная сборка не дублирует префикс, тип и версию');
assert(!tGameClean.issues.some(function (i) { return i.rule === 'template'; }), 'Имя по шаблону не даёт ложного замечания template');

// 3. Очистка copy/копия не режет обычные слова вроде photocopy.
assert.strictEqual(context.dupCleanStem('photocopy', '_'), 'photocopy', 'Слово photocopy не должно превращаться в photo');
assert.strictEqual(context.dupCleanStem('hero copy', '_'), 'hero', 'Маркер copy в конце удаляется');
assert.strictEqual(context.dupCleanStem('hero (2)', '_'), 'hero', 'Индекс копии (2) в конце удаляется');

// 4. Гомоглифы: кириллическая «о» внутри латинского слова.
const hgPreset = context.dupDefaultPreset();
hgPreset.rules.dirty = false;
hgPreset.rules.copyMarkers = false;
hgPreset.rules.template = false;
hgPreset.rules.versionFormat = false;
const hgRes = JSON.parse(context.DUP_testNameTemplate('L\u043Ego_v001', JSON.stringify(hgPreset)));
assert(hgRes.issues.some(function (i) { return i.rule === 'homoglyphs'; }), 'Кириллическая о внутри Lоgo обнаруживается');

// 5. Ошибка в пользовательском regex не роняет движок, а возвращает issue.
const badRe = context.dupDefaultPreset();
badRe.rules.pattern = true;
badRe.rules.template = false;
badRe.pattern = '[unclosed';
const badReRes = JSON.parse(context.DUP_testNameTemplate('anything', JSON.stringify(badRe)));
assert.strictEqual(badReRes.ok, true, 'Некорректный regex не ломает тестер');
assert(badReRes.issues.some(function (i) { return i.rule === 'pattern' && /регулярном выражении/.test(i.text); }), 'Ошибка regex возвращается понятным текстом');

// 6. Настройка уровня важности правила (warning -> error).
const lvlPreset = context.dupDefaultPreset();
lvlPreset.levels.dirty = 'error';
lvlPreset.rules.template = false;
const lvlRes = JSON.parse(context.DUP_testNameTemplate(' bad  name ', JSON.stringify(lvlPreset)));
assert(lvlRes.issues.some(function (i) { return i.rule === 'dirty' && i.level === 'error'; }), 'Правило dirty с уровнем error помечает issue как error');

// 7. Экспорт/импорт пресетов — функции движка доступны.
assert.strictEqual(typeof context.DUP_savePresetText, 'function');
assert.strictEqual(typeof context.DUP_openPresetText, 'function');

// Минимальная проверка, что HTML и JS содержат связанные контролы новой вкладки.
const html = fs.readFileSync(path.join(project, 'index.html'), 'utf8');
const uiSource = fs.readFileSync(path.join(project, 'src', 'panel-ui.jsx'), 'utf8');
const main = fs.readFileSync(path.join(project, 'main.js'), 'utf8');
for (const id of [
    'tabLayersBtn', 'tabFilesBtn', 'filesView', 'fileFilter', 'fileSearch', 'fileScan', 'fileStatus', 'fileReport', 'updateChannel',
    'presetBox', 'presetToggle', 'presetPanel', 'presetSelect', 'presetName', 'presetSave', 'presetNew', 'presetApply',
    'presetExport', 'presetImport', 'tplPrefix', 'tplSeparator', 'tplUseType', 'tplTypeText', 'tplIncludeVersion',
    'tplVersionDigits', 'tplCaseMode', 'tplPattern', 'ruleList', 'templateTestInput', 'templateTestBtn', 'templateTestResult'
]) {
    assert(uiSource.includes('id="' + id + '"'), 'В React UI отсутствует id ' + id);
}
assert(main.includes("callXS('DUP_scanFiles'"), 'main.js не вызывает DUP_scanFiles');
assert(main.includes("callXS('DUP_testNameTemplate'"), 'main.js не вызывает DUP_testNameTemplate');
assert(main.includes("callXS('DUP_savePresetText'"), 'main.js не вызывает экспорт пресета');
assert(main.includes("callXS('DUP_openPresetText'"), 'main.js не вызывает импорт пресета');
assert(main.includes("callXS('DUP_revealProjectItem'"), 'main.js не вызывает переход в Project');
assert(html.indexOf('src="ui-bundle.js') === -1, 'index.html не должен жёстко подключать ui-bundle.js (его грузит мост после проверки хеша)');
const manifestData = JSON.parse(fs.readFileSync(path.join(project, 'version.json'), 'utf8'));
assert(main.includes('ensureAssetsReady'), 'main.js должен содержать механизм проверки и авто-докачки ассетов');
assert(fs.existsSync(path.join(project, 'ui-bundle.js')), 'Собранный ui-bundle.js должен существовать');
assert(manifestData.assets && typeof manifestData.assets['ui-bundle.js'] === 'string' && /^[0-9a-f]{64}$/.test(manifestData.assets['ui-bundle.js']),
    'version.json.assets должен содержать SHA-256 ui-bundle.js');
const crypto = require('crypto');
const actualUiSha = crypto.createHash('sha256').update(fs.readFileSync(path.join(project, 'ui-bundle.js'))).digest('hex');
assert.strictEqual(manifestData.assets['ui-bundle.js'], actualUiSha, 'Хеш ui-bundle.js в version.json.assets должен совпадать с файлом');

console.log('OK: вкладка «Файлы» — шаблоны, пресеты, гомоглифы, уровни важности, read-only режим и переход.');
