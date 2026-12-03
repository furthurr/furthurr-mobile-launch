'use strict';

const path = require('node:path');

async function diagnose({ platform, resolveAndroid, run, javaHome }) {
    const report = [];
    async function check(name, action, help) {
        try {
            report.push({ name, ok: true, detail: await action() });
        } catch (error) {
            report.push({ name, ok: false, detail: `${String(error.message).trim().split('\n').slice(-2).join(' ')} ${help}` });
        }
    }
    async function command(file, args) {
        const { stdout, stderr } = await run(file, args, { timeoutMs: 15000 });
        return (stdout.trim() || stderr.trim());
    }
    if (['darwin', 'linux'].includes(platform)) {
        const tool = (name) => javaHome ? path.join(javaHome, 'bin', name) : name;
        await check('Android · JDK', async () => {
            const compiler = await command(tool('javac'), ['-version']);
            await command(tool('java'), ['-version']);
            return `${compiler} (verifica que la versión sea compatible con tu proyecto)`;
        }, 'Instala el JDK del proyecto y configura JAVA_HOME si hace falta.');
        let sdk;
        await check('Android · SDK', () => {
            sdk = resolveAndroid();
            return sdk.root;
        }, 'Instala Android Emulator y Platform-Tools desde Android Studio.');
        if (sdk) {
            await check('Android · adb', async () => (await command(sdk.adb, ['version'])).split('\n')[0],
                'Actualiza Android SDK Platform-Tools.');
            await check('Android · Build-Tools', async () => {
                if (!sdk.aapt) throw new Error('No se encontró aapt ni aapt2.');
                return (await command(sdk.aapt, ['version'])).split('\n')[0];
            }, 'Instala Android SDK Build-Tools desde SDK Manager.');
            await check('Android · Emuladores', async () => {
                const names = await command(sdk.emulator, ['-list-avds']);
                if (!names) throw new Error('No hay emuladores configurados.');
                return names.split(/\r?\n/).join(', ');
            }, 'Crea un emulador en Android Studio → Device Manager.');
        }
    }
    if (platform === 'darwin') {
        await check('iOS · Xcode', async () => (await command('xcodebuild', ['-version'])).replaceAll('\n', ' · '),
            'Instala Xcode y selecciona su ruta en Xcode → Settings → Locations.');
        for (const kind of ['runtimes', 'devices']) {
            await check(`iOS · ${kind === 'runtimes' ? 'Runtimes' : 'Simuladores'}`, async () => {
                const data = JSON.parse(await command('xcrun', ['simctl', 'list', kind, 'available', '-j']));
                const ios = (id) => id.startsWith('com.apple.CoreSimulator.SimRuntime.iOS-');
                const items = kind === 'runtimes'
                    ? data.runtimes.filter((item) => item.isAvailable !== false && ios(item.identifier))
                    : Object.entries(data.devices).filter(([id]) => ios(id)).flatMap(([, devices]) => devices)
                        .filter((item) => item.isAvailable !== false);
                if (!items.length) throw new Error('No hay opciones iOS disponibles.');
                return items.map(({ name }) => name).join(', ');
            }, kind === 'runtimes' ? 'Instala un runtime de iOS en Xcode.' : 'Crea un simulador en Xcode → Window → Devices and Simulators.');
        }
    }
    return report;
}

module.exports = { diagnose };
