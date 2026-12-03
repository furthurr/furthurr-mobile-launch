'use strict';

const { spawn } = require('child_process');

class CommandError extends Error {
    constructor(command, args, exitCode, signal, stdout, stderr, cause) {
        const renderedCommand = formatCommand(command, args);
        const detail = cause?.message || stderr.trim().slice(-3000) || stdout.trim().slice(-3000) || 'Sin detalles adicionales.';
        const status = signal ? `terminado por la señal ${signal}` : `finalizó con código ${exitCode}`;
        super(`${renderedCommand} ${status}.\n${detail}`);
        this.name = 'CommandError';
        this.command = command;
        this.args = args;
        this.exitCode = exitCode;
        this.signal = signal;
        this.stdout = stdout;
        this.stderr = stderr;
        this.cause = cause;
    }
}

function formatCommand(command, args) {
    return [command, ...args]
        .map((value) => (/^[A-Za-z0-9_./:=-]+$/.test(value) ? value : JSON.stringify(value)))
        .join(' ');
}

function runCommand(command, args = [], options = {}) {
    const {
        cwd,
        env,
        onStdout,
        onStderr,
        signal: abortSignal,
        timeoutMs = 0
    } = options;

    return new Promise((resolve, reject) => {
        let stdout = '';
        let stderr = '';
        const captureOutput = !onStdout || !onStderr;
        let settled = false;
        let timedOut = false;
        let timeout;
        let forceKill;
        let child;
        const group = Boolean(abortSignal) && process.platform !== 'win32';

        function terminate(signal) {
            if (!child?.pid) return;
            try {
                if (group) process.kill(-child.pid, signal);
                else child.kill(signal);
            } catch (error) {
                if (error.code !== 'ESRCH') child.kill(signal);
            }
        }

        function abort() {
            terminate('SIGTERM');
            forceKill = setTimeout(() => terminate('SIGKILL'), 1500);
            forceKill.unref();
            rejectOnce(abortSignal.reason);
        }

        const rejectOnce = (error) => {
            if (settled) {
                return;
            }
            settled = true;
            abortSignal?.removeEventListener('abort', abort);
            if (timeout) {
                clearTimeout(timeout);
            }
            reject(error);
        };

        try {
            abortSignal?.throwIfAborted();
            child = spawn(command, args, {
                cwd,
                env: { ...process.env, ...env },
                shell: false,
                detached: group,
                stdio: ['ignore', 'pipe', 'pipe']
            });
        } catch (error) {
            rejectOnce(abortSignal?.aborted ? abortSignal.reason : new CommandError(command, args, null, null, stdout, stderr, error));
            return;
        }
        abortSignal?.addEventListener('abort', abort, { once: true });

        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');

        child.stdout.on('data', (data) => {
            if (abortSignal?.aborted) return;
            stdout += data;
            onStdout?.(data);
        });

        child.stderr.on('data', (data) => {
            if (abortSignal?.aborted) return;
            if (captureOutput) stderr += data;
            onStderr?.(data);
        });

        child.on('error', (error) => {
            rejectOnce(new CommandError(command, args, null, null, stdout, stderr, error));
        });

        child.on('close', (exitCode, signal) => {
            if (!abortSignal?.aborted || !group) clearTimeout(forceKill);
            abortSignal?.removeEventListener('abort', abort);
            if (settled) {
                return;
            }
            if (timeout) {
                clearTimeout(timeout);
            }
            if (exitCode === 0 && !timedOut) {
                settled = true;
                resolve({ stdout, stderr });
                return;
            }
            const timeoutError = timedOut ? new Error(`El comando superó el límite de ${timeoutMs} ms.`) : undefined;
            rejectOnce(new CommandError(command, args, exitCode, signal, stdout, stderr, timeoutError));
        });

        if (timeoutMs > 0) {
            timeout = setTimeout(() => {
                timedOut = true;
                terminate('SIGTERM');
                forceKill = setTimeout(() => terminate('SIGKILL'), 3000);
                forceKill.unref();
            }, timeoutMs);
        }
    });
}

module.exports = {
    CommandError,
    formatCommand,
    runCommand
};
