export const MAX_EDITOR_OBJECTS = 256;
export const MAX_EDITOR_LIGHTS = 32;
export const MAX_EDITOR_STATE_BYTES = 512 * 1024;
const VERSION = 1;
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const invalid = label => new Error(`3D 编辑器${label}无效`);
const plainJSON = (value, depth = 0, active = new Set(), count = {value: 0}) => {
    if (++count.value > 131072 || depth > 16) throw invalid('状态过大或层级');
    if (value === null || typeof value === 'boolean') return;
    if (typeof value === 'number' && Number.isFinite(value)) return;
    if (typeof value === 'string' && value.length <= MAX_EDITOR_STATE_BYTES) return;
    if (typeof value !== 'object' || !value || active.has(value)) throw invalid('JSON 数据');
    const prototype = Object.getPrototypeOf(value);
    if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) throw invalid('JSON 数据');
    if (Array.isArray(value)) {
        if (value.length > 131072) throw invalid('JSON 数据');
        for (let index = 0; index < value.length; index++) if (!own(value, index)) throw invalid('JSON 数据');
    }
    active.add(value);
    for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(value))) {
        if (!own(descriptor, 'value')) throw invalid('JSON 数据');
        plainJSON(descriptor.value, depth + 1, active, count);
    }
    active.delete(value);
};
const number = (value, fallback, min, max) => {
    if (typeof value === 'undefined') return fallback;
    if (typeof value !== 'number' || !Number.isFinite(value)) throw invalid('数值');
    return Math.max(min, Math.min(max, value));
};
const boolean = (value, fallback) => {
    if (typeof value === 'undefined') return fallback;
    if (typeof value !== 'boolean') throw invalid('开关');
    return value;
};
const choice = (value, fallback, choices) => {
    if (typeof value === 'undefined') return fallback;
    if (!choices.includes(value)) throw invalid('选项');
    return value;
};
const name = (value, fallback = '', allowEmpty = false) => {
    if (typeof value === 'undefined') value = fallback;
    if (typeof value !== 'string' || value.trim().length > 128 || (!allowEmpty && !value.trim())) throw invalid('名称');
    return value.trim();
};
const color = (value, fallback) => {
    if (typeof value === 'undefined') return fallback;
    if (Number.isInteger(value) && value >= 0 && value <= 0xffffff) return `#${value.toString(16).padStart(6, '0')}`;
    if (typeof value !== 'string' || !/^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(value)) throw invalid('颜色');
    const digits = value.slice(1).toLowerCase();
    return `#${digits.length === 3 ? [...digits].map(digit => digit + digit).join('') : digits}`;
};
const vector = (value, fallback, min = -1000000, max = 1000000, keys = ['x', 'y', 'z']) => {
    if (typeof value === 'undefined') return [...fallback];
    const values = Array.isArray(value) ? value : record(value) ? keys.map(key => value[key]) : null;
    if (!values || values.length !== 3 || values.some(item => typeof item === 'undefined')) throw invalid('坐标');
    return values.map((item, index) => number(item, fallback[index], min, max));
};
const object = (value, label) => {
    if (typeof value === 'undefined') return {};
    if (!record(value)) throw invalid(label);
    return value;
};
const angle = value => ((value % 360) + 360) % 360;

export const defaultState = () => ({version: VERSION,
    scene: {enabled: false,
        environmentMode: 'sky',
        backgroundMode: 'sky',
        backgroundColor: '#edf2f7',
        elevation: 35,
        azimuth: 135,
        environmentName: '',
        environmentBackground: true,
        intensity: 1,
        rotation: 0,
        ambientIntensity: 1.5,
        directionalIntensity: 3,
        lightPosition: [200, 400, 300],
        rendering: {quality: 'balanced', resolutionScale: 1, exposure: 1, shadows: false, toneMapping: 'aces'}},
    camera: {position: [300, 220, 420],
        angles: [-Math.atan2(300, 420) * 180 / Math.PI, -Math.atan2(220, Math.hypot(300, 420)) * 180 / Math.PI, 0],
        fov: 45,
        near: 0.1,
        far: 100000,
        target: [0, 0, 0],
        mouseMode: 'off'},
    objects: [],
    lights: [],
    selection: {kind: 'scene', name: '主场景'}});

const materials = value => {
    const slots = object(value, '材质');
    if (Object.keys(slots).length > 256) throw invalid('材质数量');
    return Object.fromEntries(Object.entries(slots).map(([slot, material]) => {
        if (slot.length > 128) throw invalid('材质部件名称');
        const source = object(material, '材质');
        const state = {};
        if (own(source, 'color')) state.color = color(source.color, '#ffffff');
        for (const key of ['opacity', 'roughness', 'metalness']) {
            if (own(source, key)) state[key] = number(source[key], 1, 0, 1);
        }
        for (const key of ['wireframe', 'transparent']) {
            if (own(source, key)) state[key] = boolean(source[key], false);
        }
        if (own(source, 'side')) state.side = choice(source.side, 'front', ['front', 'back', 'double']);
        if (own(source, 'texture')) state.texture = name(source.texture, '', true);
        for (const key of ['repeatX', 'repeatY', 'offsetX', 'offsetY']) {
            if (own(source, key)) state[key] = number(source[key], 0, -1000, 1000);
        }
        return [slot, state];
    }));
};
const model = value => {
    const entry = object(value, '物体');
    const source = object(entry.source, '物体来源');
    const type = choice(source.type, 'primitive', ['primitive', 'asset']);
    const result = {name: name(entry.name),
        source: type === 'primitive' ? {type,
            shape: choice(source.shape, 'box', ['box', 'sphere', 'plane']),
            color: color(source.color, '#4c97ff')} : {type,
            assetName: name(source.assetName),
            size: number(source.size, 100, 0.001, 100000)},
        position: vector(entry.position, [0, 0, 0]),
        rotation: vector(entry.rotation, [0, 0, 0]),
        scale: vector(entry.scale, [1, 1, 1], -10000, 10000),
        visible: boolean(entry.visible, true)};
    if (own(entry, 'materialOverrides')) result.materialOverrides = materials(entry.materialOverrides);
    return result;
};
const light = value => {
    const entry = object(value, '光源');
    const type = choice(entry.type, 'point', ['ambient', 'hemisphere', 'directional', 'point', 'spot']);
    return {name: name(entry.name),
        type,
        color: color(entry.color, '#ffffff'),
        intensity: number(entry.intensity, type === 'point' || type === 'spot' ? 100000 : 1, 0, 1000000000),
        position: vector(entry.position, type === 'directional' ? [200, 400, 300] : [0, 200, 200]),
        target: vector(entry.target, [0, 0, 0]),
        distance: number(entry.distance, 0, 0, 1000000),
        decay: number(entry.decay, 2, 0, 10),
        angle: number(entry.angle, 45, 1, 90),
        penumbra: number(entry.penumbra, 0.2, 0, 1),
        visible: boolean(entry.visible, true)};
};
const entries = (value, max, normalize, label) => {
    if (typeof value === 'undefined') return [];
    if (!Array.isArray(value) || value.length > max) throw invalid(`${label}数量（最多 ${max}）`);
    const names = new Set();
    return value.map(item => {
        const entry = normalize(item);
        if (names.has(entry.name)) throw invalid(`${label}重名`);
        names.add(entry.name);
        return entry;
    });
};

export const normalizeState = state => {
    plainJSON(state);
    const input = object(state, '状态');
    if (typeof input.version !== 'undefined' && input.version !== VERSION) throw invalid('版本');
    const defaults = defaultState();
    const scene = object(input.scene, '场景');
    const rendering = object(scene.rendering, '渲染');
    const camera = object(input.camera, '相机');
    const near = number(camera.near, defaults.camera.near, 0.001, 999999999);
    const far = Math.max(near + 0.001, number(camera.far, defaults.camera.far, 0.002, 1000000000));
    const angles = vector(camera.angles, defaults.camera.angles, -1000000, 1000000, ['yaw', 'pitch', 'roll']);
    angles[1] = Math.max(-89, Math.min(89, angles[1]));
    const result = {version: VERSION,
        scene: {enabled: boolean(scene.enabled, false),
            environmentMode: choice(scene.environmentMode, 'sky', ['sky', 'hdr', 'off']),
            backgroundMode: choice(scene.backgroundMode, 'sky', ['sky', 'solid', 'hdr']),
            backgroundColor: color(scene.backgroundColor, defaults.scene.backgroundColor),
            elevation: number(scene.elevation, 35, -90, 90),
            azimuth: angle(number(scene.azimuth, 135, -1000000, 1000000)),
            environmentName: name(scene.environmentName, '', true),
            environmentBackground: boolean(scene.environmentBackground, true),
            intensity: number(scene.intensity, 1, 0, 20),
            rotation: angle(number(scene.rotation, 0, -1000000, 1000000)),
            ambientIntensity: number(scene.ambientIntensity, 1.5, 0, 20),
            directionalIntensity: number(scene.directionalIntensity, 3, 0, 20),
            lightPosition: vector(scene.lightPosition, defaults.scene.lightPosition),
            rendering: {quality: choice(rendering.quality, 'balanced', ['fast', 'balanced', 'high']),
                resolutionScale: number(rendering.resolutionScale, 1, 0.5, 2),
                exposure: number(rendering.exposure, 1, 0, 5),
                shadows: boolean(rendering.shadows, false),
                toneMapping: choice(rendering.toneMapping, 'aces', ['aces', 'neutral', 'none'])}},
        camera: {position: vector(camera.position, defaults.camera.position),
            angles,
            fov: number(camera.fov, 45, 1, 179),
            near,
            far,
            target: vector(camera.target, defaults.camera.target),
            mouseMode: choice(camera.mouseMode, 'off', ['off', 'orbit', 'look'])},
        objects: entries(input.objects, MAX_EDITOR_OBJECTS, model, '物体'),
        lights: entries(input.lights, MAX_EDITOR_LIGHTS, light, '光源'),
        selection: {...defaults.selection}};
    const selected = object(input.selection, '选择');
    const kind = choice(selected.kind, 'scene', ['scene', 'camera', 'model', 'light']);
    if (kind === 'scene' || kind === 'camera') result.selection = {kind, name: kind === 'scene' ? '主场景' : '主相机'};
    else {
        const selectedName = name(selected.name, '', true);
        if (result[kind === 'model' ? 'objects' : 'lights'].some(entry => entry.name === selectedName)) {
            result.selection = {kind, name: selectedName};
        }
    }
    if (new TextEncoder().encode(JSON.stringify(result)).byteLength > MAX_EDITOR_STATE_BYTES) {
        throw invalid('状态大小（最多 512 KB）');
    }
    return result;
};

const storedState = runtime => {
    try {
        const extension = runtime.extensionStorage && runtime.extensionStorage.planet3d;
        const state = extension && extension.editorState;
        if (!record(state) || state.version !== VERSION) return null;
        return normalizeState(state);
    } catch (error) {
        return null;
    }
};
export const readState = runtime => storedState(runtime) || defaultState();
export const hasStored3DState = runtime => Boolean(storedState(runtime));
export const saveState = (runtime, state) => {
    const clean = normalizeState(state);
    const storage = runtime.extensionStorage || {};
    const extension = storage.planet3d || {};
    let unchanged = false;
    try {
        unchanged = JSON.stringify(extension.editorState) === JSON.stringify(clean);
    } catch (error) {
        // A valid edit can replace corrupt state from an imported project.
    }
    if (unchanged) return clean;
    runtime.extensionStorage = {...storage, planet3d: {...extension, editorState: clean}};
    if (runtime.emitProjectChanged) runtime.emitProjectChanged();
    // The caller's returned value is as detached as readState's result.
    return normalizeState(clean);
};
