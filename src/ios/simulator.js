'use strict';

const { runCommand } = require('../process');
const vscode = require('vscode');

function formatRuntime(runtimeIdentifier) {
    const runtime = runtimeIdentifier.replace('com.apple.CoreSimulator.SimRuntime.', '');
    return runtime.replace(/-(\d+)/g, '.$1').replace(/^([A-Za-z]+)\./, '$1 ');
}

function parseSimulators(payload) {
    const parsed = JSON.parse(payload);
    const simulators = [];

    for (const [runtime, devices] of Object.entries(parsed.devices || {})) {
        if (!runtime.startsWith('com.apple.CoreSimulator.SimRuntime.iOS-') || !Array.isArray(devices)) {
            continue;
        }

        for (const device of devices) {
            if (device.isAvailable === false || !device.udid || !device.name) {
                continue;
            }

            simulators.push({
                name: device.name,
                udid: device.udid,
                state: device.state || 'Unknown',
                runtime,
                runtimeLabel: formatRuntime(runtime)
            });
        }
    }

    return simulators.sort((left, right) => {
        const stateOrder = Number(right.state === 'Booted') - Number(left.state === 'Booted');
        if (stateOrder !== 0) {
            return stateOrder;
        }
        return `${left.runtimeLabel} ${left.name}`.localeCompare(`${right.runtimeLabel} ${right.name}`);
    });
}

async function listSimulators() {
    const { stdout } = await runCommand('xcrun', ['simctl', 'list', 'devices', 'available', '-j']);
    try {
        return parseSimulators(stdout);
    } catch (error) {
        throw new Error(`No se pudo interpretar la lista de simuladores de Xcode: ${error.message}`);
    }
}

async function selectSimulator(previousUdid) {
    const simulators = await listSimulators();
    if (previousUdid) {
        const previous = simulators.find(({ udid }) => udid === previousUdid);
        if (!previous) throw new Error('El simulador anterior ya no está disponible. Abre Furthurr iOS para elegir otro.');
        return previous;
    }
    if (simulators.length === 0) {
        throw new Error('No hay simuladores iOS disponibles. Instala un runtime de iOS desde Xcode.');
    }

    const selected = await vscode.window.showQuickPick(
        simulators.map((simulator) => ({
            label: simulator.name,
            description: `${simulator.runtimeLabel} · ${simulator.state}`,
            detail: `UDID: ${simulator.udid}`,
            simulator
        })),
        {
            title: 'Selecciona un simulador iOS',
            placeHolder: 'Simulador'
        }
    );

    if (!selected) {
        throw new vscode.CancellationError();
    }

    return selected.simulator;
}

async function bootSimulator(simulator, output) {
    return runCommand('xcrun', ['simctl', 'bootstatus', simulator.udid, '-b'], {
        onStdout: output,
        onStderr: output,
        timeoutMs: 240000
    });
}

async function openSimulatorApp() {
    return runCommand('open', ['-a', 'Simulator']);
}

async function installApp(simulator, appPath, output) {
    return runCommand('xcrun', ['simctl', 'install', simulator.udid, appPath], {
        onStdout: output,
        onStderr: output
    });
}

async function launchApp(simulator, bundleIdentifier, output) {
    return runCommand('xcrun', ['simctl', 'launch', '--terminate-running-process', simulator.udid, bundleIdentifier], {
        onStdout: output,
        onStderr: output
    });
}

module.exports = {
    bootSimulator,
    installApp,
    launchApp,
    listSimulators,
    openSimulatorApp,
    parseSimulators,
    selectSimulator
};
