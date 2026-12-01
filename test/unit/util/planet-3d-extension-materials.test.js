import EventEmitter from 'events';
import {BoxGeometry, Group, Mesh, MeshStandardMaterial, Texture} from 'three';
import {Planet3DExtension} from '../../../src/lib/planet-3d-extension';
import * as materials from '../../../src/lib/planet-3d-materials';
import * as textures from '../../../src/lib/planet-3d-texture-assets';
import {materialOverrides} from '../../../src/lib/planet-3d-material-state';
import {disposeModel} from '../../../src/lib/planet-3d-model-utils';

class Scene {
    constructor () {
        this.objects = new Map();
        this.disposed = false;
        this.invalidate = jest.fn();
    }
    createObject (name, shape, color) {
        if (this.objects.has(name)) disposeModel(this.objects.get(name));
        this.objects.set(name, new Mesh(new BoxGeometry(), new MeshStandardMaterial({color})));
    }
    object (name) {
        if (!this.objects.has(name)) throw new Error('找不到物体');
        return this.objects.get(name);
    }
    dispose () {
        if (this.disposed) return;
        this.disposed = true;
        for (const object of this.objects.values()) disposeModel(object);
        this.objects.clear();
    }
}
const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((done, fail) => {
        resolve = done;
        reject = fail;
    });
    return {promise, resolve, reject};
};
const setup = async options => {
    const runtime = Object.assign(new EventEmitter(), {extensionStorage: {}, emitProjectChanged: jest.fn()});
    const extension = new Planet3DExtension(runtime, {
        loadScene: () => Promise.resolve({default: Scene}),
        loadMaterials: () => Promise.resolve(materials),
        ...options
    });
    await extension.createObject({NAME: 'cube', SHAPE: 'box', COLOR: '#ffffff'});
    return {runtime, extension, scene: extension.scene, object: extension.scene.object('cube')};
};
const pixels = () => ({width: 2, height: 2, close: jest.fn()});
const png = () => {
    const data = new Uint8Array(24);
    data.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
    new DataView(data.buffer).setUint32(16, 2);
    new DataView(data.buffer).setUint32(20, 2);
    return {mime: 'image/png', filename: 'texture.png', data};
};
const flushUntil = async condition => {
    for (let tick = 0; tick < 40 && !condition(); tick++) await Promise.resolve();
    expect(condition()).toBe(true);
};
afterEach(() => jest.restoreAllMocks());

test('the material editor follows the plugin manager selection without native roles', async () => {
    const {extension} = await setup();
    await extension.createObject({NAME: 'second', SHAPE: 'box', COLOR: '#ffffff'});
    await extension.materialTools();
    extension.manager = {selectedId: 'model:second'};
    expect(extension.editorObjects().map(object => object.name)).toEqual(['second', 'cube']);
    expect(extension.boundEntityExists({}, {})).toBe(true);
    extension.reset();
});

test('editor commits persist and mark dirty only after a successful material application', async () => {
    const {runtime, extension, object, scene} = await setup();
    const before = object.material;
    await expect(extension.commitMaterial('cube', '0:0', {color: 'invalid'})).rejects.toThrow('颜色');
    expect(object.material).toBe(before);
    expect(materialOverrides(runtime, 'cube')).toEqual([]);
    expect(runtime.emitProjectChanged).not.toHaveBeenCalled();
    await extension.commitMaterial('cube', '0:0', {color: '#123456', roughness: 0.2, metalness: 0.6});
    expect(object.material.color.getHexString()).toBe('123456');
    expect(materialOverrides(runtime, 'cube')).toEqual([['0:0', expect.objectContaining({
        color: '#123456', roughness: 0.2, metalness: 0.6
    })]]);
    expect(runtime.emitProjectChanged).toHaveBeenCalledTimes(1);
    expect(scene.invalidate).toHaveBeenCalledTimes(1);
    expect(extension.result()).toBe('材质已应用并保存到作品');
    extension.reset();
});

test('override capacity failures are validated before modifying a live material', async () => {
    const {runtime, extension, object} = await setup();
    runtime.extensionStorage = {planet3d: {materialOverrides: Object.fromEntries(
        Array.from({length: 256}, (_, index) => [`saved${index}`, {'0:0': {color: '#ffffff'}}])
    )}};
    const before = object.material;
    const storage = runtime.extensionStorage;
    await expect(extension.commitMaterial('cube', '0:0', {color: '#ff0000'})).rejects.toThrow('256');
    expect(object.material).toBe(before);
    expect(object.material.color.getHexString()).toBe('ffffff');
    expect(runtime.extensionStorage).toBe(storage);
    expect(runtime.emitProjectChanged).not.toHaveBeenCalled();
    extension.reset();
});

test('newly created objects restore saved material overrides without changing project storage', async () => {
    const {runtime, extension, object} = await setup();
    await extension.commitMaterial('cube', '0:0', {color: '#137ca8', roughness: 0.15, side: 'back'});
    const storage = runtime.extensionStorage;
    runtime.emitProjectChanged.mockClear();
    runtime.emit('PROJECT_STOP_ALL');
    await extension.createObject({NAME: 'cube', SHAPE: 'box', COLOR: '#ffffff'});
    const restored = extension.scene.object('cube');
    expect(restored).not.toBe(object);
    expect(materials.readMaterial(restored, '0:0')).toMatchObject({
        color: '#137ca8', roughness: 0.15, side: 'back'
    });
    expect(runtime.extensionStorage).toBe(storage);
    expect(runtime.emitProjectChanged).not.toHaveBeenCalled();
    extension.reset();
});

test('single-slot editor commits preserve other slots that share the original material', async () => {
    const {runtime, extension, scene} = await setup();
    const shared = new MeshStandardMaterial({color: '#ffffff'});
    const root = new Group();
    const first = new Mesh(new BoxGeometry(), shared);
    const second = new Mesh(new BoxGeometry(), shared);
    root.add(first, second);
    scene.objects.set('multi', root);
    const dispose = jest.spyOn(shared, 'dispose');
    await extension.commitMaterial('multi', '0:0', {color: '#ff0000', roughness: 0.3});
    expect(first.material.color.getHexString()).toBe('ff0000');
    expect(second.material).toBe(shared);
    expect(second.material.color.getHexString()).toBe('ffffff');
    expect(dispose).not.toHaveBeenCalled();
    expect(materialOverrides(runtime, 'multi').map(([part]) => part)).toEqual(['0:0']);
    extension.reset();
});

test('numeric, color, style and texture-transform blocks operate on real Three materials without editor overrides',
    async () => {
        const {runtime, extension, object} = await setup();
        const image = pixels();
        object.material.map = new Texture(image);
        await extension.setMaterialColor({NAME: 'cube', PART: '0:0', COLOR: '#f0a102'});
        await extension.setMaterialNumber({NAME: 'cube', PART: '0:0', PROPERTY: 'roughness', VALUE: 0.25});
        await extension.setMaterialNumber({NAME: 'cube', PART: '0:0', PROPERTY: 'metalness', VALUE: 3});
        await extension.setMaterialNumber({NAME: 'cube', PART: '0:0', PROPERTY: 'opacity', VALUE: 0.4});
        await extension.setMaterialStyle({NAME: 'cube', PART: '0:0', SIDE: 'double', WIRE: 'on'});
        await extension.setTextureTransform({NAME: 'cube', PART: '0:0', X: 2, Y: 3, OX: 0.1, OY: 0.2});
        const state = JSON.parse(await extension.materialInfo({NAME: 'cube', PART: '0:0'}));
        expect(state).toMatchObject({color: '#f0a102',
            roughness: 0.25,
            metalness: 1,
            opacity: 0.4,
            transparent: true,
            side: 'double',
            wireframe: true,
            texture: '__original__',
            repeatX: 2,
            repeatY: 3,
            offsetX: 0.1,
            offsetY: 0.2});
        await extension.setMaterialNumber({NAME: 'cube', PART: '0:0', PROPERTY: 'invalid', VALUE: 1});
        expect(extension.result()).toContain('请选择');
        expect(materialOverrides(runtime, 'cube')).toEqual([]);
        expect(runtime.emitProjectChanged).not.toHaveBeenCalled();
        extension.reset();
        expect(image.close).toHaveBeenCalledTimes(1);
    });

test('opening the editor emits its extension instance and exposes slot IDs plus the all-material option', async () => {
    const {runtime, extension} = await setup();
    const open = jest.fn();
    runtime.on('PLANET_3D_MATERIAL_EDITOR', open);
    await extension.openMaterialEditor();
    expect(open).toHaveBeenCalledWith(extension);
    expect(extension.editorObjects()).toEqual([{name: 'cube',
        parts: [
            {id: '0:0', name: expect.any(String)}, {id: '', name: '全部材质'}
        ]}]);
    expect(await extension.readMaterialState('cube', '0:0')).toMatchObject({color: '#ffffff', texture: ''});
    expect(runtime.emitProjectChanged).not.toHaveBeenCalled();
    extension.reset();
});

test('all-material texture commits decode when other slots differ even if the first already has the requested asset',
    async () => {
        const {runtime, extension, scene} = await setup();
        const root = new Group();
        root.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()),
            new Mesh(new BoxGeometry(), new MeshStandardMaterial()));
        materials.applyMaterial(root, '0:0', {texture: 'A'}, new Texture(pixels()));
        materials.applyMaterial(root, '1:0', {texture: 'B'}, new Texture(pixels()));
        scene.objects.set('multi', root);
        extension.textureAssets.register('A', png());
        runtime.emitProjectChanged.mockClear();
        const decoded = new Texture(pixels());
        const dispose = jest.spyOn(decoded, 'dispose');
        const parse = jest.spyOn(textures, 'parseTexture').mockResolvedValue(decoded);
        await extension.commitMaterial('multi', '', {texture: 'A'});
        expect(parse).toHaveBeenCalledTimes(1);
        expect(materials.readMaterial(root, '0:0').texture).toBe('A');
        expect(materials.readMaterial(root, '1:0').texture).toBe('A');
        expect(dispose).toHaveBeenCalledTimes(1);
        expect(decoded.image.close).not.toHaveBeenCalled();
        expect(runtime.emitProjectChanged).toHaveBeenCalledTimes(1);
        extension.reset();
        expect(decoded.image.close).toHaveBeenCalledTimes(1);
    });

test('texture decoding cannot apply to a same-name replacement or write its material override', async () => {
    const {runtime, extension, scene, object} = await setup();
    extension.textureAssets.register('grid', png());
    runtime.emitProjectChanged.mockClear();
    await extension.materialTools();
    const pending = deferred();
    const parse = jest.spyOn(textures, 'parseTexture').mockImplementation(() => pending.promise);
    const applying = extension.commitMaterial('cube', '0:0', {texture: 'grid'});
    await flushUntil(() => parse.mock.calls.length === 1);
    scene.createObject('cube', 'box', 0xffffff);
    const replacement = scene.object('cube');
    const decoded = new Texture(pixels());
    const dispose = jest.spyOn(decoded, 'dispose');
    pending.resolve(decoded);
    await expect(applying).rejects.toThrow('物体已更换');
    expect(replacement).not.toBe(object);
    expect(replacement.material.map).toBeNull();
    expect(materialOverrides(runtime, 'cube')).toEqual([]);
    expect(runtime.emitProjectChanged).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(decoded.image.close).toHaveBeenCalledTimes(1);
    extension.reset();
});

test('late preview creation is disposed after project change and never touches the next project storage', async () => {
    const pending = deferred();
    const create = jest.fn(() => pending.promise);
    const {runtime, extension} = await setup({
        loadPreview: () => Promise.resolve({default: {create}})
    });
    const preview = extension.createMaterialPreview('cube', {});
    await flushUntil(() => create.mock.calls.length === 1);
    runtime.extensionStorage = {};
    runtime.emit('PROJECT_LOADED');
    await extension.createObject({NAME: 'cube', SHAPE: 'box', COLOR: '#ffffff'});
    const instance = {dispose: jest.fn()};
    pending.resolve(instance);
    await expect(preview).rejects.toThrow('场景');
    expect(instance.dispose).toHaveBeenCalledTimes(1);
    expect(runtime.extensionStorage).toEqual({});
    expect(runtime.emitProjectChanged).not.toHaveBeenCalled();
    extension.reset();
});

test('a late texture decode is closed after a new project replaces the runtime storage', async () => {
    const {runtime, extension} = await setup();
    extension.textureAssets.register('grid', png());
    runtime.emitProjectChanged.mockClear();
    await extension.materialTools();
    const pending = deferred();
    const parse = jest.spyOn(textures, 'parseTexture').mockImplementation(() => pending.promise);
    const applying = extension.commitMaterial('cube', '0:0', {texture: 'grid'});
    await flushUntil(() => parse.mock.calls.length === 1);
    runtime.extensionStorage = {planet3d: {newProject: true}};
    runtime.emit('PROJECT_LOADED');
    await extension.createObject({NAME: 'cube', SHAPE: 'box', COLOR: '#ffffff'});
    const decoded = new Texture(pixels());
    const dispose = jest.spyOn(decoded, 'dispose');
    pending.resolve(decoded);
    await expect(applying).rejects.toThrow('场景');
    expect(extension.scene.object('cube').material.map).toBeNull();
    expect(runtime.extensionStorage).toEqual({planet3d: {newProject: true}});
    expect(runtime.emitProjectChanged).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(decoded.image.close).toHaveBeenCalledTimes(1);
    extension.reset();
});

test('opening an editor after asynchronous module load does not reopen it in a different project', async () => {
    const pending = deferred();
    const {runtime, extension} = await setup({loadMaterials: () => pending.promise});
    const open = jest.fn();
    runtime.on('PLANET_3D_MATERIAL_EDITOR', open);
    const opening = extension.openMaterialEditor();
    runtime.extensionStorage = {};
    runtime.emit('PROJECT_LOADED');
    pending.resolve(materials);
    await opening;
    expect(open).not.toHaveBeenCalled();
    expect(runtime.extensionStorage).toEqual({});
    extension.reset();
});

test('editing a number while keeping the same texture does not decode or replace its existing map', async () => {
    const {runtime, extension, object} = await setup();
    const image = pixels();
    materials.applyMaterial(object, '0:0', {texture: 'grid'}, new Texture(image));
    const previous = object.material.map;
    const parse = jest.spyOn(textures, 'parseTexture');
    await extension.commitMaterial('cube', '0:0', {roughness: 0.3, texture: 'grid'});
    expect(parse).not.toHaveBeenCalled();
    expect(object.material.map).toBe(previous);
    expect(runtime.emitProjectChanged).toHaveBeenCalledTimes(1);
    extension.reset();
    expect(image.close).toHaveBeenCalledTimes(1);
});
