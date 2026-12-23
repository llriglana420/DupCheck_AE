// Минимальный CSInterface (часть официальной библиотеки Adobe, MIT-лицензия).
// Реализовано только то, что нужно панели: evalScript и версия хоста.
function CSInterface() {}
CSInterface.prototype.evalScript = function (script, callback) {
    if (callback === undefined) callback = function () {};
    try {
        if (window.__adobe_cep__ && window.__adobe_cep__.evalScript) {
            window.__adobe_cep__.evalScript(script, callback);
        } else {
            callback('__ERR__CEP_NOT_AVAILABLE__');
        }
    } catch (e) {
        callback('__ERR__' + e);
    }
};
CSInterface.prototype.getHostEnvironment = function () {
    try {
        if (window.__adobe_cep__ && window.__adobe_cep__.getHostEnvironment) {
            return JSON.parse(window.__adobe_cep__.getHostEnvironment());
        }
    } catch (e) {}
    return null;
};
CSInterface.prototype.getSystemPath = function (pathType) {
    try {
        if (window.__adobe_cep__ && window.__adobe_cep__.getSystemPath) {
            return window.__adobe_cep__.getSystemPath(pathType);
        }
    } catch (e) {}
    return null;
};
