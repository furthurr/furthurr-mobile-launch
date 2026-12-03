'use strict';

const fs = require('fs');
const path = require('path');
const vscode = require('vscode');

const CONTAINER_SUFFIXES = [
    { suffix: '.xcworkspace', kind: 'workspace' },
    { suffix: '.xcodeproj', kind: 'project' }
];
const IGNORED_DIRECTORIES = new Set([
    '.git', '.svn', '.hg', 'node_modules', 'Pods', 'Carthage', 'DerivedData', 'build', '.build'
]);

async function selectWorkspaceFolder() {
    const folders = vscode.workspace.workspaceFolders || [];
    if (folders.length === 0) {
        throw new Error('No hay ninguna carpeta abierta. Abre la carpeta que contiene el proyecto.');
    }

    if (folders.length === 1) {
        return folders[0];
    }

    const selected = await vscode.window.showQuickPick(
        folders.map((folder) => ({
            label: folder.name,
            description: folder.uri.fsPath,
            folder
        })),
        {
            title: 'Selecciona la carpeta del proyecto',
            placeHolder: 'Workspace'
        }
    );

    if (!selected) {
        throw new vscode.CancellationError();
    }

    return selected.folder;
}

function getContainerKind(containerPath) {
    const lowerCasePath = containerPath.toLowerCase();
    return CONTAINER_SUFFIXES.find(({ suffix }) => lowerCasePath.endsWith(suffix))?.kind;
}

function findXcodeContainers(rootPath, maxDepth = 4) {
    const containers = [];

    function visit(directoryPath, depth) {
        let entries;
        try {
            entries = fs.readdirSync(directoryPath, { withFileTypes: true });
        } catch {
            return;
        }

        for (const entry of entries) {
            if (!entry.isDirectory()) {
                continue;
            }

            const entryPath = path.join(directoryPath, entry.name);
            const kind = getContainerKind(entry.name);
            if (kind) {
                containers.push({ path: entryPath, kind });
                continue;
            }

            if (depth < maxDepth && !IGNORED_DIRECTORIES.has(entry.name)) {
                visit(entryPath, depth + 1);
            }
        }
    }

    visit(rootPath, 0);
    return containers.sort((left, right) => {
        if (left.kind !== right.kind) {
            return left.kind === 'workspace' ? -1 : 1;
        }
        return left.path.localeCompare(right.path);
    });
}

function getConfiguredContainer(workspaceFolder) {
    const configuredPath = String(
        vscode.workspace.getConfiguration('furthurrIos', workspaceFolder.uri).get('projectPath', '')
    ).trim();

    if (!configuredPath) {
        return undefined;
    }

    if (path.isAbsolute(configuredPath)) {
        throw new Error('furthurrIos.projectPath debe ser una ruta relativa al workspace.');
    }

    const containerPath = path.resolve(workspaceFolder.uri.fsPath, configuredPath);
    const relativePath = path.relative(workspaceFolder.uri.fsPath, containerPath);
    if (relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativePath)) {
        throw new Error('furthurrIos.projectPath debe apuntar dentro del workspace abierto.');
    }

    const kind = getContainerKind(containerPath);
    if (!kind || !fs.statSync(containerPath, { throwIfNoEntry: false })?.isDirectory()) {
        throw new Error(`furthurrIos.projectPath no referencia un .xcworkspace o .xcodeproj válido: ${configuredPath}`);
    }

    return { path: containerPath, kind };
}

async function selectContainer(workspaceFolder) {
    const configuredContainer = getConfiguredContainer(workspaceFolder);
    if (configuredContainer) {
        return configuredContainer;
    }

    const containers = findXcodeContainers(workspaceFolder.uri.fsPath);
    if (containers.length === 0) {
        throw new Error('No se encontró ningún .xcworkspace ni .xcodeproj en el workspace.');
    }

    if (containers.length === 1) {
        return containers[0];
    }

    const selected = await vscode.window.showQuickPick(
        containers.map((container) => ({
            label: path.basename(container.path),
            description: container.kind === 'workspace' ? 'Workspace (preferido)' : 'Proyecto Xcode',
            detail: path.relative(workspaceFolder.uri.fsPath, container.path),
            container
        })),
        {
            title: 'Selecciona el proyecto Xcode',
            placeHolder: 'Se prefiere .xcworkspace para proyectos con CocoaPods'
        }
    );

    if (!selected) {
        throw new vscode.CancellationError();
    }

    return selected.container;
}

module.exports = {
    findXcodeContainers,
    selectContainer,
    selectWorkspaceFolder
};
