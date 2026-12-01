import {PLANET_3D_EXTENSION_ID} from './planet-project-platform';

const properties = ['color', 'opacity', 'roughness', 'metalness', 'wireframe', 'side', 'texture',
    'repeatX', 'repeatY', 'offsetX', 'offsetY', 'transparent'];
const record = value => value && typeof value === 'object' && !Array.isArray(value);

export const materialOverrides = (runtime, name) => {
    const extension = runtime.extensionStorage && runtime.extensionStorage[PLANET_3D_EXTENSION_ID];
    const overrides = extension && extension.materialOverrides;
    const object = record(overrides) && Object.prototype.hasOwnProperty.call(overrides, name) && overrides[name];
    if (!record(object)) return [];
    return Object.entries(object).filter(([part, state]) => part.length <= 128 && record(state))
        .map(([part, state]) => [part, Object.fromEntries(properties.filter(key =>
            Object.prototype.hasOwnProperty.call(state, key) &&
            ['string', 'number', 'boolean'].includes(typeof state[key]))
            .map(key => [key, state[key]]))]);
};

export const hasMaterialOverrides = runtime => {
    const extension = runtime.extensionStorage && runtime.extensionStorage[PLANET_3D_EXTENSION_ID];
    return record(extension && extension.materialOverrides) &&
        Object.keys(extension.materialOverrides).some(name => materialOverrides(runtime, name).length > 0);
};

export const saveMaterialOverride = (runtime, name, part, state, dryRun = false) => {
    if (typeof name !== 'string' || !name || name.length > 128 || typeof part !== 'string' || part.length > 128) {
        throw new Error('物体或材质部件名称无效');
    }
    const storage = runtime.extensionStorage || {};
    const extension = storage[PLANET_3D_EXTENSION_ID] || {};
    const overrides = record(extension.materialOverrides) ? extension.materialOverrides : {};
    if (!Object.prototype.hasOwnProperty.call(overrides, name) && Object.keys(overrides).length >= 256) {
        throw new Error('最多保存 256 个物体的材质设置');
    }
    const previous = record(overrides[name]) ? overrides[name] : {};
    const clean = Object.fromEntries(properties.filter(key => Object.prototype.hasOwnProperty.call(state, key))
        .map(key => [key, state[key]]));
    if (JSON.stringify(clean).length > 2048) throw new Error('材质设置过长');
    const next = {...storage,
        [PLANET_3D_EXTENSION_ID]: {...extension,
            materialOverrides: {...overrides, [name]: {...previous, [part]: clean}}}};
    if (dryRun) return next;
    runtime.extensionStorage = next;
    if (runtime.emitProjectChanged) runtime.emitProjectChanged();
};
