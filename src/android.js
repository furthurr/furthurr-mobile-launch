'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const vscode = require('vscode');
const { runCommand } = require('./process');
const { buildWithProgress } = require('./build-progress');
const { findProjects, parseVariants, findApk, avdDisplayName } = require('./android-project');
const { selectWorkspaceFolder } = require('./ios/project');

function tools(folder) {
    if (!['darwin', 'linux'].includes(process.platform)) {
        throw new Error('Android está disponible por ahora en macOS y Linux.');
    }
    const sdk = vscode.workspace.getConfiguration('furthurrAndroid', folder?.uri).get('sdkPath', '').trim();
    const terminal = vscode.workspace.getConfiguration('terminal.integrated', folder?.uri)
        .get(`env.${process.platform === 'darwin' ? 'osx' : 'linux'}`) || {};
    const executable = (file) => {
        try { fs.accessSync(file, fs.constants.X_OK); return true; } catch { return false; }
    };
    const roots = sdk ? [sdk] : [
        process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, terminal.ANDROID_HOME, terminal.ANDROID_SDK_ROOT,
        ...['Library/Android/sdk', 'Android/Sdk', 'Developer/android'].map((dir) => path.join(os.homedir(), dir))
    ];
    for (const root of roots.filter(Boolean)) {
        if (!path.isAbsolute(root)) continue;
        const emulator = path.join(root, 'emulator', 'emulator');
        const adb = path.join(root, 'platform-tools', 'adb');
        if (!executable(emulator) || !executable(adb)) continue;
        const buildTools = path.join(root, 'build-tools');
        const versions = fs.existsSync(buildTools)
            ? fs.readdirSync(buildTools).sort((a, b) => b.localeCompare(a, undefined, { numeric: true })) : [];
        const aapt = versions.flatMap((version) => ['aapt', 'aapt2'].map((bin) => path.join(buildTools, version, bin)))
            .find(executable);
        return { root, emulator, adb, aapt };
    }
    throw new Error('No se encontró el SDK con Emulator y Platform-Tools. Configura furthurrAndroid.sdkPath o ANDROID_HOME.');
}

async function pick(items, title) {
    if (!items.length) throw new Error(`No hay opciones: ${title}.`);
    const selected = items.length === 1 ? items[0] : await vscode.window.showQuickPick(items, { title });
    if (!selected) throw new vscode.CancellationError();
    return selected;
}

async function selectEmulator(sdk = tools(), previousId) {
    const { stdout } = await runCommand(sdk.emulator, ['-list-avds'], { timeoutMs: 15000 });
    const avds = stdout.split(/\r?\n/).map((name) => name.trim()).filter(Boolean);
    if (!avds.length) throw new Error('Crea un emulador desde Android Studio → Device Manager.');
    const items = avds.map((id) => ({ id, label: avdDisplayName(id) }));
    if (previousId) {
        const previous = items.find(({ id }) => id === previousId);
        if (!previous) throw new Error('El emulador anterior ya no está disponible. Abre Furthurr Android para elegir otro.');
        return previous;
    }
    for (const item of items) {
        if (items.some((other) => other !== item && other.label === item.label)) item.description = item.id;
    }
    return pick(items, 'Selecciona el emulador Android');
}

async function boot(sdk, { id, label }, output) {
    const adb = async (...args) => (await runCommand(sdk.adb, args, { timeoutMs: 10000 })).stdout;
    async function findSerial() {
        const devices = await adb('devices');
        for (const [, serial] of devices.matchAll(/^(emulator-\d+)\s+device\b/gm)) {
            const name = await adb('-s', serial, 'emu', 'avd', 'name').catch(() => '');
            if (name.split(/\r?\n/)[0].trim() === id) return serial;
        }
    }
    let serial = await findSerial();
    let failed;
    if (!serial) {
        const child = spawn(sdk.emulator, ['-avd', id], { detached: true, stdio: 'ignore' });
        child.once('error', (error) => { failed = error; });
        child.once('exit', (code) => { if (code) failed = new Error(`El emulador terminó con código ${code}.`); });
        child.unref();
    }
    output.appendLine(`Esperando a ${label}…`);
    const deadline = Date.now() + 240000;
    while (Date.now() < deadline) {
        if (failed) throw failed;
        serial = serial || await findSerial();
        if (serial && (await adb('-s', serial, 'shell', 'getprop', 'sys.boot_completed').catch(() => '')).trim() === '1') {
            return serial;
        }
        await delay(1500);
    }
    throw new Error(`El emulador ${label} no terminó de iniciar a tiempo.`);
}

async function selectBuild(output, previous, folder = undefined) {
    folder ??= await selectWorkspaceFolder();
    const config = vscode.workspace.getConfiguration('furthurrAndroid', folder.uri);
    const root = folder.uri.fsPath;
    const configured = config.get('projectPath', '').trim() || process.env.FURTHURR_ANDROID_PROJECT_DIR;
    const project = previous?.project ?? (configured ? path.resolve(root, configured) : (await pick(
        findProjects(root).map((dir) => ({ label: path.relative(root, dir) || folder.name, dir })),
        'Selecciona un proyecto con Gradle Wrapper'
    )).dir);
    const wrapper = path.join(project, 'gradlew');
    if (!fs.existsSync(wrapper)) throw new Error(`No se encontró gradlew en ${project}.`);
    const sdk = tools(folder);
    if (!sdk.aapt) throw new Error('Instala Android SDK Build-Tools desde el SDK Manager.');
    const moduleName = previous?.moduleName || config.get('module', '').trim() || process.env.FURTHURR_ANDROID_MODULE || 'app';
    if (!/^[\w-]+(?:[/:][\w-]+)*$/.test(moduleName)) throw new Error('El nombre del módulo Android no es válido.');
    const segments = moduleName.split(/[/:]/);
    const task = `:${segments.join(':')}`;
    const log = (text) => output.append(text);
    const gradle = (args, signal) => runCommand('/bin/sh', [wrapper, ...args], {
        cwd: project, env: { ANDROID_HOME: sdk.root, ANDROID_SDK_ROOT: sdk.root }, onStdout: log, onStderr: log, signal
    });
    const variant = previous?.variant || config.get('variant', '').trim() || process.env.FURTHURR_ANDROID_VARIANT || await pick(
        parseVariants((await gradle([`${task}:tasks`, '--all', '--console=plain'])).stdout),
        'Selecciona la variante Gradle'
    );
    if (!/^[A-Z][A-Za-z0-9]*$/.test(variant)) throw new Error('Usa el sufijo de la tarea Gradle, por ejemplo Debug o DemoDebug.');
    return { project, moduleName, variant, sdk, task, segments, gradle, log };
}

async function launch(output, previous, folder = undefined) {
    folder ??= await selectWorkspaceFolder();
    const avd = await selectEmulator(tools(folder), previous?.avdId);
    output.clear();
    output.show(true);
    output.appendLine('Furthurr Mobile Launch · Android');
    const { project, moduleName, variant, sdk, task, segments, gradle, log } = await selectBuild(output, previous, folder);
    output.appendLine(`Proyecto: ${project}\nMódulo: ${task}`);
    await buildWithProgress('Android', output, (signal) => gradle([`${task}:assemble${variant}`, '--console=plain'], signal));
    const apk = await pick(findApk(path.join(project, ...segments, 'build', 'outputs', 'apk'), variant)
        .map((file) => ({ label: path.basename(file), description: file, file })), `Selecciona un APK de ${variant}`);
    const { stdout } = await runCommand(sdk.aapt, ['dump', 'badging', apk.file], { timeoutMs: 15000 });
    const app = /^package: name='([\w.]+)'/m.exec(stdout)?.[1];
    const activity = /^launchable-activity: name='([\w.$]+)'/m.exec(stdout)?.[1];
    if (!app || !activity) throw new Error('El APK no declara una actividad de inicio. Selecciona una variante de aplicación.');
    const serial = await boot(sdk, avd, output);
    const adb = (...args) => runCommand(sdk.adb, ['-s', serial, ...args], { onStdout: log, onStderr: log, timeoutMs: 120000 });
    await adb('install', '-r', apk.file);
    const result = await adb('shell', 'am', 'start', '-W', '-n', `${app}/${activity.replaceAll('$', '\\$')}`);
    if (/^Error|^Status:\s*(?!ok\b)\S/im.test(result.stdout)) throw new Error('Android no pudo abrir la app. Revisa la salida.');
    output.appendLine(`Listo. ${app} se instaló y abrió en ${avd.label}.`);
    return { platform: 'Android', adb: sdk.adb, serial, app, folder, deviceLabel: avd.label,
        selection: { project, avdId: avd.id, moduleName, variant } };
}

module.exports = { launch, selectEmulator, selectBuild, tools };
