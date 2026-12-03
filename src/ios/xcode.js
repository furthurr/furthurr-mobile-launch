'use strict';

const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { runCommand } = require('../process');

function containerArguments(container) {
    return [container.kind === 'workspace' ? '-workspace' : '-project', container.path];
}

function buildArguments(container, scheme, configuration, simulator, derivedDataPath) {
    return [
        ...containerArguments(container),
        '-scheme', scheme,
        '-configuration', configuration,
        '-destination', `platform=iOS Simulator,id=${simulator.udid}`,
        '-derivedDataPath', derivedDataPath
    ];
}

async function verifyXcode() {
    await runCommand('xcodebuild', ['-version']);
}

async function listSchemes(container) {
    const { stdout } = await runCommand('xcodebuild', [...containerArguments(container), '-list', '-json']);

    try {
        const parsed = JSON.parse(stdout);
        const result = parsed.workspace || parsed.project || parsed;
        const schemes = Array.isArray(result.schemes) ? result.schemes : [];
        return schemes.filter((scheme) => typeof scheme === 'string' && scheme.trim()).sort((left, right) => left.localeCompare(right));
    } catch (error) {
        throw new Error(`No se pudo interpretar la lista de schemes de Xcode: ${error.message}`);
    }
}

async function selectScheme(container, workspaceFolder) {
    const schemes = await listSchemes(container);
    if (schemes.length === 0) {
        throw new Error('No se encontraron schemes compartidos. Marca el scheme de la app como Shared en Xcode.');
    }

    const configuredScheme = String(
        vscode.workspace.getConfiguration('furthurrIos', workspaceFolder.uri).get('scheme', '')
    ).trim();
    if (configuredScheme) {
        if (!schemes.includes(configuredScheme)) {
            throw new Error(`El scheme configurado no existe o no está compartido: ${configuredScheme}`);
        }
        return configuredScheme;
    }

    if (schemes.length === 1) {
        return schemes[0];
    }

    const selected = await vscode.window.showQuickPick(schemes, {
        title: 'Selecciona el scheme de Xcode',
        placeHolder: 'Scheme'
    });

    if (!selected) {
        throw new vscode.CancellationError();
    }

    return selected;
}

function getBuildConfiguration(workspaceFolder) {
    const configuration = String(
        vscode.workspace.getConfiguration('furthurrIos', workspaceFolder.uri).get('configuration', 'Debug')
    ).trim();
    if (!configuration) {
        throw new Error('furthurrIos.configuration no puede estar vacío.');
    }
    return configuration;
}

async function buildProject({ container, scheme, configuration, simulator, derivedDataPath, output, signal }) {
    return runCommand(
        'xcodebuild',
        [...buildArguments(container, scheme, configuration, simulator, derivedDataPath), 'build'],
        { onStdout: output, onStderr: output, signal }
    );
}

function selectApplicationBuildSetting(rawBuildSettings) {
    const entries = Array.isArray(rawBuildSettings) ? rawBuildSettings : [rawBuildSettings];
    const candidates = entries
        .map((entry) => entry.buildSettings || entry)
        .filter((settings) => settings && typeof settings === 'object')
        .map((settings) => ({
            settings,
            appPath: settings.TARGET_BUILD_DIR && settings.WRAPPER_NAME
                ? path.join(settings.TARGET_BUILD_DIR, settings.WRAPPER_NAME)
                : undefined
        }))
        .filter(({ settings, appPath }) => appPath && (settings.WRAPPER_EXTENSION === 'app' || appPath.endsWith('.app')))
        .sort((left, right) => {
            const leftIsApplication = left.settings.PRODUCT_TYPE === 'com.apple.product-type.application';
            const rightIsApplication = right.settings.PRODUCT_TYPE === 'com.apple.product-type.application';
            return Number(rightIsApplication) - Number(leftIsApplication);
        });

    const product = candidates.find(({ appPath }) => fs.existsSync(appPath));
    if (!product) {
        const paths = candidates.map(({ appPath }) => appPath).join(', ') || 'ninguna ruta de producto .app';
        throw new Error(`No se encontró la app compilada para el simulador. Xcode informó: ${paths}`);
    }

    const bundleIdentifier = String(product.settings.PRODUCT_BUNDLE_IDENTIFIER || '').trim();
    if (!bundleIdentifier || bundleIdentifier.includes('$(')) {
        throw new Error('No se pudo resolver PRODUCT_BUNDLE_IDENTIFIER de la app compilada.');
    }

    return {
        appPath: product.appPath,
        bundleIdentifier,
        executable: product.settings.EXECUTABLE_NAME || path.basename(product.appPath, '.app')
    };
}

async function getAppProduct({ container, scheme, configuration, simulator, derivedDataPath }) {
    const { stdout } = await runCommand('xcodebuild', [
        ...buildArguments(container, scheme, configuration, simulator, derivedDataPath),
        '-showBuildSettings',
        '-json'
    ]);

    try {
        return selectApplicationBuildSetting(JSON.parse(stdout));
    } catch (error) {
        if (error.message.startsWith('No se ')) {
            throw error;
        }
        throw new Error(`No se pudo interpretar los ajustes de compilación de Xcode: ${error.message}`);
    }
}

module.exports = {
    buildProject,
    getAppProduct,
    getBuildConfiguration,
    listSchemes,
    selectApplicationBuildSetting,
    selectScheme,
    verifyXcode
};
