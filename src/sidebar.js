'use strict';

const { randomBytes } = require('node:crypto');

function sidebarHtml(nonce) {
    return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'">
<style nonce="${nonce}">
body{margin:0;padding:12px;color:var(--vscode-sideBar-foreground,var(--vscode-foreground));font-family:var(--vscode-font-family);line-height:1.45}
button{font:inherit;color:inherit;background:transparent;border:1px solid var(--vscode-widget-border,var(--vscode-panel-border));border-radius:4px;padding:7px 9px;cursor:pointer;text-align:left;min-width:0;overflow-wrap:anywhere}
button:hover{background:var(--vscode-list-hoverBackground)}
button:focus-visible{outline:2px solid var(--vscode-focusBorder);outline-offset:2px}
button:disabled{opacity:.65;cursor:default}
button.primary{background:var(--vscode-button-background);color:var(--vscode-button-foreground)}
button.primary:hover{background:var(--vscode-button-hoverBackground)}
.row{display:flex;flex-wrap:wrap;gap:6px}.row button{flex:1}
.platforms button{text-align:center}.platforms [aria-pressed=true]{border-color:var(--vscode-focusBorder);font-weight:600}
.stack{display:grid;gap:7px;margin-top:14px}.field{display:grid;gap:4px}
section{margin-top:16px;padding-top:10px;border-top:1px solid var(--vscode-panel-border)}
h2{font-size:1em;margin:0 0 7px}.muted{color:var(--vscode-descriptionForeground)}
[hidden]{display:none!important}
</style></head><body>
<div class="row platforms" role="group" aria-label="Plataforma">
<button id="Android" aria-pressed="true" data-platform="Android">Android</button>
<button id="iOS" aria-pressed="false" data-platform="iOS">iOS</button></div>
<p id="folder" class="muted"></p>
<div class="stack">
<div class="field"><span id="deviceLabel">Emulador</span><button id="device" data-action="device" aria-labelledby="deviceLabel device">Elegir…</button></div>
<div class="field"><span id="buildLabel">Variante</span><button id="configuration" data-action="configuration" aria-labelledby="buildLabel configuration">Elegir…</button></div>
<button id="launch" class="primary" data-action="launch">▶ Compilar y ejecutar</button>
<button id="repeat" data-action="repeat">Ejecutar de nuevo</button>
<button id="cancel" data-action="cancel" hidden>Cancelar compilación</button>
</div>
<p id="status" role="status"></p>
<section><h2>Logs de la app</h2><div class="row">
<button data-action="output">Ver salida</button><button id="stop" data-action="stop">Detener logs</button>
</div></section>
<section><button id="diagnose" data-action="diagnose">Diagnosticar entorno</button></section>
<script nonce="${nonce}">
const api=acquireVsCodeApi();
const get=(id)=>document.getElementById(id);
let platform=api.getState()?.platform || 'Android';
let state={};
function render(){
 if(platform==='iOS'&&!state.ios) platform='Android';
 const fields=state.fields?.[platform]||{};
 get('iOS').hidden=!state.ios;
 for(const p of ['Android','iOS']) get(p).setAttribute('aria-pressed',String(platform===p));
 get('folder').textContent=state.folder||'Abre una carpeta local de confianza.';
 get('deviceLabel').textContent=platform==='Android'?'Emulador':'Simulador';
 get('buildLabel').textContent=platform==='Android'?'Variante':'Scheme';
 get('device').textContent=fields.device||'Elegir…';
 get('configuration').textContent=fields.configuration||'Elegir…';
 for(const id of ['device','configuration','launch']) get(id).disabled=!state.ready||state.busy;
 get('repeat').disabled=!state.ready||state.busy||!state.repeat;
 get('diagnose').disabled=!state.allowed||state.busy;
 get('cancel').hidden=!state.building;
 get('stop').disabled=!state.logging;
 get('status').textContent=state.status||'';
}
document.addEventListener('click',(event)=>{
 const button=event.target.closest('button');
 if(!button||button.disabled)return;
 if(button.dataset.platform){
  platform=button.dataset.platform;api.setState({platform});render();
 }else if(button.dataset.action) api.postMessage({action:button.dataset.action,platform});
});
window.addEventListener('message',(event)=>{state=event.data;render();});
api.postMessage({action:'ready'});
</script></body></html>`;
}

function createSidebar(snapshot, dispatch) {
    let webview;
    const refresh = () => { if (webview) void webview.postMessage(snapshot()); };
    return {
        refresh,
        resolveWebviewView(view) {
            const page = view.webview;
            webview = page;
            page.options = { enableScripts: true, localResourceRoots: [] };
            const messages = page.onDidReceiveMessage((message) => {
                if (message?.action === 'ready') refresh();
                else if (['Android', 'iOS'].includes(message?.platform)) dispatch(message.action, message.platform);
            });
            view.onDidDispose(() => {
                messages.dispose();
                if (webview === page) webview = undefined;
            });
            page.html = sidebarHtml(randomBytes(18).toString('hex'));
        }
    };
}

module.exports = { createSidebar, sidebarHtml };
