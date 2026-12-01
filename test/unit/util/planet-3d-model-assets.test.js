jest.mock('scratch-render-fonts', () => () => ({}), {virtual: true});
import EventEmitter from 'events';
import VM from 'scratch-vm/src/virtual-machine';
import {
    Planet3DModelAssets, MAX_MODEL_LIBRARY_BYTES, MAX_MODEL_ASSETS,
    hasStoredModels, normalizeModelPath, readModelFiles, pickModelFiles
} from '../../../src/lib/planet-3d-model-assets';

const runtimeFor = () => Object.assign(new EventEmitter(), {
    extensionStorage: {other: {kept: true}, planet3d: {cameraPreference: 'orbit'}},
    emitProjectChanged: jest.fn()
});
const bundle = (data = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3') => ({
    format: 'obj',
    filename: 'models/triangle.obj',
    data,
    files: {'textures/color.png': new Uint8Array([0, 255, 2, 128])}
});
const fileFor = (path, data = new Uint8Array([1, 2, 3])) => ({
    name: path.split('/').pop(),
    webkitRelativePath: path,
    size: data.byteLength,
    arrayBuffer: jest.fn(() => Promise.resolve(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)))
});

test('model library stores only bounded JSON data and returns detached binary resources', () => {
    const runtime = runtimeFor();
    const assets = new Planet3DModelAssets(runtime);
    assets.register(' 三角形 ', bundle());
    expect(assets.list()).toEqual(['三角形']);
    expect(assets.has('三角形')).toBe(true);
    expect(hasStoredModels(runtime)).toBe(true);
    expect(runtime.extensionStorage.other).toEqual({kept: true});
    expect(runtime.extensionStorage.planet3d.cameraPreference).toBe('orbit');
    const stored = JSON.parse(JSON.stringify(runtime.extensionStorage.planet3d.modelLibrary));
    expect(stored.models.三角形).toMatchObject({format: 'obj', filename: 'models/triangle.obj'});
    expect(stored.models.三角形.data.base64).toEqual(expect.any(String));
    const loaded = assets.get('三角形');
    expect(new TextDecoder().decode(loaded.data)).toBe(bundle().data);
    expect([...loaded.files['textures/color.png']]).toEqual([0, 255, 2, 128]);
    loaded.data.fill(0);
    expect(assets.get('三角形').data[0]).toBe('v'.charCodeAt(0));
    expect(runtime.emitProjectChanged).toHaveBeenCalledTimes(1);
    expect(assets.remove('三角形')).toBe(true);
    expect(assets.remove('三角形')).toBe(false);
    expect(hasStoredModels(runtime)).toBe(false);
    expect(runtime.emitProjectChanged).toHaveBeenCalledTimes(2);
});

test('rejected oversized imports and overfull libraries leave previous assets intact', () => {
    const runtime = runtimeFor();
    const assets = new Planet3DModelAssets(runtime);
    assets.register('saved', bundle());
    const before = runtime.extensionStorage;
    expect(() => assets.register('saved', bundle(new Uint8Array(MAX_MODEL_LIBRARY_BYTES + 1))))
        .toThrow('8 MB');
    expect(runtime.extensionStorage).toBe(before);
    expect(assets.get('saved').data[0]).toBe('v'.charCodeAt(0));
    for (let index = 1; index < MAX_MODEL_ASSETS; index++) assets.register(`model${index}`, bundle());
    expect(() => assets.register('extra', bundle())).toThrow('32');
    expect(assets.list()).toHaveLength(MAX_MODEL_ASSETS);
});

test('model paths cannot persist local absolute paths, traversal, URLs or duplicate normalized resources', () => {
    expect(normalizeModelPath('./textures\\color.png')).toBe('textures/color.png');
    for (const path of ['../a.bin', '/Users/name/model.glb', 'C:\\folder\\model.glb',
        'https://example.org/model.glb', 'blob:123', 'a/../b.bin', 'a?token=secret', 'a\u0000.bin']) {
        expect(() => normalizeModelPath(path)).toThrow();
    }
    const assets = new Planet3DModelAssets(runtimeFor());
    expect(() => assets.register('bad', {...bundle(), files: {'./texture.bin': 'a', 'texture.bin': 'b'}}))
        .toThrow('重复');
    expect(() => assets.register('bad', {...bundle(), files: {'models/triangle.obj': 'a'}})).toThrow('重复');
});

test('malformed project storage is rejected without allocating decoded files', () => {
    const runtime = runtimeFor();
    const assets = new Planet3DModelAssets(runtime);
    assets.register('model', bundle());
    runtime.extensionStorage.planet3d.modelLibrary.models.model.data = {base64: 'AAAA', bytes: 1};
    expect(assets.has('model')).toBe(false);
    expect(hasStoredModels(runtime)).toBe(false);
    expect(() => assets.get('model')).toThrow('无效');
});

test('an existing asset accessor follows the new project storage and stop leaves the library intact', () => {
    const runtime = runtimeFor();
    const assets = new Planet3DModelAssets(runtime);
    assets.register('first', bundle());
    const original = JSON.parse(JSON.stringify(runtime.extensionStorage));
    runtime.emit('PROJECT_STOP_ALL');
    expect(assets.has('first')).toBe(true);
    runtime.extensionStorage = {};
    expect(assets.has('first')).toBe(false);
    assets.register('second', bundle('new'));
    expect(assets.list()).toEqual(['second']);
    runtime.extensionStorage = original;
    expect(assets.list()).toEqual(['first']);
});

test('directory import keeps sidecar paths relative to the selected common directory', async () => {
    const selected = [fileFor('package/models/scene.GLTF'), fileFor('package/textures/color.png'),
        fileFor('package/models/buffer.bin')];
    const result = await readModelFiles(selected);
    expect(result.name).toBe('scene');
    expect(result.bundle.format).toBe('gltf');
    expect(result.bundle.filename).toBe('models/scene.GLTF');
    expect(Object.keys(result.bundle.files).sort()).toEqual(['models/buffer.bin', 'textures/color.png']);
    expect([...result.bundle.data]).toEqual([1, 2, 3]);
    await expect(readModelFiles([fileFor('one.glb'), fileFor('two.obj')])).rejects.toThrow('一次');
    await expect(readModelFiles([fileFor('same.obj'), fileFor('same.obj')])).rejects.toThrow('重复');
    await expect(readModelFiles([{...fileFor('huge.glb'), size: MAX_MODEL_LIBRARY_BYTES + 1}]))
        .rejects.toThrow('8 MB');
});

test('aborted reads cannot produce a model bundle after their asynchronous file read finishes', async () => {
    const controller = new AbortController();
    let finish;
    const file = {...fileFor('model.glb'),
        arrayBuffer: () => new Promise(resolve => {
            finish = resolve;
        })};
    const reading = readModelFiles([file], {signal: controller.signal});
    controller.abort();
    finish(new Uint8Array([1, 2, 3]).buffer);
    await expect(reading).rejects.toHaveProperty('name', 'AbortError');
});

describe('native local-file picker', () => {
    let previousWindow;
    let previousDocument;
    let input;
    beforeEach(() => {
        previousWindow = global.window;
        previousDocument = global.document;
        input = Object.assign(new EventTarget(), {
            style: {}, files: [], setAttribute: jest.fn(), click: jest.fn(), remove: jest.fn()
        });
        global.window = new EventTarget();
        jest.spyOn(global.window, 'removeEventListener');
        global.document = {createElement: () => input, body: {appendChild: jest.fn()}};
    });
    afterEach(() => {
        if (typeof previousWindow === 'undefined') delete global.window;
        else global.window = previousWindow;
        if (typeof previousDocument === 'undefined') delete global.document;
        else global.document = previousDocument;
        jest.useRealTimers();
    });

    test('opens a real click-owned file input and cleans up successful directory selection', async () => {
        const picked = pickModelFiles({directory: true});
        expect(input.click).toHaveBeenCalledTimes(1);
        expect(input.setAttribute).toHaveBeenCalledWith('webkitdirectory', '');
        input.files = [fileFor('bundle/model.glb')];
        input.dispatchEvent(new Event('change'));
        await expect(picked).resolves.toMatchObject({name: 'model', bundle: {format: 'glb'}});
        expect(input.remove).toHaveBeenCalledTimes(1);
        expect(window.removeEventListener).toHaveBeenCalledWith('focus', expect.any(Function));
    });

    test.each(['cancel', 'abort', 'focus'])('cancellation via %s rejects and removes listeners/input', async method => {
        jest.useFakeTimers();
        const controller = new AbortController();
        const picked = pickModelFiles({signal: controller.signal});
        if (method === 'abort') controller.abort();
        else if (method === 'cancel') input.dispatchEvent(new Event('cancel'));
        else {
            window.dispatchEvent(new Event('focus'));
            jest.advanceTimersByTime(300);
        }
        await expect(picked).rejects.toHaveProperty('name', 'AbortError');
        expect(input.remove).toHaveBeenCalledTimes(1);
        expect(window.removeEventListener).toHaveBeenCalledWith('focus', expect.any(Function));
    });
});

class ModelExtension {
    getInfo () {
        return {id: 'planet3d',
            name: '3D',
            blocks: [
                {opcode: 'createModel', blockType: 'command', text: '创建模型'}
            ]};
    }
    createModel () {}
}

test('actual VM SB3 archive preserves binary models and drops them on a different project', async () => {
    const project = {
        targets: [{isStage: true,
            name: 'Stage',
            variables: {},
            lists: {},
            broadcasts: {},
            blocks: {model: {opcode: 'planet3d_createModel',
                next: null,
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 10,
                y: 10}},
            comments: {},
            currentCostume: 0,
            costumes: [],
            sounds: [],
            volume: 100}],
        monitors: [],
        extensions: ['planet3d'],
        meta: {semver: '3.0.0'}
    };
    const vm = new VM();
    try {
        vm.extensionManager.addBuiltinExtension('planet3d', ModelExtension);
        await vm.loadProject(project);
        const assets = new Planet3DModelAssets(vm.runtime);
        assets.register('binary', {format: 'glb',
            filename: 'model.glb',
            data: new Uint8Array([0, 255, 2, 128]),
            files: {'textures/image.png': new Uint8Array([255, 0, 1])}});
        const archive = await vm.saveProjectSb3('uint8array');
        vm.stopAll();
        expect(assets.has('binary')).toBe(true);
        await vm.loadProject(archive);
        expect([...assets.get('binary').data]).toEqual([0, 255, 2, 128]);
        expect([...assets.get('binary').files['textures/image.png']]).toEqual([255, 0, 1]);
        expect(vm.toJSON()).toContain('modelLibrary');
        await vm.loadProject({...project, targets: [{...project.targets[0], blocks: {}}], extensions: []});
        expect(assets.list()).toEqual([]);
    } finally {
        vm.quit();
    }
});
