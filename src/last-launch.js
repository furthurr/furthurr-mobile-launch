'use strict';

function lastLaunches(state) {
    const key = (folder) => `furthurr.lastLaunch:${folder.uri.toString()}`;
    return {
        get: (folder) => state.get(key(folder)),
        save: (folder, platform, selection) => state.update(key(folder), { platform, selection })
    };
}

module.exports = { lastLaunches };
