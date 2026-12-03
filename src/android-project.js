'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function avdDisplayName(id, env = process.env, home = os.homedir()) {
    const locations = [
        env.ANDROID_AVD_HOME,
        env.ANDROID_USER_HOME && path.join(env.ANDROID_USER_HOME, 'avd'),
        env.ANDROID_EMULATOR_HOME && path.join(env.ANDROID_EMULATOR_HOME, 'avd'),
        path.join(home, '.android', 'avd')
    ].filter(Boolean);
    const read = (file) => {
        try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
    };
    for (const location of locations) {
        const index = read(path.join(location, `${id}.ini`));
        const directory = /^path=(.+)$/m.exec(index)?.[1].trim() || path.join(location, `${id}.avd`);
        const config = read(path.join(directory, 'config.ini'));
        const name = /^avd\.ini\.displayname\s*=\s*([^\r\n]+)$/m.exec(config)?.[1].trim();
        if (name) return name;
    }
    return id;
}

function walk(root, depth, visit, ignored = []) {
    if (!fs.existsSync(root)) return;
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        const file = path.join(root, entry.name);
        if (entry.isFile()) visit(file, entry.name);
        if (depth && entry.isDirectory() && !entry.name.startsWith('.') && !ignored.includes(entry.name)) {
            walk(file, depth - 1, visit, ignored);
        }
    }
}

function findProjects(root) {
    const projects = [];
    walk(root, 3, (file, name) => { if (name === 'gradlew') projects.push(path.dirname(file)); }, ['node_modules', 'build', 'Pods']);
    return projects.sort();
}

function parseVariants(output) {
    const variants = [...output.matchAll(/^(?:[\w:-]+:)?assemble([A-Z][A-Za-z0-9]*)\s+-\s+.*$/gm)]
        .filter(([line, variant]) => !/(?:AndroidTest|UnitTest|[a-z]Test)$/.test(variant)
            && !/\b(?:for all\b|all (?:variants|outputs|packages)\b)/i.test(line))
        .map(([, variant]) => variant);
    return [...new Set(variants)].sort();
}

function findApk(root, variant) {
    const outputs = new Set();
    const wanted = variant.toLowerCase();
    const legacy = variant[0].toLowerCase() + variant.slice(1);
    const directories = [path.join(root, legacy)];
    walk(root, 5, (file, name) => {
        if (name !== 'output-metadata.json') return;
        let metadata;
        try {
            metadata = JSON.parse(fs.readFileSync(file, 'utf8'));
        } catch {
            return;
        }
        if (String(metadata.variantName || '').toLowerCase() !== wanted) return;
        directories.unshift(path.dirname(file));
    });
    for (const directory of new Set(directories)) {
        walk(directory, 1, (file, name) => { if (name.endsWith('.apk')) outputs.add(file); });
    }
    return [...outputs].sort();
}

module.exports = { findProjects, parseVariants, findApk, avdDisplayName };
