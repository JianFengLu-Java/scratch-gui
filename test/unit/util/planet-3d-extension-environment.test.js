import EventEmitter from 'events';
import {Scene as ThreeScene, Texture} from 'three';
import {Planet3DExtension} from '../../../src/lib/planet-3d-extension';
import Planet3DLights from '../../../src/lib/planet-3d-lights';

const hdr = () => ({filename: 'studio.hdr', data: Uint8Array.from([
    ...Array.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 2\n', value => value.charCodeAt(0)),
    128, 192, 255, 129, 255, 128, 64, 130
])});
class Scene {
    constructor () {
        this.objects = new Map();
        this.environment = {setHDR: jest.fn(), setSky: jest.fn(), clearEnvironment: jest.fn(),
            setIntensity: jest.fn(), setRotation: jest.fn()};
        this.lights = new Planet3DLights(new ThreeScene(), jest.fn());
    }
    dispose () {
        this.disposed = true;
        this.lights.dispose();
    }
}
const setup = options => {
    const runtime = Object.assign(new EventEmitter(), {extensionStorage: {}, emitProjectChanged: jest.fn()});
    const decoded = [];
    const parseHDR = jest.fn(async () => {
        const texture = new Texture();
        jest.spyOn(texture, 'dispose');
        decoded.push(texture);
        return texture;
    });
    const loadScene = jest.fn(async () => ({default: Scene}));
    const extension = new Planet3DExtension(runtime, {loadScene,
        loadHDR: async () => ({parseHDR}), ...options});
    return {runtime, extension, decoded, parseHDR, loadScene};
};

test('native HDR picker opens synchronously, validates before saving, deduplicates names and leaves WebGL unloaded', async () => {
    const pickHDR = jest.fn(async () => ({name: 'studio', bundle: hdr()}));
    const {extension, decoded, runtime, loadScene} = setup({pickHDR});
    const first = extension.importEnvironmentButton();
    expect(pickHDR).toHaveBeenCalledTimes(1);
    await first;
    await extension.importEnvironmentButton();
    expect(JSON.parse(extension.environmentNames())).toEqual(['studio', 'studio (2)']);
    expect(extension.environmentMenu()).toContainEqual({text: 'studio', value: 'studio'});
    expect(decoded.every(texture => texture.dispose.mock.calls.length === 1)).toBe(true);
    expect(loadScene).not.toHaveBeenCalled();
    expect(runtime.emitProjectChanged).toHaveBeenCalledTimes(2);
    runtime.emit('PROJECT_STOP_ALL');
    expect(extension.environmentAssets.has('studio')).toBe(true);
});

test('failed HDR validation leaves the project library unchanged and reports the error', async () => {
    const {extension, runtime} = setup({pickHDR: async () => ({name: 'bad', bundle: hdr()}),
        loadHDR: async () => ({parseHDR: async () => { throw new Error('HDR 数据损坏'); }})});
    await extension.importEnvironmentButton();
    expect(extension.result()).toBe('HDR 数据损坏');
    expect(extension.environmentNames()).toBe('[]');
    expect(runtime.emitProjectChanged).not.toHaveBeenCalled();
});

test('HDR application transfers a fresh texture to the scene, while a later sky request cancels a stale decode', async () => {
    const {extension, decoded} = setup();
    extension.environmentAssets.register('studio', hdr());
    await extension.setEnvironment({ENVIRONMENT: 'studio', MODE: 'lighting'});
    expect(extension.scene.environment.setHDR).toHaveBeenCalledWith(decoded[0], false);
    expect(decoded[0].dispose).not.toHaveBeenCalled();
    let resolve;
    const pendingTexture = new Texture();
    const dispose = jest.spyOn(pendingTexture, 'dispose');
    extension.loadHDR = async () => ({parseHDR: () => new Promise(done => { resolve = done; })});
    const pending = extension.setEnvironment({ENVIRONMENT: 'studio', MODE: 'background'});
    await Promise.resolve();
    await extension.setSky({ELEVATION: 35, AZIMUTH: 135});
    resolve(pendingTexture);
    await pending;
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(extension.scene.environment.setHDR).toHaveBeenCalledTimes(1);
    expect(extension.scene.environment.setSky).toHaveBeenCalledWith(35, 135);
    extension.reset();
    decoded[0].dispose();
});

test('stop cancels a pending native import and never registers stale project resources', async () => {
    let resolve;
    const {extension, runtime} = setup({pickHDR: () => new Promise(done => { resolve = done; })});
    const pending = extension.importEnvironmentButton();
    runtime.emit('PROJECT_STOP_ALL');
    resolve({name: 'old-project', bundle: hdr()});
    await pending;
    expect(extension.environmentNames()).toBe('[]');
    expect(extension.environmentImporting).toBeNull();
});

test('light primitives operate on independent named lights and preserve old default lighting', async () => {
    const {extension, runtime} = setup();
    const addSprite = jest.fn();
    const setEditingTarget = jest.fn();
    runtime.planet3DVM = {addSprite, setEditingTarget};
    const originalTargets = runtime.targets;
    await extension.createLocalLight({NAME: 'lamp', TYPE: 'spot', COLOR: '#ffbb33', INTENSITY: 100000});
    await extension.setNamedLightPosition({NAME: 'lamp', X: 30, Y: 200, Z: 100});
    await extension.setLightTarget({NAME: 'lamp', X: 0, Y: 10, Z: 0});
    await extension.setSpotLight({NAME: 'lamp', ANGLE: 30, PENUMBRA: 0.3});
    await extension.setLightRange({NAME: 'lamp', DISTANCE: 700, DECAY: 2});
    expect(extension.lightExists({NAME: 'lamp'})).toBe(true);
    expect(extension.lightInfo({NAME: 'lamp', PROPERTY: 'intensity'})).toBe(100000);
    expect(extension.lightInfo({NAME: 'lamp', PROPERTY: 'y'})).toBe(200);
    expect(extension.scene.lights.light.intensity).toBe(3);
    expect(addSprite).not.toHaveBeenCalled();
    expect(runtime.planet3DVM.setEditingTarget).toBe(setEditingTarget);
    expect(runtime.targets).toBe(originalTargets);
    const target = {extensionStorage: {planet3d: {binding: {version: 1, kind: 'light', name: 'lamp'}}}};
    expect(extension.boundEntityName({}, {target})).toBe('lamp');
    expect(extension.boundEntityType({}, {target})).toBe('光源');
    expect(extension.boundEntityExists({}, {target})).toBe(true);
    await extension.clearLights();
    expect(extension.lightExists({NAME: 'lamp'})).toBe(false);
    expect(extension.boundEntityExists({}, {target})).toBe(false);
    expect(extension.scene.lights.light.parent).not.toBeNull();
    extension.reset();
    expect(extension.boundEntityName({}, {})).toBe('');
    expect(extension.boundEntityType({}, {})).toBe('');
});
