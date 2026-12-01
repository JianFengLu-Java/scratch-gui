jest.mock('scratch-render-fonts', () => () => ({}), {virtual: true});
import VM from 'scratch-vm/src/virtual-machine';
import JSZip from '@turbowarp/jszip';
import upstreamSb3 from 'scratch-vm/src/serialization/sb3';
import planetSb3 from '../../../src/lib/planet-sb3';
import {defaultState, normalizeState, saveState, readState, hasStored3DState, MAX_EDITOR_OBJECTS, MAX_EDITOR_LIGHTS}
    from '../../../src/lib/planet-3d-project-state';

const runtimeFor = () => ({extensionStorage: {planet3d: {modelLibrary: {sentinel: 'keep'},
    textureLibrary: {sentinel: 'keep'},
    environmentLibrary: {sentinel: 'keep'}}},
emitProjectChanged: jest.fn()});
const primitive = (name = '立方体') => ({name, source: {type: 'primitive', shape: 'box', color: '#369'}});
const authored = () => ({...defaultState(),
    scene: {...defaultState().scene, enabled: true, environmentMode: 'sky', backgroundMode: 'solid'},
    objects: [primitive(), {name: '导入模型',
        source: {type: 'asset', assetName: 'robot', size: 80},
        position: [10, 20, 30],
        rotation: [0, 90, 0],
        scale: [2, 2, 2],
        visible: false,
        materialOverrides: {'0:0': {color: '#ffeedd', roughness: 0.2, metalness: 0.9, texture: '__original__'}}}],
    lights: [{name: '主光',
        type: 'spot',
        color: 0xffcc88,
        intensity: 40000,
        position: [0, 200, 200],
        target: [0, 0, 0],
        distance: 600,
        decay: 2,
        angle: 45,
        penumbra: 0.3,
        visible: true}],
    selection: {kind: 'model', name: '导入模型'}});

test('missing state has complete detached defaults without activating a saved 3D project', () => {
    const runtime = runtimeFor();
    expect(hasStored3DState(runtime)).toBe(false);
    expect(readState(runtime)).toEqual(defaultState());
    expect(readState(runtime)).toMatchObject({version: 1,
        scene: {enabled: false, environmentMode: 'sky'},
        camera: {position: [300, 220, 420], target: [0, 0, 0], fov: 45, near: 0.1, far: 100000},
        objects: [],
        lights: [],
        selection: {kind: 'scene', name: '主场景'}});
    readState(runtime).camera.position[0] = 999;
    expect(readState(runtime).camera.position[0]).toBe(300);
    expect(runtime.emitProjectChanged).not.toHaveBeenCalled();
});

test('authored scenes retain sources, material slots and separate environment/background modes', () => {
    const result = normalizeState(authored());
    expect(result.scene).toMatchObject({enabled: true, environmentMode: 'sky', backgroundMode: 'solid'});
    expect(result.objects[0]).toMatchObject({name: '立方体',
        source: {type: 'primitive', shape: 'box', color: '#336699'},
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        visible: true});
    expect(result.objects[1]).toMatchObject({source: {type: 'asset', assetName: 'robot', size: 80},
        materialOverrides: {'0:0': {texture: '__original__', metalness: 0.9}}});
    expect(result.lights[0]).toMatchObject({type: 'spot', color: '#ffcc88', intensity: 40000});
    expect(result.selection).toEqual({kind: 'model', name: '导入模型'});
});

test('WebGL render settings persist with bounded resolution/exposure and compatible defaults', () => {
    const runtime = runtimeFor();
    expect(readState(runtime).scene.rendering).toEqual({quality: 'balanced',
        resolutionScale: 1,
        exposure: 1,
        shadows: false,
        toneMapping: 'aces'});
    saveState(runtime, {scene: {rendering: {quality: 'high',
        resolutionScale: 10,
        exposure: -2,
        shadows: true,
        toneMapping: 'neutral'}}});
    expect(readState(runtime).scene.rendering).toEqual({quality: 'high',
        resolutionScale: 2,
        exposure: 0,
        shadows: true,
        toneMapping: 'neutral'});
    const saved = runtime.extensionStorage;
    expect(() => saveState(runtime, {scene: {rendering: {toneMapping: 'invalid'}}})).toThrow('无效');
    expect(runtime.extensionStorage).toBe(saved);
});

test('default light settings preserve authored strengths/position and bound imported values', () => {
    const runtime = runtimeFor();
    expect(readState(runtime).scene).toMatchObject({ambientIntensity: 1.5,
        directionalIntensity: 3,
        lightPosition: [200, 400, 300]});
    saveState(runtime, {scene: {ambientIntensity: 0.8,
        directionalIntensity: 4,
        lightPosition: [-120, 300, 700]}});
    expect(readState(runtime).scene).toMatchObject({ambientIntensity: 0.8,
        directionalIntensity: 4,
        lightPosition: [-120, 300, 700]});
    expect(normalizeState({scene: {ambientIntensity: -1,
        directionalIntensity: 100,
        lightPosition: [2e8, -2e8, 0]}}).scene).toMatchObject({ambientIntensity: 0,
        directionalIntensity: 20,
        lightPosition: [1000000, -1000000, 0]});
});

test('finite values are bounded and vectors accept manager object forms without retaining references', () => {
    const source = authored();
    Object.assign(source.scene, {intensity: 100, elevation: -500, azimuth: -90, rotation: 450});
    Object.assign(source.camera, {position: {x: 2e8, y: -2e8, z: 0},
        angles: {yaw: 20, pitch: 180, roll: 5},
        fov: 300,
        near: -1,
        far: -10});
    source.objects[0].scale = [2e8, -2e8, 0];
    source.lights[0].penumbra = -1;
    source.lights[0].decay = 100;
    const result = normalizeState(source);
    expect(result.scene).toMatchObject({intensity: 20, elevation: -90, azimuth: 270, rotation: 90});
    expect(result.camera).toMatchObject({position: [1000000, -1000000, 0],
        angles: [20, 89, 5],
        fov: 179,
        near: 0.001,
        far: 0.002});
    expect(result.objects[0].scale).toEqual([10000, -10000, 0]);
    expect(result.lights[0]).toMatchObject({penumbra: 0, decay: 10});
    source.objects[1].position[0] = 1000;
    expect(result.objects[1].position[0]).toBe(10);
    const projection = normalizeState({camera: {near: 2e9, far: 1}}).camera;
    expect(projection.far).toBeGreaterThan(projection.near);
    expect(projection.far).toBeLessThanOrEqual(1e9);
});

test('only material state properties are retained and invalid selections return to the scene', () => {
    const source = authored();
    source.objects[0].materialOverrides = {'': {color: '#abc',
        opacity: -1,
        transparent: true,
        wireframe: true,
        side: 'double',
        repeatX: 99999,
        offsetY: -99999,
        unknown: {ignored: true}}};
    source.selection.name = 'not-present';
    source.unrecognized = 'ignored';
    const result = normalizeState(source);
    expect(result.objects[0].materialOverrides['']).toEqual({color: '#aabbcc',
        opacity: 0,
        wireframe: true,
        transparent: true,
        side: 'double',
        repeatX: 1000,
        offsetY: -1000});
    expect(result.selection).toEqual({kind: 'scene', name: '主场景'});
    expect(result.unrecognized).toBeUndefined();
});

test('state writes are atomic, preserve asset libraries and dirty the project only when content changes', () => {
    const runtime = runtimeFor();
    const previous = runtime.extensionStorage;
    const result = saveState(runtime, authored());
    expect(runtime.extensionStorage).not.toBe(previous);
    expect(runtime.extensionStorage.planet3d.modelLibrary).toBe(previous.planet3d.modelLibrary);
    expect(runtime.extensionStorage.planet3d.textureLibrary).toBe(previous.planet3d.textureLibrary);
    expect(runtime.extensionStorage.planet3d.environmentLibrary).toBe(previous.planet3d.environmentLibrary);
    expect(hasStored3DState(runtime)).toBe(true);
    result.objects[0].name = 'returned value edited';
    expect(readState(runtime).objects[0].name).toBe('立方体');
    const saved = runtime.extensionStorage;
    saveState(runtime, authored());
    expect(runtime.extensionStorage).toBe(saved);
    expect(runtime.emitProjectChanged).toHaveBeenCalledTimes(1);
    expect(() => saveState(runtime, {objects: [primitive(), primitive()]})).toThrow('重名');
    expect(runtime.extensionStorage).toBe(saved);
    expect(runtime.emitProjectChanged).toHaveBeenCalledTimes(1);
    runtime.extensionStorage = {};
    expect(hasStored3DState(runtime)).toBe(false);
    expect(readState(runtime).objects).toEqual([]);
});

test('unknown versions and malformed stored state fall back without changing the imported data', () => {
    const runtime = runtimeFor();
    for (const state of [{version: 2}, {version: 1, objects: 'wrong'}, {version: 1, camera: {fov: Infinity}}]) {
        runtime.extensionStorage.planet3d.editorState = state;
        expect(hasStored3DState(runtime)).toBe(false);
        expect(readState(runtime)).toEqual(defaultState());
        expect(runtime.extensionStorage.planet3d.editorState).toBe(state);
    }
    const cyclic = {version: 1};
    cyclic.cycle = cyclic;
    runtime.extensionStorage.planet3d.editorState = cyclic;
    expect(readState(runtime)).toEqual(defaultState());
    expect(() => saveState(runtime, authored())).not.toThrow();
    expect(hasStored3DState(runtime)).toBe(true);
});

test('non-JSON instances, cycles, accessors and nonfinite numbers are rejected before writing', () => {
    const runtime = runtimeFor();
    const previous = runtime.extensionStorage;
    const cyclic = {};
    cyclic.self = cyclic;
    const getter = jest.fn(() => 1);
    const accessors = {};
    Object.defineProperty(accessors, 'bad', {get: getter});
    for (const state of [{camera: {fov: NaN}}, {camera: {position: [0, Infinity, 0]}},
        {arbitrary: () => {}}, {arbitrary: new Date()}, {arbitrary: global.BigInt(1)},
        {arbitrary: cyclic}, {arbitrary: accessors}, {camera: {position: Array(3)}}]) {
        expect(() => saveState(runtime, state)).toThrow('无效');
        expect(runtime.extensionStorage).toBe(previous);
    }
    expect(getter).not.toHaveBeenCalled();
    expect(runtime.emitProjectChanged).not.toHaveBeenCalled();
});

test('object/light counts, unique names and the aggregate JSON budget are enforced', () => {
    expect(normalizeState({objects: Array.from({length: MAX_EDITOR_OBJECTS}, (_, index) => primitive(`m${index}`))})
        .objects).toHaveLength(MAX_EDITOR_OBJECTS);
    const tooManyModels = Array.from({length: MAX_EDITOR_OBJECTS + 1}, (_, index) => primitive(`m${index}`));
    expect(() => normalizeState({objects: tooManyModels}))
        .toThrow('256');
    const tooManyLights = Array.from({length: MAX_EDITOR_LIGHTS + 1}, (_, index) => ({name: `l${index}`}));
    expect(() => normalizeState({lights: tooManyLights}))
        .toThrow('32');
    expect(() => normalizeState({lights: [{name: 'light'}, {name: ' light '}]})).toThrow('重名');
    const overrides = Object.fromEntries(Array.from({length: 256}, (_, index) =>
        [`${index}:${'x'.repeat(100)}`, {texture: 'y'.repeat(128), color: '#ffffff'}]));
    expect(() => normalizeState({objects: Array.from({length: 20}, (_, index) =>
        ({...primitive(`m${index}`), materialOverrides: overrides}))})).toThrow('512 KB');
});

const blankProject = () => ({targets: [{isStage: true,
    name: 'Stage',
    variables: {},
    lists: {},
    broadcasts: {},
    blocks: {},
    comments: {},
    currentCostume: 0,
    costumes: [],
    sounds: [],
    volume: 100}],
monitors: [],
extensions: [],
meta: {semver: '3.0.0'}});

test('SB3 preserves an editor-only project with zero 3D blocks or assets and registers its builtin', async () => {
    const vm = new VM();
    try {
        await vm.loadProject(blankProject());
        const state = authored();
        state.objects = [primitive('saved cube')];
        state.scene.backgroundMode = 'solid';
        state.scene.environmentMode = 'sky';
        state.lights = [];
        state.selection = {kind: 'model', name: 'saved cube'};
        saveState(vm.runtime, state);
        expect(upstreamSb3.serialize(vm.runtime).extensions).not.toContain('planet3d');
        const project = planetSb3.serialize(vm.runtime);
        expect(project.extensions).toContain('planet3d');
        expect(project.extensionStorage.planet3d.editorState.objects[0].name).toBe('saved cube');
        expect(project.meta.platform.url).toBe('https://www.letcu.com');
        expect(project.targets).toHaveLength(1);
        expect(Object.keys(project.targets[0].blocks)).toHaveLength(0);
        const zip = new JSZip();
        zip.file('project.json', JSON.stringify(project));
        const archive = await zip.generateAsync({type: 'uint8array'});
        const reopened = JSON.parse(await (await JSZip.loadAsync(archive)).file('project.json').async('string'));
        const result = await planetSb3.deserialize({...reopened, extensions: []}, vm.runtime);
        expect(result.extensions.extensionIDs.has('planet3d')).toBe(true);
        expect(readState(vm.runtime)).toEqual(normalizeState(state));
        expect(result.targets).toHaveLength(1);
        result.targets.forEach(target => target.dispose());
        await vm.loadProject(blankProject());
        expect(hasStored3DState(vm.runtime)).toBe(false);
    } finally {
        vm.quit();
    }
});

test('legacy role metadata cannot activate 3D and importing a sprite leaves global state untouched', async () => {
    const vm = new VM();
    try {
        await vm.loadProject(blankProject());
        const json = {...blankProject().targets[0],
            isStage: false,
            name: 'legacy',
            extensionStorage: {planet3d: {binding: {version: 1, kind: 'model', name: 'kept'},
                thumbnail: {version: 1, assetId: 'legacy-image', name: '模型'}}}};
        saveState(vm.runtime, authored());
        const global = vm.runtime.extensionStorage;
        const result = await planetSb3.deserialize(json, vm.runtime, null, true);
        const target = result.targets[0];
        expect(result.extensions.extensionIDs.has('planet3d')).toBe(false);
        expect(vm.runtime.extensionStorage).toBe(global);
        expect(target.extensionStorage).toBe(json.extensionStorage);
        vm.runtime.addTarget(target);
        const saved = planetSb3.serialize(vm.runtime);
        expect(saved.targets[1].extensionStorage.planet3d).toEqual(json.extensionStorage.planet3d);
        delete vm.runtime.extensionStorage.planet3d.editorState;
        const roleOnly = planetSb3.serialize(vm.runtime);
        expect(roleOnly.extensions).not.toContain('planet3d');
        expect(roleOnly.targets).toHaveLength(2);
        expect(vm.runtime.targets).toContain(target);
    } finally {
        vm.quit();
    }
});
