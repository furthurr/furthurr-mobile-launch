'use strict';

const { spawn } = require('node:child_process');
const { runCommand } = require('./process');

async function logCommand(target, run = runCommand, waitForApp = false) {
    if (target.platform === 'Android') {
        const { stdout } = await run(target.adb, ['-s', target.serial, 'shell', 'pidof', target.app], { timeoutMs: 10000 })
            .catch((error) => {
                if (error.exitCode === 1 && !error.stderr.trim()) return { stdout: '' };
                throw error;
            });
        const pid = stdout.trim().split(/\s+/)[0];
        if (!pid && waitForApp) return;
        if (!/^[1-9]\d*$/.test(pid)) throw new Error('La app Android no está activa. Ábrela en el emulador y vuelve a iniciar los logs.');
        return [target.adb, ['-s', target.serial, 'logcat', `--pid=${pid}`, '-v', 'threadtime']];
    }
    const predicate = `process == ${JSON.stringify(target.executable)}`;
    return ['xcrun', ['simctl', 'spawn', target.udid, 'log', 'stream', '--style', 'compact', '--level', 'debug', '--predicate', predicate]];
}

function createLogs(output, { resolve = logCommand, spawnChild = spawn, interval = 2000, onChange = () => {} } = {}) {
    let current;
    let generation = 0;
    let timer;
    let watching = false;

    function stop() {
        generation++;
        clearTimeout(timer);
        const wasWatching = watching;
        watching = false;
        const child = current;
        current = undefined;
        if (child) {
            child.kill();
        }
        if (child || wasWatching) output.appendLine('\nCaptura detenida.');
        onChange();
    }

    async function start(target) {
        stop();
        const request = generation;
        output.appendLine(`\n--- Logs en vivo: ${target.app} · ${target.platform} ---`);
        output.show(true);
        const android = target.platform === 'Android';
        watching = android;
        let activePid;
        let previousPid;
        let lastStatus;

        function status(message) {
            if (message === lastStatus) return;
            lastStatus = message;
            if (message) output.appendLine(`\n${message}`);
        }

        function disconnect() {
            const child = current;
            current = undefined;
            activePid = undefined;
            child?.kill();
        }

        function connect(command, args, pid) {
            const child = spawnChild(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
            current = child;
            onChange();
            activePid = pid;
            for (const stream of [child.stdout, child.stderr]) {
                stream.setEncoding('utf8');
                stream.on('data', (text) => { if (current === child) output.append(text); });
            }
            child.once('error', (error) => {
                if (current !== child) return;
                current = undefined;
                onChange();
                status(`No se pudo iniciar la captura: ${error.message}`);
            });
            child.once('close', (code, signal) => {
                if (current !== child) return;
                current = undefined;
                onChange();
                status(`Captura finalizada (${signal || code}).`);
            });
        }

        async function poll() {
            try {
                const spec = await resolve(target, undefined, true);
                if (request !== generation) return;
                if (!spec) {
                    disconnect();
                    status('Esperando a que la app Android vuelva a estar activa…');
                    return;
                }
                const [command, args] = spec;
                const pid = args.find((arg) => arg.startsWith('--pid='));
                if (current && pid === activePid) return;
                disconnect();
                const resumed = previousPid !== undefined;
                status(resumed ? `Reanudando logs de Android (${pid.replace('--pid=', 'PID ')}).` : '');
                connect(command, resumed && previousPid === pid ? [...args, '-T', '1'] : args, pid);
                previousPid = pid;
            } catch (error) {
                if (request === generation) status(`No se pudo consultar el proceso Android: ${error.message}`);
            } finally {
                if (request === generation) timer = setTimeout(poll, interval);
            }
        }

        if (android) return poll();
        const [command, args] = await resolve(target);
        if (request === generation) connect(command, args);
    }

    return { start, stop, dispose: stop, isActive: () => Boolean(current || watching) };
}

module.exports = { logCommand, createLogs };
