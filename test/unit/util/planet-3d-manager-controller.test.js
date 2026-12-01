import EventEmitter from 'events';
import {Color, PerspectiveCamera, Scene as ThreeScene} from 'three';
import Controller, {entityId} from '../../../src/lib/planet-3d-manager-controller';
import Planet3DScene from '../../../src/lib/planet-3d-scene';
import Planet3DCamera from '../../../src/lib/planet-3d-camera';
import Planet3DLights from '../../../src/lib/planet-3d-lights';
import * as models from '../../../src/lib/planet-3d-model-loader';
import * as editing from '../../../src/lib/planet-3d-object-edit';
import * as materials from '../../../src/lib/planet-3d-materials';
import {defaultState, saveState} from '../../../src/lib/planet-3d-project-state';

const deferred = () => {
    let resolve;
    const promise = new Promise(done => {
        resolve = done;
    });
    return {promise, resolve};
};
const flush = async () => {
    for (let index = 0; index < 12; index++) await Promise.resolve();
};
class Scene {
    constructor () {
        this.scene = new ThreeScene();
        this.objects = new Map();
        this.camera = new PerspectiveCamera(45, 4 / 3, 0.1, 100000);
        this.camera.position.set(300, 220, 420);
        this.camera.lookAt(0, 0, 0);
        this.invalidate = jest.fn();
        this.cameraControl = new Planet3DCamera(this.camera, {invalidate: this.invalidate});
        this.lights = new Planet3DLights(this.scene, this.invalidate);
        this.ambient = this.lights.ambient;
        this.light = this.lights.light;
        this.disposed = false;
        const environment = {mode: 'sky',
            backgroundMode: 'sky',
            solidColor: new Color(0xedf2f7),
            elevation: 35,
            azimuth: 135,
            intensity: 1,
            rotation: 0,
            assetName: '',
            setSky: jest.fn((elevation, azimuth) => Object.assign(environment,
                {mode: 'sky', backgroundMode: 'sky', elevation, azimuth})),
            setBackground: jest.fn(color => {
                environment.solidColor.set(color);
                environment.backgroundMode = 'solid';
            }),
            setIntensity: jest.fn(intensity => {
                environment.intensity = intensity;
            }),
            setRotation: jest.fn(rotation => {
                environment.rotation = rotation;
            }),
            clearEnvironment: jest.fn(() => Object.assign(environment, {mode: 'off', backgroundMode: 'solid'}))};
        this.environment = environment;
        this.renderSettings = {...defaultState().scene.rendering};
        this.setRenderSettings = jest.fn(settings => {
            this.renderSettings = {...this.renderSettings, ...settings};
        });
        this.snapshots = {capture: jest.fn(() => Promise.resolve({data: Uint8Array.from([137, 80, 78, 71]),
            width: 160,
            height: 160}))};
    }
    dispose () {
        if (this.disposed) return;
        this.disposed = true;
        this.clear();
        this.lights.dispose();
        this.cameraControl.dispose();
    }
}
for (const method of ['createObject', 'addModel', 'object', 'deleteObject', 'clear', 'setPosition',
    'setRotation', 'setScale', 'setColor', 'setVisible', 'setBackground', 'setLighting', 'setLightPosition']) {
    Scene.prototype[method] = Planet3DScene.prototype[method];
}
const setup = () => {
    const native = {id: 'native-sprite', name: '保留角色', extensionStorage: {planet3d: {binding: {kind: 'model'}}}};
    const runtime = Object.assign(new EventEmitter(), {extensionStorage: {},
        targets: [native],
        emitProjectChanged: jest.fn()});
    const bundle = {format: 'obj',
        filename: 'triangle.obj',
        data: 'v 0 0 0\nv 10 0 0\nv 0 10 0\nf 1 2 3\n',
        files: {}};
    const extension = {runtime,
        generation: 0,
        scene: null,
        modelJobs: new Set(),
        modelAssets: {get: jest.fn(() => bundle)},
        loadModels: jest.fn(() => Promise.resolve(models)),
        loadEditing: jest.fn(() => Promise.resolve(editing)),
        materialTools: jest.fn(() => Promise.resolve(materials)),
        openMaterialEditor: jest.fn(() => Promise.resolve()),
        persistManagerState: jest.fn(() => Promise.resolve())};
    extension.withScene = operation => Promise.resolve().then(() => {
        if (!extension.scene) extension.scene = new Scene();
        return operation(extension.scene);
    });
    extension.closeScene = () => {
        extension.generation++;
        for (const job of extension.modelJobs) job.controller.abort();
        extension.modelJobs.clear();
        if (extension.scene) extension.scene.dispose();
        extension.scene = null;
    };
    extension.createScene = () => {
        extension.closeScene();
        return extension.withScene(() => {});
    };
    extension.newModelJob = () => {
        const job = {controller: new AbortController()};
        extension.modelJobs.add(job);
        return job;
    };
    extension.setEnvironment = args => {
        const env = extension.scene.environment;
        env.mode = 'hdr';
        env.assetName = args.ENVIRONMENT;
        env.backgroundMode = args.MODE === 'lighting' ? 'sky' : 'hdr';
        return Promise.resolve();
    };
    extension.applyMaterialState = (name, part, state, persist, scene) =>
        Promise.resolve(materials.applyMaterial(scene.object(name), part, state));
    const controller = new Controller(extension);
    return {controller, extension, runtime, native};
};

test('inactive manager has fixed scene/camera rows and reads safe defaults without touching native roles', () => {
    const {controller, runtime, native} = setup();
    expect(controller.selectedId).toBe('scene');
    expect(controller.list()).toEqual([
        {id: 'scene', kind: 'scene', name: '主场景', type: 'scene', exists: false, visible: false},
        {id: 'camera', kind: 'camera', name: '主相机', type: 'camera', exists: false, visible: false}
    ]);
    expect(controller.read('camera').position).toEqual({x: 300, y: 220, z: 420});
    expect(runtime.targets).toEqual([native]);
    expect(runtime.emitProjectChanged).not.toHaveBeenCalled();
});

test('primitive, asset and light creation use the real Three scene and persist successful edits once', async () => {
    const {controller, extension, runtime, native} = setup();
    const notify = jest.fn(); runtime.on('PLANET_3D_MANAGER_CHANGED', notify);
    const box = await controller.createPrimitive({name: '盒子', shape: 'box', color: '#abc'});
    const asset = await controller.createAsset({name: '三角', assetName: 'triangle', size: 75});
    const lamp = await controller.createLight({name: '点光', type: 'point', color: '#ff8800', intensity: 50000});
    expect(box).toBe(entityId('model', '盒子'));
    expect(controller.read(box).color).toBe('#aabbcc');
    expect(controller.read(asset).source).toEqual({type: 'asset', assetName: 'triangle', size: 75});
    expect(controller.read(lamp)).toMatchObject({kind: 'light', type: 'point', intensity: 50000});
    expect(extension.scene.objects.get('三角').isGroup).toBe(true);
    expect(extension.persistManagerState).toHaveBeenCalledTimes(3);
    expect(notify).toHaveBeenCalledTimes(3);
    expect(runtime.targets).toEqual([native]);
    extension.closeScene();
});

test('one apply can change transforms, visibility and name while collisions fail before changing the object',
    async () => {
        const {controller, extension} = setup();
        const id = await controller.createPrimitive({name: '原名'});
        await controller.createPrimitive({name: '占用'});
        await expect(controller.update(id, {name: '占用', position: {x: 999}})).rejects.toThrow('已存在');
        expect(controller.read(id).position.x).toBe(0);
        await controller.select(id);
        const renamed = await controller.update(id, {name: '新名',
            position: {x: 10, y: 20, z: 30},
            rotation: {y: 90},
            scale: {x: 2},
            visible: false,
            color: '#223344'});
        expect(renamed).toBe(entityId('model', '新名'));
        expect(controller.selectedId).toBe(renamed);
        expect(controller.read(renamed)).toMatchObject({visible: false,
            color: '#223344',
            position: {x: 10, y: 20, z: 30},
            rotation: {x: 0, y: 90, z: 0},
            scale: {x: 2, y: 1, z: 1}});
        expect(extension.scene.objects.has('原名')).toBe(false);
        extension.closeScene();
    });

test('camera and light inspectors apply their real domain APIs and preserve independent background/reflection modes',
    async () => {
        const {controller, extension} = setup();
        await controller.createScene();
        await controller.update('camera', {position: {x: 100, y: 150, z: 200},
            angles: {yaw: 20, pitch: 10, roll: 5},
            fov: 60,
            near: 0.5,
            far: 50000,
            mouseMode: 'orbit'});
        expect(controller.read('camera')).toMatchObject({position: {x: 100, y: 150, z: 200},
            fov: 60,
            near: 0.5,
            far: 50000,
            mouseMode: 'orbit'});
        expect(controller.read('camera').angles.yaw).toBeCloseTo(20);
        const light = await controller.createLight({name: '灯'});
        await controller.update(light, {type: 'spot',
            target: {x: 50},
            position: {z: 250},
            intensity: 150000,
            angle: 30,
            penumbra: 0.6,
            distance: 800,
            visible: false});
        expect(controller.read(light)).toMatchObject({type: 'spot',
            target: {x: 50, y: 0, z: 0},
            intensity: 150000,
            angle: 30,
            penumbra: 0.6,
            distance: 800,
            visible: false});
        await controller.update('scene', {background: '#112233'});
        expect(extension.scene.environment.backgroundMode).toBe('solid');
        await controller.update('scene', {background: '#112233', environment: {mode: 'sky', intensity: 3}});
        expect(extension.scene.environment.mode).toBe('sky');
        expect(extension.scene.environment.backgroundMode).toBe('solid');
        await controller.update('scene', {environment: {mode: 'hdr', assetName: 'studio', asBackground: false}});
        expect(controller.read('scene').environment).toMatchObject({mode: 'hdr',
            assetName: 'studio',
            asBackground: false});
        extension.closeScene();
    });

test('duplicate owns independent resources and rename/delete move only the corresponding material override entry',
    async () => {
        const {controller, extension, runtime} = setup();
        const id = await controller.createPrimitive({name: '源'});
        runtime.extensionStorage = {other: {value: 1},
            planet3d: {materialOverrides: {
                源: {'0:0': {color: '#334455'}}, untouched: {'0:0': {opacity: 0.4}}
            }}};
        const copy = await controller.duplicate(id, '副本');
        const original = extension.scene.object('源');
        const cloned = extension.scene.object('副本');
        expect(cloned.geometry).not.toBe(original.geometry);
        expect(cloned.material).not.toBe(original.material);
        const renamed = await controller.rename(id, '改名');
        expect(runtime.extensionStorage.planet3d.materialOverrides.源).toBeUndefined();
        expect(runtime.extensionStorage.planet3d.materialOverrides.改名).toEqual({'0:0': {color: '#334455'}});
        await controller.delete(renamed);
        expect(runtime.extensionStorage.planet3d.materialOverrides.改名).toBeUndefined();
        expect(runtime.extensionStorage.planet3d.materialOverrides.untouched).toEqual({'0:0': {opacity: 0.4}});
        expect(runtime.extensionStorage.other).toEqual({value: 1});
        expect(controller.read(copy).name).toBe('副本');
        await expect(controller.delete('camera')).rejects.toThrow('不能删除');
        extension.closeScene();
    });

test('snapshot returns a PNG data URL, never persists on reads, and rejects an obsolete snapshot', async () => {
    const {controller, extension} = setup();
    await expect(controller.snapshot('camera')).rejects.toThrow('请先创建');
    const id = await controller.createPrimitive({name: '模型'});
    extension.persistManagerState.mockClear();
    expect(await controller.snapshot(id)).toBe('data:image/png;base64,iVBORw==');
    expect(extension.persistManagerState).not.toHaveBeenCalled();
    const pending = deferred();
    extension.scene.snapshots.capture.mockReturnValueOnce(pending.promise);
    const capture = controller.snapshot(id);
    extension.closeScene();
    pending.resolve({data: Uint8Array.from([1, 2, 3])});
    await expect(capture).rejects.toMatchObject({name: 'AbortError'});
});

test('focus frames the selected entity and material editor opens with that model selected', async () => {
    const {controller, extension} = setup();
    const id = await controller.createPrimitive({name: '模型'});
    await controller.update(id, {position: {x: 200, y: 50, z: 100}});
    await controller.focus(id);
    expect(extension.scene.cameraControl.target.toArray()).toEqual([200, 50, 100]);
    let selectedAtOpen;
    extension.openMaterialEditor.mockImplementation(() => {
        selectedAtOpen = controller.selectedId;
        return Promise.resolve();
    });
    await controller.select('scene');
    await controller.openMaterial(id);
    expect(selectedAtOpen).toBe(id);
    await expect(controller.openMaterial('camera')).rejects.toThrow('请选择模型');
    extension.closeScene();
});

test('camera full-form updates distinguish orbit-center edits from angle edits and retain both when changed together',
    async () => {
        const {controller, extension} = setup();
        await controller.createScene();
        const before = controller.read('camera');
        await controller.update('camera', {position: before.position,
            angles: before.angles,
            target: {x: 100, y: 50, z: -40}});
        expect(controller.read('camera').target).toEqual({x: 100, y: 50, z: -40});
        expect(controller.read('camera').angles.yaw).not.toBe(before.angles.yaw);
        const centered = controller.read('camera');
        await controller.update('camera', {position: centered.position,
            target: centered.target,
            angles: {yaw: 20, pitch: 15, roll: 0}});
        expect(controller.read('camera').angles).toEqual({yaw: 20, pitch: 15, roll: 0});
        const rotated = controller.read('camera');
        expect(rotated.target).not.toEqual(centered.target);
        await controller.update('camera', {position: rotated.position,
            target: {x: -50, y: 10, z: 20},
            angles: {yaw: 30, pitch: 25, roll: 5}});
        expect(controller.read('camera').target).toEqual({x: -50, y: 10, z: 20});
        expect(controller.read('camera').angles).toEqual({yaw: 30, pitch: 25, roll: 5});
        extension.closeScene();
    });

test('rendering-only updates preserve model identity and environment resources and round-trip the render settings',
    async () => {
        const {controller, extension} = setup();
        const id = await controller.createPrimitive({name: '模型'});
        const scene = extension.scene;
        const object = scene.object('模型');
        const rendering = {quality: 'high', resolutionScale: 1.5, exposure: 2, shadows: true, toneMapping: 'neutral'};
        await controller.update('scene', {rendering});
        expect(scene.object('模型')).toBe(object);
        expect(scene.environment.setSky).not.toHaveBeenCalled();
        expect(scene.environment.clearEnvironment).not.toHaveBeenCalled();
        expect(scene.environment.setIntensity).not.toHaveBeenCalled();
        expect(scene.environment.setRotation).not.toHaveBeenCalled();
        expect(scene.setRenderSettings).toHaveBeenCalledWith(rendering);
        expect(controller.read('scene').rendering).toEqual(rendering);
        const state = await controller.snapshotState();
        expect(state.scene.rendering).toEqual(rendering);
        await expect(controller.update('scene', {rendering: {toneMapping: 'invalid'}})).rejects.toThrow('选项');
        extension.closeScene();
        await controller.restore(state);
        expect(controller.read('scene').rendering).toEqual(rendering);
        expect(extension.scene.setRenderSettings).toHaveBeenCalledTimes(1);
        expect(controller.read(id).name).toBe('模型');
        extension.closeScene();
    });

test('lighting-only updates preserve environment and objects and persist the system light settings', async () => {
    const {controller, extension} = setup();
    await controller.createPrimitive({name: '模型'});
    const scene = extension.scene;
    const object = scene.object('模型');
    await controller.update('scene', {lighting: {ambient: 0.7,
        directional: 4.2,
        position: {x: -100, y: 250, z: 80}}});
    expect(controller.read('scene').lighting).toEqual({ambient: 0.7,
        directional: 4.2,
        position: {x: -100, y: 250, z: 80}});
    expect(scene.object('模型')).toBe(object);
    for (const setter of ['setSky', 'clearEnvironment', 'setIntensity', 'setRotation', 'setBackground']) {
        expect(scene.environment[setter]).not.toHaveBeenCalled();
    }
    expect(scene.setRenderSettings).not.toHaveBeenCalled();
    const state = await controller.snapshotState();
    expect(state.scene).toMatchObject({ambientIntensity: 0.7,
        directionalIntensity: 4.2,
        lightPosition: [-100, 250, 80]});
    extension.closeScene();
    extension.persistManagerState.mockClear();
    await controller.restore(state);
    expect(controller.read('scene').lighting).toEqual({ambient: 0.7,
        directional: 4.2,
        position: {x: -100, y: 250, z: 80}});
    expect(extension.persistManagerState).not.toHaveBeenCalled();
    extension.closeScene();
});

test('direct light blocks are included in a manager snapshot even without an inspector edit', async () => {
    const {controller, extension} = setup();
    await controller.createScene();
    extension.scene.setLighting(0.25, 7);
    extension.scene.setLightPosition(123, -45, 678);
    const state = await controller.snapshotState();
    expect(state.scene).toMatchObject({ambientIntensity: 0.25,
        directionalIntensity: 7,
        lightPosition: [123, -45, 678]});
    extension.closeScene();
});

test('late asset parse after stop is disposed and cannot attach to a new scene or persist stale data', async () => {
    const {controller, extension} = setup();
    const parsed = await models.parseModel({format: 'obj', data: 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3'});
    const geometryDispose = jest.spyOn(parsed.object.children[0].geometry, 'dispose');
    const pending = deferred();
    extension.loadModels.mockResolvedValue({...models, parseModel: () => pending.promise});
    const create = controller.createAsset({name: '旧模型', assetName: 'triangle'});
    await flush();
    extension.closeScene();
    await extension.withScene(() => {});
    pending.resolve(parsed);
    await expect(create).rejects.toMatchObject({name: 'AbortError'});
    expect(extension.scene.objects.size).toBe(0);
    expect(geometryDispose).toHaveBeenCalledTimes(1);
    expect(extension.persistManagerState).not.toHaveBeenCalled();
    extension.closeScene();
});

test('an asset name created while parsing is not overwritten by the late manager result', async () => {
    const {controller, extension} = setup();
    const parsed = await models.parseModel({format: 'obj', data: 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3'});
    const pending = deferred();
    extension.loadModels.mockResolvedValue({...models, parseModel: () => pending.promise});
    const create = controller.createAsset({name: '并发', assetName: 'triangle'});
    await flush();
    extension.scene.createObject('并发', 'sphere', 0xff0000);
    const current = extension.scene.object('并发');
    pending.resolve(parsed);
    await expect(create).rejects.toThrow('已存在');
    expect(extension.scene.object('并发')).toBe(current);
    extension.closeScene();
});

test('authored state round-trips primitives, asset sources, materials, lights, camera and HDR with solid background',
    async () => {
        const {controller, extension} = setup();
        const model = await controller.createPrimitive({name: '盒子', shape: 'box', color: '#224466'});
        await controller.createAsset({name: '模型', assetName: 'triangle', size: 125});
        await controller.update(model, {position: {x: 10, y: 20, z: 30}, rotation: {z: 45}, scale: {y: 2}});
        await controller.createLight({name: '光源', type: 'spot', color: '#ffaa33', intensity: 120000});
        await controller.update('scene', {environment: {mode: 'hdr', assetName: 'studio', asBackground: true}});
        await controller.update('scene', {background: '#123456', environment: {intensity: 2, rotation: 90}});
        await controller.select(model);
        const state = await controller.snapshotState();
        expect(state.scene).toMatchObject({enabled: true,
            environmentMode: 'hdr',
            backgroundMode: 'solid',
            environmentName: 'studio',
            backgroundColor: '#123456',
            intensity: 2,
            rotation: 90});
        expect(state.objects[0].materialOverrides['0:0'].color).toBe('#224466');
        extension.closeScene();
        extension.persistManagerState.mockClear();
        await controller.restore(state);
        const restored = await controller.snapshotState();
        expect(restored).toEqual(state);
        expect(extension.persistManagerState).not.toHaveBeenCalled();
        expect(controller.selectedId).toBe(model);
        extension.closeScene();
    });

test.each(['hdr', 'sky'])('restore preserves fallback solid color while the %s background remains visible',
    async mode => {
        const {controller, extension} = setup();
        await controller.createScene();
        await controller.update('scene', {background: '#20252b'});
        if (mode === 'hdr') {
            await controller.update('scene', {environment: {mode: 'hdr', assetName: 'studio', asBackground: true}});
        } else {
            await controller.update('scene', {environment: {mode: 'off'}});
            await controller.update('scene', {environment: {mode: 'sky'}});
        }
        const state = await controller.snapshotState();
        expect(state.scene.backgroundColor).toBe('#20252b');
        expect(state.scene.backgroundMode).toBe(mode);
        extension.closeScene();
        await controller.restore(state);
        expect(extension.scene.environment.backgroundMode).toBe(mode);
        expect(extension.scene.environment.setBackground).not.toHaveBeenCalled();
        expect((await controller.snapshotState()).scene.backgroundColor).toBe('#20252b');
        extension.closeScene();
    });

test('restore aborts after an awaited HDR import and never creates objects in the replacement scene', async () => {
    const {controller, extension} = setup();
    const state = defaultState();
    state.scene = {...state.scene, enabled: true, environmentMode: 'hdr', environmentName: 'studio'};
    state.objects = [{name: '过期',
        source: {type: 'primitive', shape: 'box', color: '#ff0000'},
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        visible: true}];
    const pending = deferred();
    extension.setEnvironment = () => pending.promise;
    const restore = controller.restore(state);
    await flush();
    extension.closeScene();
    await extension.withScene(() => {});
    pending.resolve();
    await expect(restore).rejects.toMatchObject({name: 'AbortError'});
    expect(extension.scene.objects.size).toBe(0);
    expect(controller.restoring).toBe(false);
    expect(extension.persistManagerState).not.toHaveBeenCalled();
    extension.closeScene();
});

test('create/close transitions persist the new generation and selected state can initialize from saved project state',
    async () => {
        const {controller, extension, runtime} = setup();
        extension.persistManagerState.mockImplementation(async () =>
            saveState(runtime, await controller.snapshotState()));
        await controller.createScene();
        expect(extension.generation).toBe(1);
        expect(runtime.extensionStorage.planet3d.editorState.scene.enabled).toBe(true);
        await controller.select('camera');
        expect(new Controller(extension).selectedId).toBe('camera');
        await controller.closeScene();
        expect(extension.generation).toBe(2);
        expect(runtime.extensionStorage.planet3d.editorState.scene.enabled).toBe(false);
    });
