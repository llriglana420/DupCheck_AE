// Автотесты механизма обновлений, каналов, отката и окна «Что нового».
// Использует общий jsdom-харнесс с настоящим React UI (ui-bundle.js) и хостом main.js.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
    createHarness, waitFor, assertPanel, filePath,
    rawRoot, apiBase, project
} = require('./helpers/panel-harness');

const manifest = JSON.parse(fs.readFileSync(path.join(project, 'version.json'), 'utf8'));

async function testSuccessAndRollback() {
    const h = await createHarness({ remoteVersion: '1.2.0', nodeMode: 'cep_node', fileUri: true });
    try {
        await waitFor(function () { return h.elements.updBanner.style.display !== 'none'; }, 'баннер обновления');
        h.fire('updBtn');
        await waitFor(function () { return h.elements.status.textContent.indexOf('Обновлено до 1.2.0') === 0; }, 'успешная установка');

        for (const rel of manifest.files) {
            const expectedPrefix = 'new:' + rel;
            const diskText = fs.readFileSync(filePath(h.root, rel), 'utf8');
            if (rel === 'version.json') assert.strictEqual(JSON.parse(diskText).version, '1.2.0');
            else if (rel === 'jsx/dupcheck.jsxbin') assert(diskText.indexOf('@JSXBIN@ES@') === 0);
            else assert.strictEqual(diskText, expectedPrefix, 'обновлённый ' + rel);
            assert.strictEqual(fs.existsSync(filePath(path.join(h.root, '_backup'), rel)), true, 'бэкап файла ' + rel);
        }
        assert(h.requests.some(function (u) { return u.indexOf(apiBase + '/commits/main') === 0; }), 'SHA коммита должен запрашиваться через GitHub API');
        assert(h.requests.some(function (u) { return u.indexOf(rawRoot + '/1111111111111111111111111111111111111111/main.js') === 0; }), 'Файлы скачиваются по точному SHA');
        assert(!h.requests.some(function (u) { return u.indexOf(rawRoot + '/main/') === 0; }), 'Нельзя скачивать пакет по плавающему /main/');
        await waitFor(function () { return h.reloadCount() === 1; }, 'перезагрузка CEP после обновления');
        assert.strictEqual(h.engineReloads.length, 1, 'JSXBIN должен быть загружен перед перезагрузкой CEP');
        assert(h.engineReloads[0].includes('jsx/dupcheck.jsxbin'), 'В reload должен передаваться JSXBIN');
        assert(h.replacedUrls.length === 1 && /index\.html\?_=\d+$/.test(h.replacedUrls[0]), 'Окно перезагружается через cache-buster URL: ' + JSON.stringify(h.replacedUrls));

        await waitFor(function () { return h.elements.ver.textContent === 'v1.2.0'; }, 'версия v1.2.0 в шапке');
        h.fire('rollbackBtn');
        await waitFor(function () { return h.elements.status.textContent.indexOf('Откат выполнен') === 0; }, 'ручной откат');
        assert.strictEqual(JSON.parse(fs.readFileSync(filePath(h.root, 'version.json'), 'utf8')).version, '1.1.1');
        assert.strictEqual(h.elements.ver.textContent, 'v1.1.1');
        await waitFor(function () { return h.reloadCount() === 2; }, 'перезагрузка CEP после отката');
        assert.strictEqual(h.engineReloads.length, 2, 'JSXBIN должен быть загружен перед перезагрузкой после отката');
    } finally {
        h.cleanup();
    }
}

async function testDownloadFailure() {
    const h = await createHarness({ remoteVersion: '1.2.1', failFile: 'main.js' });
    try {
        await waitFor(function () { return h.elements.updBanner.style.display !== 'none'; }, 'баннер обновления');
        h.fire('updBtn');
        await waitFor(function () { return h.elements.status.textContent.indexOf('Текущая версия не изменена') !== -1; }, 'ошибка скачивания');
        assert.strictEqual(JSON.parse(fs.readFileSync(filePath(h.root, 'version.json'), 'utf8')).version, '1.1.1');
        assert.strictEqual(fs.existsSync(path.join(h.root, '_backup')), false, 'Бэкап не должен создаваться до полной загрузки');
    } finally {
        h.cleanup();
    }
}

async function testInstallFailure() {
    const h = await createHarness({ remoteVersion: '1.2.2', failInstallRel: 'main.js' });
    try {
        await waitFor(function () { return h.elements.updBanner.style.display !== 'none'; }, 'баннер обновления');
        h.fire('updBtn');
        await waitFor(function () { return h.elements.status.textContent.indexOf('Прежняя версия восстановлена') !== -1; }, 'автоматический откат после EPERM');
        assert.strictEqual(JSON.parse(fs.readFileSync(filePath(h.root, 'version.json'), 'utf8')).version, '1.1.1');
        assert.strictEqual(fs.existsSync(path.join(h.root, '_backup')), true, 'Бэкап должен сохраниться');
        assert(h.elements.status.textContent.includes('EPERM'), 'В статусе должна быть системная ошибка');
    } finally {
        h.cleanup();
    }
}

async function testPrereleaseSequence() {
    const h = await createHarness({ remoteVersion: '1.3.0a', currentVersion: '1.2.5' });
    try {
        await waitFor(function () { return h.elements.updBanner.style.display !== 'none'; }, 'баннер 1.3.0a');
        h.fire('updBtn');
        await waitFor(function () { return h.elements.status.textContent.indexOf('Обновлено до 1.3.0a.') === 0; }, 'установка 1.3.0a');
        await waitFor(function () { return h.reloadCount() === 1; }, 'перезагрузка после 1.3.0a');

        h.setRemoteVersion('1.3.0b');
        h.fire('checkUpdBtn');
        await waitFor(function () { return h.elements.updBanner.style.display !== 'none' && h.elements.updVer.textContent === '1.3.0b'; }, 'баннер 1.3.0b');
        h.fire('updBtn');
        await waitFor(function () { return h.elements.status.textContent.indexOf('Обновлено до 1.3.0b.') === 0; }, 'установка 1.3.0b поверх a');
        await waitFor(function () { return h.reloadCount() === 2; }, 'перезагрузка после 1.3.0b');

        h.setRemoteVersion('1.3.0');
        h.fire('checkUpdBtn');
        await waitFor(function () { return h.elements.updBanner.style.display !== 'none' && h.elements.updVer.textContent === '1.3.0'; }, 'баннер 1.3.0');
        h.fire('updBtn');
        await waitFor(function () { return h.elements.status.textContent.indexOf('Обновлено до 1.3.0.') === 0; }, 'финальная 1.3.0 новее 1.3.0b');
        await waitFor(function () { return h.reloadCount() === 3; }, 'перезагрузка после финала');
        assert.strictEqual(JSON.parse(fs.readFileSync(filePath(h.root, 'version.json'), 'utf8')).version, '1.3.0');
    } finally {
        h.cleanup();
    }
}

async function testPrereleaseRejectsOlderAndInvalid() {
    const older = await createHarness({ remoteVersion: '1.3.0a', currentVersion: '1.3.0b' });
    try {
        await new Promise(function (resolve) { setTimeout(resolve, 80); });
        older.fire('checkUpdBtn');
        await waitFor(function () { return older.elements.status.textContent === 'В канале Stable последняя версия 1.3.0a, у вас установлена более новая сборка 1.3.0b — обновление не требуется.'; }, 'старая тестовая версия не предлагается');
        assert.strictEqual(older.elements.updBanner.style.display, 'none');
    } finally {
        older.cleanup();
    }

    const invalid = await createHarness({ remoteVersion: '1.3.0aa', currentVersion: '1.2.5' });
    try {
        await new Promise(function (resolve) { setTimeout(resolve, 80); });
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
    const big = await createHarness({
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
        await waitFor(function () { return big.elements.updNotesOverlay.style.display === 'none'; }, 'Окно закрывается кнопкой');
    } finally {
        big.cleanup();
    }

    // Внутри одной номерной базы: только notes текущей тестовой сборки.
    const sameVersion = /a$/.test(target) ? target.replace(/a$/, 'b') : target;
    const numericBase = sameVersion.replace(/[a-z]$/, '');
    const same = await createHarness({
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

    const fresh = await createHarness({ remoteVersion: target, currentVersion: target });
    try {
        await new Promise(function (resolve) { setTimeout(resolve, 80); });
        assert.strictEqual(fresh.elements.updNotesOverlay.style.display, 'none', 'При первом запуске окно не показывается');
    } finally {
        fresh.cleanup();
    }
}

async function testAtomFallback() {
    const longSha = 'f'.repeat(64);
    const h = await createHarness({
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
    const h = await createHarness({
        currentVersion: '1.3.1',
        remoteVersion: '1.3.1',
        branchVersions: { main: '1.3.1', beta: '1.3.2a' },
        betaCommitSha: betaSha
    });
    try {
        await new Promise(function (resolve) { setTimeout(resolve, 80); });
        assert.strictEqual(h.elements.updateChannel.value, 'main', 'Стабильная версия по умолчанию на Stable');
        assert.strictEqual(h.elements.updBanner.style.display, 'none', 'Stable не видит буквенную версию из beta');

        h.setSelect('updateChannel', 'beta');
        await waitFor(function () { return h.elements.updBanner.style.display !== 'none'; }, 'предложение beta-версии');
        assert.strictEqual(h.elements.updVer.textContent, '1.3.2a');
        assert(h.requests.some(function (u) { return u.indexOf(apiBase + '/commits/beta') === 0; }), 'Проверяется ветка beta');
        assert(h.requests.some(function (u) { return u.indexOf(rawRoot + '/' + betaSha + '/version.json') === 0; }), 'version.json скачивается из SHA ветки beta');

        h.setSelect('updateChannel', 'main');
        await waitFor(function () { return h.elements.status.textContent === 'У вас актуальная версия 1.3.1.'; }, 'возврат на Stable');
        assert.strictEqual(h.elements.updBanner.style.display, 'none');
    } finally {
        h.cleanup();
    }

    const betaNewer = await createHarness({
        currentVersion: '1.3.2a',
        branchVersions: { main: '1.3.1', beta: '1.3.2a' },
        storageSeed: { 'dupcheck.updateChannel': 'beta' }
    });
    try {
        await new Promise(function (resolve) { setTimeout(resolve, 80); });
        betaNewer.setSelect('updateChannel', 'main');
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
    const h = await createHarness({
        currentVersion: '1.4.0b',
        branchVersions: { main: '1.3.3', beta: '1.4.0b' },
        commitSha: mainSha,
        betaCommitSha: betaSha,
        nodeMode: 'cep_node',
        storageSeed: { 'dupcheck.updateChannel': 'beta' }
    });
    try {
        await new Promise(function (resolve) { setTimeout(resolve, 80); });
        assert.strictEqual(h.elements.updateChannel.value, 'beta');
        h.fire('stableRollbackBtn');
        await waitFor(function () { return h.reloadCount() === 1; }, 'перезагрузка после возврата на стабильную');

        assert.strictEqual(JSON.parse(fs.readFileSync(filePath(h.root, 'version.json'), 'utf8')).version, '1.3.3', 'На диск установлена числовая 1.3.3 из main');
        await waitFor(function () { return h.elements.updateChannel.value === 'main'; }, 'Канал переключён на Stable');
        assert.strictEqual(h.elements.status.textContent.indexOf('Установлена стабильная версия 1.3.3.'), 0, 'Понятный статус стабильного возврата');
        assert.strictEqual(JSON.parse(fs.readFileSync(filePath(path.join(h.root, '_backup'), 'version.json'), 'utf8')).version, '1.4.0b', 'Прежняя тестовая версия сохранена в _backup');
        assert(h.requests.some(function (u) { return u.indexOf(apiBase + '/commits/main') === 0; }), 'Запрошена именно ветка main, а не beta');
        assert(h.requests.some(function (u) { return u.indexOf(rawRoot + '/' + mainSha + '/version.json') === 0; }), 'version.json скачан из точного SHA ветки main');
        assert(h.engineReloads.length >= 1, 'После стабильного возврата выполнена перезагрузка движка');
    } finally {
        h.cleanup();
    }

    // Защита: если в main вдруг попала версия с буквой, возврат отменяется.
    const dirty = await createHarness({
        currentVersion: '1.4.0b',
        branchVersions: { main: '1.3.4a', beta: '1.4.0b' },
        storageSeed: { 'dupcheck.updateChannel': 'beta' }
    });
    try {
        await new Promise(function (resolve) { setTimeout(resolve, 80); });
        dirty.fire('stableRollbackBtn');
        await waitFor(function () { return dirty.elements.status.textContent.indexOf('числовая версия без букв') !== -1; }, 'отказ от буквенной версии в main');
        assert.strictEqual(JSON.parse(fs.readFileSync(filePath(dirty.root, 'version.json'), 'utf8')).version, '1.4.0b');
        assert.strictEqual(dirty.reloadCount(), 0, 'Без перезагрузки при отмене');
    } finally {
        dirty.cleanup();
    }

    // Если уже стоит та же числовая версия — просто переключаем канал без переустановки.
    const same = await createHarness({
        currentVersion: '1.3.3',
        branchVersions: { main: '1.3.3', beta: '1.4.0b' },
        storageSeed: { 'dupcheck.updateChannel': 'beta' }
    });
    try {
        await new Promise(function (resolve) { setTimeout(resolve, 80); });
        same.fire('stableRollbackBtn');
        await waitFor(function () { return same.elements.updateChannel.value === 'main'; }, 'переключение канала при совпадающей версии');
        assert(same.elements.status.textContent.indexOf('У вас уже установлена стабильная версия 1.3.3') !== -1, same.elements.status.textContent);
        assert.strictEqual(same.reloadCount(), 0);
    } finally {
        same.cleanup();
    }
}

async function testHardReloadRetriesOnStaleEngine() {
    const h = await createHarness({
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
        assert(html.indexOf('src="ui-bundle.js') === -1, 'index.html не ссылается напрямую на ui-bundle.js — его загружает проверенный мост');
        assert(html.includes('http-equiv="Cache-Control"'), 'В index.html отключён кэш CEF через meta-тег');
        assert.deepStrictEqual(manifest.files, [
            'CSXS/manifest.xml', 'index.html', 'main.js', 'CSInterface.js', 'jsx/dupcheck.jsxbin', 'version.json'
        ], 'version.json.files строго равен прежним 6 файлам — совместимость со старыми апдейтерами');
        const bridgeMain = fs.readFileSync(path.join(project, 'main.js'), 'utf8');
        assert(bridgeMain.includes('ensureAssetsReady'), 'main.js содержит мост проверки и авто-докачки assets');
        assert(manifest.assets && manifest.assets['ui-bundle.js'], 'version.json.assets содержит SHA-256 ui-bundle.js');
        const crypto = require('crypto');
        const diskUiSha = crypto.createHash('sha256').update(fs.readFileSync(path.join(project, 'ui-bundle.js'))).digest('hex');
        assert.strictEqual(diskUiSha, manifest.assets['ui-bundle.js'], 'Локальный ui-bundle.js совпадает с хешем в version.json');
    } finally {
        h.cleanup();
    }
}

async function testAssetAutoDownloadWhenMissing() {
    const crypto = require('crypto');
    const expectedSha = crypto.createHash('sha256').update(fs.readFileSync(path.join(project, 'ui-bundle.js'))).digest('hex');
    // Старый апдейтер поставил новый main.js + version.json (6 файлов), но ui-bundle.js на диске нет.
    const h = await createHarness({
        currentVersion: manifest.version,
        remoteVersion: manifest.version,
        omitLocalAssets: true
    });
    try {
        await waitFor(function () { return fs.existsSync(filePath(h.root, 'ui-bundle.js')); }, 'ui-bundle.js докачан на диск');
        await waitFor(function () { return h.elements.status && h.elements.ver.textContent === 'v' + manifest.version; }, 'React UI смонтирован после докачки');
        const diskHash = crypto.createHash('sha256').update(fs.readFileSync(filePath(h.root, 'ui-bundle.js'))).digest('hex');
        assert.strictEqual(diskHash, expectedSha, 'Докачанный ui-bundle.js прошёл проверку SHA-256');
        const shaMatch = h.requests.find(function (u) { return u.indexOf('/ui-bundle.js') !== -1; });
        assert(shaMatch && new RegExp(rawRoot + '/[0-9a-f]{40}/ui-bundle\\.js').test(shaMatch), 'ui-bundle.js запрошен по полному SHA коммита: ' + shaMatch);
    } finally {
        h.cleanup();
    }
}

async function testAssetDownloadFailureAndRetry() {
    const crypto = require('crypto');
    const expectedSha = crypto.createHash('sha256').update(fs.readFileSync(path.join(project, 'ui-bundle.js'))).digest('hex');
    const h = await createHarness({
        currentVersion: manifest.version,
        remoteVersion: manifest.version,
        omitLocalAssets: true,
        failAssetRequests: 1,
        deferUiWait: true
    });
    try {
        await waitFor(function () { return h.document.getElementById('assetRetryBtn'); }, 'кнопка повтора после сбоя сети');
        assert.strictEqual(fs.existsSync(filePath(h.root, 'ui-bundle.js')), false, 'Битый/недокачанный файл не записан в папку панели');
        h.fire('assetRetryBtn');
        await waitFor(function () { return h.document.getElementById('status') && h.document.getElementById('updateChannel'); }, 'UI загрузился после нажатия «Повторить загрузку»');
        const diskHash = crypto.createHash('sha256').update(fs.readFileSync(filePath(h.root, 'ui-bundle.js'))).digest('hex');
        assert.strictEqual(diskHash, expectedSha, 'После повтора файл соответствует SHA-256');
    } finally {
        h.cleanup();
    }
}

async function testStartupEngineSelfHeal() {
    const h = await createHarness({
        remoteVersion: '1.3.3',
        currentVersion: '1.3.3',
        engineVersion: '1.3.2',
        storageSeed: { 'dupcheck.updateChannel': 'main' }
    });
    try {
        await waitFor(function () { return h.engineReloads.length >= 1 && h.elements.ver.textContent === 'v1.3.3'; }, 'автоматическая догрузка движка при старте');
        assert.strictEqual(h.elements.ver.textContent, 'v1.3.3', 'После догрузки в шапке версия с диска');
        assert.strictEqual(h.reloadCount(), 0, 'Самолечение движка при старте не требует перезагрузки окна');
    } finally {
        h.cleanup();
    }
}

const steps = [
    testSuccessAndRollback, testDownloadFailure, testInstallFailure, testPrereleaseSequence,
    testPrereleaseRejectsOlderAndInvalid, testUpdateNotesWindow, testAtomFallback, testChannelSwitch,
    testHardReloadRetriesOnStaleEngine, testStartupEngineSelfHeal, testStableRollbackToMain,
    testAssetAutoDownloadWhenMissing, testAssetDownloadFailureAndRetry
];
(async function () {
    const watchdog = setTimeout(function () {
        console.error('WATCHDOG: общий таймаут теста обновлений');
        process.exit(2);
    }, 45000);
    for (const step of steps) {
        const name = step.name;

        await step();

    }
    clearTimeout(watchdog);
    console.log('OK: jsdom + React UI — SHA-пакет (6 файлов ядра + assets с SHA-256 и авто-докачкой), каналы, обновление, откат, стабильный возврат, перезагрузка движка и окно новостей.');
    process.exit(0);
})().catch(function (error) {
    console.error(error.stack || error);
    process.exit(1);
});
