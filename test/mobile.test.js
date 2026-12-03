'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { findProjects, parseVariants, findApk, avdDisplayName } = require('../src/android-project');
const { runCommand } = require('../src/process');
const { logCommand, createLogs } = require('../src/app-logs');
const { EventEmitter, once } = require('node:events');
const { PassThrough } = require('node:stream');
const { lastLaunches } = require('../src/last-launch');
const { diagnose } = require('../src/diagnostics');
const { buildWithProgress } = require('../src/build-progress');

test('Cancelar detiene un proceso real de compilación e impide continuar a la instalación', { timeout: 6000 }, async () => {
    const messages = [];
    let cancel;
    let disposed = false;
    let installed = false;
    let pid;
    class CancellationError extends Error {}
    const vscode = {
        CancellationError,
        ProgressLocation: { Notification: 15 },
        window: {
            withProgress(options, task) {
                assert.equal(options.cancellable, true);
                return task(undefined, {
                    onCancellationRequested(listener) {
                        cancel = listener;
                        return { dispose: () => { disposed = true; } };
                    }
                });
            }
        }
    };
    async function launch() {
        await buildWithProgress('Android', { appendLine: (line) => messages.push(line) }, (signal) =>
            runCommand(process.execPath, ['-e', 'console.log(`compilando ${process.pid}`); setInterval(() => {}, 1000)'], {
                signal, timeoutMs: 4000,
                onStdout: (text) => {
                    messages.push(text.trim());
                    pid = Number(text.trim().split(' ')[1]);
                    cancel();
                }
            }), vscode);
        installed = true;
    }
    await assert.rejects(launch(), CancellationError);
    assert.equal(installed, false);
    assert.equal(disposed, true);
    assert.match(messages[0], /^compilando \d+$/);
    assert.match(messages[1], /Compilación cancelada/);
    const alive = () => {
        try { process.kill(pid, 0); return true; } catch (error) {
            if (error.code !== 'ESRCH') throw error;
            return false;
        }
    };
    for (let attempt = 0; attempt < 100 && alive(); attempt++) {
        await new Promise((done) => setTimeout(done, 20));
    }
    assert.equal(alive(), false);
});

test('diagnóstico de Android indica pasos correctivos sin compilar ni instalar', async () => {
    const calls = [];
    const report = await diagnose({
        platform: 'linux', javaHome: '/jdk',
        resolveAndroid: () => ({ root: '/sdk', adb: '/adb', emulator: '/emulator' }),
        run: async (file, args) => {
            calls.push([file, ...args]);
            return { stdout: file === '/emulator' ? '' : 'versión detectada', stderr: '' };
        }
    });
    assert.deepEqual(calls, [
        ['/jdk/bin/javac', '-version'], ['/jdk/bin/java', '-version'], ['/adb', 'version'], ['/emulator', '-list-avds']
    ]);
    assert.deepEqual(report.map(({ ok }) => ok), [true, true, true, false, false]);
    assert.match(report[3].detail, /SDK Manager/);
    assert.match(report[4].detail, /Device Manager/);
});

test('diagnóstico macOS no confunde runtimes o simuladores tvOS con iOS', async () => {
    const tv = 'com.apple.CoreSimulator.SimRuntime.tvOS-26-1';
    const ios = 'com.apple.CoreSimulator.SimRuntime.iOS-26-1';
    const report = await diagnose({
        platform: 'darwin',
        resolveAndroid: () => { throw new Error('Falta Android SDK'); },
        run: async (file, args) => ({
            stdout: file !== 'xcrun' ? 'versión detectada' : JSON.stringify(args.includes('runtimes')
                ? { runtimes: [{ identifier: ios, name: 'iOS 26.1' }, { identifier: tv, name: 'tvOS 26.1' }] }
                : { devices: { [ios]: [{ name: 'iPhone', isAvailable: false }], [tv]: [{ name: 'Apple TV' }] } }),
            stderr: ''
        })
    });
    assert.equal(report.find(({ name }) => name === 'iOS · Runtimes').detail, 'iOS 26.1');
    assert.equal(report.find(({ name }) => name === 'iOS · Simuladores').ok, false);
});

test('recuerda la última selección exitosa por carpeta tras recrear el historial', async () => {
    const data = new Map();
    const state = { get: (key) => data.get(key), update: async (key, value) => data.set(key, value) };
    const folder = (name) => ({ uri: new URL(`file:///workspace/${name}`) });
    const android = { avdId: 'Pixel', variant: 'DemoDebug', moduleName: 'app', project: '/workspace/demo' };
    const ios = { udid: 'simulator', scheme: 'Demo', configuration: 'Debug' };
    await lastLaunches(state).save(folder('demo'), 'Android', android);
    await lastLaunches(state).save(folder('ios'), 'iOS', ios);
    assert.deepEqual(lastLaunches(state).get(folder('demo')), { platform: 'Android', selection: android });
    assert.deepEqual(lastLaunches(state).get(folder('ios')), { platform: 'iOS', selection: ios });
    assert.equal(lastLaunches(state).get(folder('otro')), undefined);
});

test('Android reanuda la captura con otro PID y detener cancela el seguimiento', { timeout: 2000 }, async (t) => {
    const events = new EventEmitter();
    const messages = [];
    const children = [];
    const states = ['101', undefined, '202'];
    let probes = 0;
    const logs = createLogs({
        appendLine(text) { messages.push(text); },
        append(text) { messages.push(text); },
        show() {}
    }, {
        interval: 5,
        resolve: async () => {
            const pid = states[Math.min(probes++, states.length - 1)];
            return pid && ['adb', ['logcat', `--pid=${pid}`]];
        },
        spawnChild(command, args) {
            const child = new EventEmitter();
            child.stdout = new PassThrough();
            child.stderr = new PassThrough();
            child.kill = () => { child.killed = true; };
            children.push({ child, args });
            child.stdout.write(`mensaje ${args[1]}`);
            if (children.length === 2) events.emit('reattached');
            return child;
        }
    });
    t.after(logs.stop);
    const reattached = once(events, 'reattached');
    await logs.start({ platform: 'Android', app: 'com.example.demo' });
    await reattached;
    assert.deepEqual(children.map(({ args }) => args[1]), ['--pid=101', '--pid=202']);
    assert.ok(children[0].child.killed);
    assert.ok(messages.some((message) => message.includes('Esperando')));
    assert.ok(messages.some((message) => message.includes('Reanudando')));
    logs.stop();
    assert.ok(children[1].child.killed);
    await new Promise((done) => setTimeout(done, 25));
    assert.equal(probes, 3);
});

test('Android resuelve el PID en el emulador elegido y limita logcat a ese proceso', async () => {
    const target = { platform: 'Android', adb: '/sdk/platform-tools/adb', serial: 'emulator-5556', app: 'com.example.demo' };
    const command = await logCommand(target, async (file, args) => {
        assert.equal(file, target.adb);
        assert.deepEqual(args, ['-s', target.serial, 'shell', 'pidof', target.app]);
        return { stdout: '1234\n' };
    });
    assert.deepEqual(command, [target.adb, ['-s', target.serial, 'logcat', '--pid=1234', '-v', 'threadtime']]);
    await assert.rejects(logCommand(target, async () => ({ stdout: '' })), /no está activa/);
});

test('iOS filtra el ejecutable dentro del simulador elegido', async () => {
    const target = { platform: 'iOS', udid: 'device-id', executable: 'My Demo' };
    assert.deepEqual(await logCommand(target), ['xcrun', [
        'simctl', 'spawn', 'device-id', 'log', 'stream', '--style', 'compact', '--level', 'debug',
        '--predicate', 'process == "My Demo"'
    ]]);
});

test('detecta variantes concretas sin tareas agregadas ni pruebas', () => {
    assert.deepEqual(parseVariants([
        'assembleDemo - Assembles main outputs for all Demo variants.',
        'assembleDemoDebug - Assembles main output for variant demoDebug.',
        ':app:assembleRelease - Assembles main output for variant release.',
        'assembleBenchmark - Assembles main output for variant benchmark.',
        'assembleDemoDebugAndroidTest - Assembles tests.',
        'assembleDemoDebugUnitTest - Assembles unit tests.',
        'assembleDemoDebug - Assembles main output for variant demoDebug.'
    ].join('\n')), ['Benchmark', 'DemoDebug', 'Release']);
});

test('metadatos dañados de otra variante no impiden encontrar el APK solicitado', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'furthurr-apk-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    function write(file, data = '') {
        const target = path.join(root, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, data);
    }
    write('release/output-metadata.json', '{');
    write('demo/debug/output-metadata.json', JSON.stringify({
        variantName: 'demoDebug', elements: [{ outputFile: 'app-demo-debug.apk' }]
    }));
    write('demo/debug/app-demo-debug.apk', 'apk');
    const wanted = path.join(root, 'demo/debug/app-demo-debug.apk');
    assert.deepEqual(findApk(root, 'DemoDebug'), [wanted]);
});

test('la salida estándar sigue disponible al programador aunque se transmita', async () => {
    const bytes = 2 * 1024 * 1024;
    let streamed = 0;
    const result = await runCommand(process.execPath, ['-e', `process.stdout.write('X'.repeat(${bytes}))`], {
        onStdout: (text) => { streamed += text.length; }
    });
    assert.equal(streamed, bytes);
    assert.equal(result.stdout.length, bytes, 'parseVariants depende de stdout sin importar el callback de salida');
});

test('detecta wrappers y selecciona solo APKs de la variante solicitada', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'furthurr-test-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    function write(file, data = '') {
        const target = path.join(root, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, data);
        return target;
    }
    write('demo app/android/gradlew');
    write('node_modules/sample/gradlew');
    const apk = write('apk/demo/debug/app demo.apk');
    write('apk/demo/debug/output-metadata.json', JSON.stringify({
        variantName: 'demoDebug', elements: [{ outputFile: path.basename(apk) }]
    }));
    write('apk/release/old.apk');
    assert.deepEqual(findProjects(root), [path.join(root, 'demo app/android')]);
    assert.deepEqual(findApk(path.join(root, 'apk'), 'DemoDebug'), [apk]);
});

test('el proceso compartido conserva argumentos literales y reporta errores', async () => {
    const value = 'ruta con espacios $(literal)';
    const result = await runCommand(process.execPath, ['-e', 'console.log(process.argv[1])', value]);
    assert.equal(result.stdout.trim(), value);
    await assert.rejects(runCommand(process.execPath, ['-e', 'console.error("fallo"); process.exit(2)']),
        { exitCode: 2, stderr: 'fallo\n' });
});

test('muestra el nombre asignado al AVD aunque el ID sea diferente', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'furthurr-avd-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const target = path.join(root, 'dispositivo personalizado.avd');
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(root, 'Pixel_API_35.ini'), `path=${target}\r\n`);
    fs.writeFileSync(path.join(target, 'config.ini'), 'avd.ini.displayname=Teléfono de pruebas\r\n');
    assert.equal(avdDisplayName('Pixel_API_35', { ANDROID_AVD_HOME: root }), 'Teléfono de pruebas');
    assert.equal(avdDisplayName('Sin_nombre', { ANDROID_AVD_HOME: root }, root), 'Sin_nombre');
});
