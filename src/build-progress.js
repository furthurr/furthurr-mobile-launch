'use strict';

let cancelCurrent;
let notify = () => {};

function buildWithProgress(platform, output, build, vscode = require('vscode')) {
    return vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: `Furthurr: compilando ${platform}`,
        cancellable: true
    }, async (_progress, token) => {
        const controller = new AbortController();
        const cancel = () => controller.abort(new vscode.CancellationError());
        const subscription = token.onCancellationRequested(cancel);
        cancelCurrent = cancel;
        notify();
        if (token.isCancellationRequested) cancel();
        try {
            controller.signal.throwIfAborted();
            const result = await build(controller.signal);
            controller.signal.throwIfAborted();
            return result;
        } catch (error) {
            if (controller.signal.aborted) {
                output.appendLine('\nCompilación cancelada. No se instaló ni se abrió la app.');
                throw controller.signal.reason;
            }
            throw error;
        } finally {
            if (cancelCurrent === cancel) cancelCurrent = undefined;
            notify();
            subscription.dispose();
        }
    });
}

module.exports = {
    buildWithProgress, cancelBuild: () => cancelCurrent?.(), isBuilding: () => Boolean(cancelCurrent),
    onBuildChange(listener) {
        notify = listener;
        return { dispose: () => { notify = () => {}; } };
    }
};
