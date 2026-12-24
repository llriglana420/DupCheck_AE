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

const result = JSON.parse(context.DUP_scanFiles());
assert.strictEqual(result.ok, true, result.error || 'scan failed');
assert.strictEqual(result.counts.items, 4, 'Три файловых источника + одна композиция, папка исключается');
assert.strictEqual(result.counts.sources, 3);
assert.strictEqual(result.counts.comps, 1);
assert.strictEqual(result.counts.flagged, 2, 'Только два дублированных имени имеют замечания');

const rowsByRef = {};
result.items.forEach(function (r) { rowsByRef[r.ref] = r; });
const r1 = result.items.filter(function (r) { return r.fileName === 'BG_city_v002.psd'; })[0];
const r2 = result.items.filter(function (r) { return r.fileName === 'BG_alt.psd'; })[0];
const cleanRow = result.items.filter(function (r) { return r.fileName === 'logo.ai'; })[0];
assert(r1 && r2 && cleanRow, 'Все источники найдены');

const text1 = r1.issues.map(function (x) { return x.text; }).join('\n');
assert(text1.includes('пробелы по краям'), 'Проверяются пробелы в имени Project');
assert(text1.includes('маркер копии'), 'Проверяется маркер copy');
assert(text1.includes('не совпадает с источником .psd'), 'Проверяется расширение имени Project');
assert(r1.issues.some(function (x) { return x.cls === 'red'; }), 'Дубль имени в Project подсвечивается красным');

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

// Минимальная проверка, что HTML и JS содержат связанные контролы новой вкладки.
const html = fs.readFileSync(path.join(project, 'index.html'), 'utf8');
const main = fs.readFileSync(path.join(project, 'main.js'), 'utf8');
for (const id of ['tabLayersBtn', 'tabFilesBtn', 'filesView', 'fileFilter', 'fileSearch', 'fileScan', 'fileStatus', 'fileReport', 'updateChannel']) {
    assert(html.includes('id="' + id + '"'), 'В HTML отсутствует ' + id);
}
assert(main.includes("callXS('DUP_scanFiles'"), 'main.js не вызывает DUP_scanFiles');
assert(main.includes("callXS('DUP_revealProjectItem'"), 'main.js не вызывает переход в Project');

console.log('OK: вкладка «Файлы» — три имени, правила, фильтры данных, переход и read-only режим.');
