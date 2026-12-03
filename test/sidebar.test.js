'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSidebar } = require('../src/sidebar');
const manifest = require('../package.json');

test('el cohete registra el panel y la vista refleja el estado del host', () => {
    assert.equal(manifest.contributes.viewsContainers.activitybar[0].id, 'furthurrMobile');
    assert.equal(manifest.contributes.views.furthurrMobile[0].type, 'webview');
    let receive;
    let dispose;
    let state = { building: false };
    const sent = [];
    const actions = [];
    const sidebar = createSidebar(() => state, (...args) => actions.push(args));
    const webview = {
        onDidReceiveMessage(handler) { receive = handler; return { dispose() {} }; },
        postMessage(message) { sent.push(message); }
    };
    sidebar.resolveWebviewView({ webview, onDidDispose(handler) { dispose = handler; } });
    assert.match(webview.html, /default-src 'none'/);
    assert.match(webview.html, /Cancelar compilación/);
    receive({ action: 'ready' });
    state = { building: true };
    sidebar.refresh();
    receive({ action: 'cancel', platform: 'Android' });
    receive({ action: 'launch', platform: 'iOS' });
    receive({ action: 'launch', platform: 'otro' });
    dispose();
    sidebar.refresh();
    assert.deepEqual(sent, [{ building: false }, { building: true }]);
    assert.deepEqual(actions, [['cancel', 'Android'], ['launch', 'iOS']]);
});
