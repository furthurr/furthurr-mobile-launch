'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { buildWithProgress } = require('../build-progress');
const { selectContainer, selectWorkspaceFolder } = require('./project');
const {
    bootSimulator,
    installApp,
    launchApp,
    openSimulatorApp,
    selectSimulator
} = require('./simulator');
const {
    buildProject,
    getAppProduct,
    getBuildConfiguration,
    selectScheme,
    verifyXcode
} = require('./xcode');

function appendLine(output, text = '') {
    output.appendLine(text);
}

function resolveDerivedDataPath(context, workspaceFolder, container) {
    const configuredPath = String(
        vscode.workspace.getConfiguration('furthurrIos', workspaceFolder.uri).get('derivedDataPath', '')
    ).trim();

    const derivedDataPath = configuredPath
        ? (path.isAbsolute(configuredPath)
            ? configuredPath
            : path.resolve(workspaceFolder.uri.fsPath, configuredPath))
        : path.join(
            context.globalStorageUri.fsPath,
            'DerivedData',
            crypto.createHash('sha256').update(container.path).digest('hex').slice(0, 16)
        );

    fs.mkdirSync(derivedDataPath, { recursive: true });
    return derivedDataPath;
}

function assertMacOS() {
    if (process.platform !== 'darwin') {
        throw new Error('Furthurr Mobile Launch solo puede ejecutar proyectos iOS en macOS.');
    }
}

function getOpenSimulatorPreference(workspaceFolder) {
    return vscode.workspace.getConfiguration('furthurrIos', workspaceFolder.uri).get('openSimulator', true);
}

async function runProjectOnSimulator(context, output, previous, workspaceFolder = undefined) {
    assertMacOS();
    output.clear();
    output.show(true);
    appendLine(output, 'Furthurr Mobile Launch · iOS');
    appendLine(output, '===================');

    await verifyXcode();
    workspaceFolder ??= await selectWorkspaceFolder();
    const container = previous?.container ?? await selectContainer(workspaceFolder);
    if (!fs.existsSync(container.path)) throw new Error('El proyecto Xcode anterior ya no existe. Abre Furthurr iOS para elegir otro.');
    const scheme = previous?.scheme ?? await selectScheme(container, workspaceFolder);
    const simulator = await selectSimulator(previous?.udid);
    const configuration = previous?.configuration ?? getBuildConfiguration(workspaceFolder);
    const derivedDataPath = resolveDerivedDataPath(context, workspaceFolder, container);
    const appendOutput = (text) => output.append(text);

    appendLine(output, `Proyecto: ${container.path}`);
    appendLine(output, `Scheme: ${scheme}`);
    appendLine(output, `Configuración: ${configuration}`);
    appendLine(output, `Simulador: ${simulator.name} (${simulator.udid})`);
    appendLine(output);

    appendLine(output, 'Iniciando simulador...');
    await bootSimulator(simulator, appendOutput);

    if (getOpenSimulatorPreference(workspaceFolder)) {
        try {
            await openSimulatorApp();
        } catch (error) {
            appendLine(output, `No se pudo abrir la app Simulator: ${error.message}`);
        }
    }

    appendLine(output, 'Compilando proyecto Xcode...');
    await buildWithProgress('iOS', output, (signal) => buildProject({
        container,
        scheme,
        configuration,
        simulator,
        derivedDataPath,
        output: appendOutput,
        signal
    }));

    appendLine(output, 'Resolviendo la app compilada...');
    const app = await getAppProduct({
        container,
        scheme,
        configuration,
        simulator,
        derivedDataPath
    });
    appendLine(output, `App: ${app.appPath}`);
    appendLine(output, `Bundle ID: ${app.bundleIdentifier}`);

    appendLine(output, 'Instalando la app en el simulador...');
    await installApp(simulator, app.appPath, appendOutput);

    appendLine(output, 'Abriendo la app...');
    await launchApp(simulator, app.bundleIdentifier, appendOutput);
    appendLine(output);
    appendLine(output, `Listo. ${app.bundleIdentifier} se instaló y abrió en ${simulator.name}.`);

    return { app, container, scheme, simulator, folder: workspaceFolder,
        selection: { container, scheme, udid: simulator.udid, configuration } };
}

module.exports = {
    resolveDerivedDataPath,
    runProjectOnSimulator
};
