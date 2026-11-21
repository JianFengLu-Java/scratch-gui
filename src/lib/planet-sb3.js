/* eslint-disable import/no-commonjs -- This module replaces the VM's CommonJS SB3 serializer. */
// Preserve collaboration identity in whole-project snapshots and cloud saves.
// Standalone sprites and duplicates always acquire their own project role.
const sb3 = require('scratch-vm/src/serialization/sb3');
const {getVmRoleId} = require('./planet-collaboration-targets');
const {ACHIEVEMENT_EXTENSION_ID, ROOMS_EXTENSION_ID, planetPlatform} = require('./planet-project-platform');

module.exports = {
    ...sb3,
    serialize (runtime, targetId, options) {
        const project = sb3.serialize(runtime, targetId, options);
        if (!targetId) {
            if (project.extensions.includes(ACHIEVEMENT_EXTENSION_ID) ||
                project.extensions.includes(ROOMS_EXTENSION_ID)) {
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
        const result = await sb3.deserialize(json, runtime, zip, singleSprite);
        if (!singleSprite) {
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
