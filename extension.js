'use strict';

const vscode = require('vscode');
const android = require('./src/android');
const { createLogs } = require('./src/app-logs');
const { lastLaunches } = require('./src/last-launch');
const { diagnose } = require('./src/diagnostics');
const { runCommand } = require('./src/process');
const { createSidebar } = require('./src/sidebar');
const { cancelBuild, isBuilding, onBuildChange } = require('./src/build-progress');
const { runProjectOnSimulator } = require('./src/ios/runner');
const { selectContainer, selectWorkspaceFolder } = require('./src/ios/project');
const { selectSimulator } = require('./src/ios/simulator');
const { selectScheme } = require('./src/ios/xcode');

function activate(context) {
    const output = vscode.window.createOutputChannel('Furthurr Mobile Launch');
    const logs = createLogs(output, { onChange: () => sidebar.refresh() });
    const targets = new Map();
    const history = lastLaunches(context.workspaceState);
    let busy = false;
    let status = '';
    const drafts = new Map();
    const activeFolder = () => (vscode.window.activeTextEditor
        && vscode.workspace.getWorkspaceFolder(vscode.window.activeTextEditor.document.uri))
        || vscode.workspace.workspaceFolders?.[0];
    const draftKey = (folder, platform) => `${platform}:${folder.uri.toString()}`;
    const draftFor = (folder, platform) => drafts.get(draftKey(folder, platform)) || {};

    const sidebar = createSidebar(() => {
        const folder = activeFolder();
        const previous = folder && history.get(folder);
        const allowed = vscode.workspace.isTrusted && !vscode.env.remoteName;
        const fields = {};
        if (folder) for (const platform of ['Android', 'iOS']) {
            const draft = draftFor(folder, platform);
            fields[platform] = {
                device: draft.deviceLabel,
                configuration: draft.variant || draft.scheme
            };
        }
        return {
            folder: folder?.name, fields, allowed, ready: Boolean(allowed && folder), ios: process.platform === 'darwin',
            busy, building: isBuilding(), logging: logs.isActive(), repeat: Boolean(previous),
            status: isBuilding() ? 'Compilando…' : busy ? 'Operación en curso…' : status
        };
    }, (action, platform) => {
        switch (action) {
        case 'cancel': return cancelBuild();
        case 'output': return output.show(true);
        case 'stop': return logs.stop();
        case 'repeat': return vscode.commands.executeCommand('furthurrMobile.repeatSidebar');
        case 'diagnose': return vscode.commands.executeCommand('furthurrMobile.diagnose');
        case 'device':
        case 'configuration':
        case 'launch': return vscode.commands.executeCommand('furthurrMobile.sidebarAction', action, platform);
        }
    });
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider('furthurrMobile.sidebar', sidebar),
        vscode.window.onDidChangeActiveTextEditor(sidebar.refresh),
        vscode.workspace.onDidChangeWorkspaceFolders(sidebar.refresh),
        vscode.workspace.onDidGrantWorkspaceTrust(sidebar.refresh),
        onBuildChange(sidebar.refresh)
    );

    function register(id, platform, action) {
        context.subscriptions.push(vscode.commands.registerCommand(id, async (...args) => {
            if (!vscode.workspace.isTrusted || vscode.env.remoteName) {
                return vscode.window.showWarningMessage('Abre el proyecto en un workspace local y de confianza.');
            }
            if (platform === 'iOS' && process.platform !== 'darwin') {
                return vscode.window.showWarningMessage('iOS requiere macOS con Xcode.');
            }
            if (busy) {
                return vscode.window.showInformationMessage('Ya hay una operación de Furthurr en curso.');
            }
            busy = true;
            sidebar.refresh();
            try {
                return await action(...args);
            } catch (error) {
                if (error instanceof vscode.CancellationError) {
                    status = 'Operación cancelada.';
                    return;
                }
                status = 'No se completó la operación. Consulta Salida.';
                output.appendLine(`\nERROR: ${error.message}`);
                output.show(true);
                vscode.window.showErrorMessage(`Furthurr ${platform}: ${error.message.split('\n')[0]}`);
            } finally {
                busy = false;
                sidebar.refresh();
            }
        }));
    }

    async function capture(target) {
        try {
            await logs.start(target);
        } catch (error) {
            output.appendLine(`\nNo se pudieron iniciar los logs: ${error.message}`);
            output.show(true);
        }
    }

    context.subscriptions.push(logs, output);
    register('furthurrAndroid.selectEmulator', 'Android', () => android.selectEmulator());
    async function launch(platform, previous, folder) {
        if (platform === 'iOS' && process.platform !== 'darwin') {
            return vscode.window.showWarningMessage('iOS requiere macOS con Xcode.');
        }
        logs.stop();
        let target;
        let result;
        if (platform === 'Android') {
            result = await android.launch(output, previous, folder);
            target = result;
        } else {
            result = await runProjectOnSimulator(context, output, previous, folder);
            const { app, simulator } = result;
            target = { platform, app: app.bundleIdentifier, executable: app.executable, udid: simulator.udid };
        }
        targets.set(platform, target);
        drafts.set(draftKey(result.folder, platform), {
            ...result.selection,
            deviceLabel: platform === 'Android' ? result.deviceLabel : `${result.simulator.name} · ${result.simulator.runtimeLabel}`
        });
        status = 'App instalada y abierta.';
        await capture(target);
        try {
            await history.save(result.folder, platform, result.selection);
        } catch (error) {
            output.appendLine(`No se pudo guardar el último lanzamiento: ${error.message}`);
        }
    }

    register('furthurrAndroid.launch', 'Android', () => launch('Android'));
    register('furthurrIos.selectSimulator', 'iOS', () => selectSimulator());
    register('furthurrIos.selectScheme', 'iOS', async () => {
        const folder = await selectWorkspaceFolder();
        return selectScheme(await selectContainer(folder), folder);
    });
    register('furthurrIos.launch', 'iOS', () => launch('iOS'));
    register('furthurrMobile.repeatSidebar', 'Mobile', async () => {
        const folder = activeFolder();
        const previous = folder && history.get(folder);
        if (previous) await launch(previous.platform, previous.selection, folder);
    });
    register('furthurrMobile.sidebarAction', 'Mobile', async (action, platform) => {
        if (platform !== 'Android' && (platform !== 'iOS' || process.platform !== 'darwin')) return;
        const folder = activeFolder();
        if (!folder) return;
        const draft = draftFor(folder, platform);
        if (action === 'launch') return launch(platform, draft, folder);
        let patch;
        if (action === 'device') {
            if (platform === 'Android') {
                const avd = await android.selectEmulator(android.tools(folder));
                patch = { avdId: avd.id, deviceLabel: avd.label };
            } else {
                const simulator = await selectSimulator();
                patch = { udid: simulator.udid, deviceLabel: `${simulator.name} · ${simulator.runtimeLabel}` };
            }
        } else if (action === 'configuration') {
            if (platform === 'Android') {
                const { project, moduleName, variant } = await android.selectBuild(output, undefined, folder);
                patch = { project, moduleName, variant };
            } else {
                const container = await selectContainer(folder);
                const scheme = await selectScheme(container, folder);
                patch = { container, scheme };
            }
        }
        if (patch) drafts.set(draftKey(folder, platform), { ...draft, ...patch });
    });
    register('furthurrMobile.diagnose', 'Mobile', async () => {
        const folder = vscode.workspace.workspaceFolders?.length ? await selectWorkspaceFolder() : undefined;
        output.appendLine('\n--- Diagnóstico del entorno · Furthurr ---');
        output.show(true);
        const report = await diagnose({
            platform: process.platform, javaHome: process.env.JAVA_HOME,
            resolveAndroid: () => android.tools(folder), run: runCommand
        });
        for (const { name, ok, detail } of report) {
            output.appendLine(`[${ok ? 'OK' : 'REVISAR'}] ${name}: ${detail}`);
        }
        output.appendLine(report.length
            ? `${report.filter(({ ok }) => ok).length}/${report.length} comprobaciones correctas. No se compiló ni instaló nada.`
            : 'No hay plataformas compatibles para comprobar en este equipo.');
    });
    register('furthurrMobile.runAgain', 'Mobile', async () => {
        const folders = (vscode.workspace.workspaceFolders || []).filter((folder) => history.get(folder));
        if (!folders.length) return vscode.window.showInformationMessage('Ejecuta primero un proyecto con Furthurr Android o Furthurr iOS.');
        const folder = folders.length === 1 ? folders[0] : (await vscode.window.showQuickPick(
            folders.map((folder) => ({ label: folder.name, description: history.get(folder).platform, folder })),
            { title: 'Selecciona el proyecto que quieres ejecutar de nuevo' }
        ))?.folder;
        if (!folder) return;
        const previous = history.get(folder);
        await launch(previous.platform, previous.selection, folder);
    });
    register('furthurrMobile.showLogs', 'Mobile', async () => {
        const available = [...targets.values()];
        if (!available.length) {
            return vscode.window.showInformationMessage('Primero ejecuta una app con Furthurr en esta ventana.');
        }
        const selected = available.length === 1 ? { target: available[0] } : await vscode.window.showQuickPick(
            available.map((target) => ({ label: target.platform, description: target.app, target })),
            { title: 'Selecciona la app cuyos logs quieres ver' }
        );
        if (selected) await logs.start(selected.target);
    });
    context.subscriptions.push(vscode.commands.registerCommand('furthurrMobile.stopLogs', () => logs.stop()));

    for (const [platform, id] of [['Android', 'furthurrAndroid'], ['iOS', 'furthurrIos']]) {
        if (platform === 'iOS' && process.platform !== 'darwin') continue;
        const item = vscode.window.createStatusBarItem(`${id}.launcher`, vscode.StatusBarAlignment.Left, 100);
        item.name = `Furthurr ${platform} Launch`;
        item.text = `$(rocket) Furthurr ${platform}`;
        item.tooltip = `Seleccionar destino, compilar, instalar y ejecutar la app en ${platform}`;
        item.command = `${id}.launch`;
        item.accessibilityInformation = { label: item.tooltip, role: 'button' };
        if (!vscode.env.remoteName && vscode.workspace.workspaceFolders?.length) item.show();
        context.subscriptions.push(item);
    }
    const repeat = vscode.window.createStatusBarItem('furthurrMobile.runAgain', vscode.StatusBarAlignment.Left, 99);
    repeat.name = 'Furthurr: Ejecutar de nuevo';
    repeat.text = '$(rerun) Ejecutar de nuevo';
    repeat.tooltip = 'Furthurr: repetir el último lanzamiento del proyecto';
    repeat.command = 'furthurrMobile.runAgain';
    if (!vscode.env.remoteName && vscode.workspace.workspaceFolders?.length) repeat.show();
    context.subscriptions.push(repeat);
}

module.exports = { activate };
