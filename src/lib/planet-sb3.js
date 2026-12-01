/* eslint-disable import/no-commonjs -- This module replaces the VM's CommonJS SB3 serializer. */
// Preserve collaboration identity in whole-project snapshots and cloud saves.
// Standalone sprites and duplicates always acquire their own project role.
const sb3 = require('scratch-vm/src/serialization/sb3');
const {getVmRoleId} = require('./planet-collaboration-targets');
const {hasStoredModels} = require('./planet-3d-model-assets');
const {hasStoredTextures} = require('./planet-3d-texture-assets');
const {hasStoredEnvironments} = require('./planet-3d-environment-assets');
const {hasMaterialOverrides} = require('./planet-3d-material-state');
const {hasStored3DState} = require('./planet-3d-project-state');
const {
    ACHIEVEMENT_EXTENSION_ID, ROOMS_EXTENSION_ID, PLANET_3D_EXTENSION_ID, planetPlatform
} = require('./planet-project-platform');

const include3D = project => {
    const extensions = project.extensions || [];
    if (!extensions.includes(PLANET_3D_EXTENSION_ID)) project.extensions = [...extensions, PLANET_3D_EXTENSION_ID];
};

module.exports = {
    ...sb3,
    serialize (runtime, targetId, options) {
        const project = sb3.serialize(runtime, targetId, options);
        if (targetId) return project;
        if (!targetId) {
            // A local import can precede the author's first model block. Keep
            // the library and builtin registration even in that intermediate state.
            if (hasStoredModels(runtime) || hasStoredTextures(runtime) || hasStoredEnvironments(runtime) ||
                hasMaterialOverrides(runtime) || hasStored3DState(runtime)) {
                include3D(project);
                const global = runtime.extensionStorage && runtime.extensionStorage[PLANET_3D_EXTENSION_ID];
                if (global) project.extensionStorage = {...project.extensionStorage, [PLANET_3D_EXTENSION_ID]: global};
            }
            if (project.extensions.includes(PLANET_3D_EXTENSION_ID)) {
                // A library/editor state may register 3D after upstream filtered
                // target storage. Preserve existing legacy metadata verbatim;
                // it never creates roles or activates 3D by itself.
                runtime.targets.filter(target => target.isOriginal).forEach((target, index) => {
                    const stored = target.extensionStorage && target.extensionStorage[PLANET_3D_EXTENSION_ID];
                    if (!stored) return;
                    const extension = {...stored};
                    delete extension.__pendingBinding;
                    project.targets[index].extensionStorage = {...project.targets[index].extensionStorage,
                        [PLANET_3D_EXTENSION_ID]: extension};
                });
            }
            if (project.extensions.includes(ACHIEVEMENT_EXTENSION_ID) ||
                project.extensions.includes(ROOMS_EXTENSION_ID) ||
                project.extensions.includes(PLANET_3D_EXTENSION_ID)) {
                project.meta.platform = {...planetPlatform};
                if (!project.meta.origin) project.meta.origin = planetPlatform.url;
            }
            runtime.targets.filter(target => target.isOriginal).forEach((target, index) => {
                if (!target.isStage) project.targets[index].planetRoleId = getVmRoleId(target);
            });
        }
        return project;
    },
    async deserialize (json, runtime, zip, singleSprite) {
        // The upstream VM checks a single platform name. Both native and TurboWarp projects open here.
        const platform = json.meta && json.meta.platform;
        if (platform && platform.name === planetPlatform.name && platform.url === planetPlatform.url) {
            json = {...json, meta: {...json.meta, platform: runtime.platform}};
        }
        // The upstream sprite reader uses this same field for both a target's
        // storage and the global project storage. Isolate target data before
        // parsing, instead of restoring a snapshot after an async import: a
        // different project may have loaded in the meantime.
        let spriteStorage;
        const hasSpriteStorage = singleSprite && Object.prototype.hasOwnProperty.call(json, 'extensionStorage');
        if (hasSpriteStorage) {
            spriteStorage = json.extensionStorage;
            json = {...json};
            delete json.extensionStorage;
        }
        const result = await sb3.deserialize(json, runtime, zip, singleSprite);
        if (hasSpriteStorage && result.targets[0]) result.targets[0].extensionStorage = spriteStorage;
        if (!singleSprite) {
            if (hasStoredModels(runtime) || hasStoredTextures(runtime) || hasStoredEnvironments(runtime) ||
                hasMaterialOverrides(runtime) || hasStored3DState(runtime)) {
                result.extensions.extensionIDs.add(PLANET_3D_EXTENSION_ID);
            }
            const used = new Set();
            result.targets.forEach((target, index) => {
                if (target.isStage) return;
                const stored = json.targets[index].planetRoleId;
                const legacy = `sprite:${target.getName()}`;
                const key = typeof stored === 'string' && stored.startsWith('sprite:') &&
                    stored.length > 7 && stored.length <= 128 ? stored : legacy;
                if (key.length <= 128 && !used.has(key)) target.sprite.planetRoleId = key;
                used.add(getVmRoleId(target));
            });
        }
        return result;
    }
};
