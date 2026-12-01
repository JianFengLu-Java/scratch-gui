jest.mock('scratch-render-fonts', () => () => ({}), {virtual: true});
import EventEmitter from 'events';
import {Box3, Group, Vector3} from 'three';
import VM from 'scratch-vm/src/virtual-machine';
import {Planet3DExtension} from '../../../src/lib/planet-3d-extension';
import Planet3DScene from '../../../src/lib/planet-3d-scene';
import * as models from '../../../src/lib/planet-3d-model-loader';
import {Planet3DModelAssets} from '../../../src/lib/planet-3d-model-assets';
import planetSb3 from '../../../src/lib/planet-sb3';

const OBJ = 'o triangle\nv 0 0 0\nv 20 0 0\nv 0 10 0\nf 1 2 3\n';
const pending = () => {
    let resolve;
    const promise = new Promise(done => {
        resolve = done;
    });
    return {promise, resolve};
};
const prototypeScene = runtime => {
    const scene = Object.create(Planet3DScene.prototype);
    scene.runtime = runtime;
    scene.objects = new Map();
    scene.scene = new Group();
    scene.disposed = false;
    scene.invalidate = jest.fn();
    scene.dispose = () => {
        scene.clear(); scene.disposed = true;
    };
    return scene;
};
class Scene {
    constructor (runtime) {
        return prototypeScene(runtime);
    }
}
const setup = (options = {}) => {
    const runtime = new EventEmitter();
    runtime.extensionStorage = {};
    runtime.emitProjectChanged = jest.fn();
    const extension = new Planet3DExtension(runtime, {
        loadModels: () => Promise.resolve(models), loadScene: () => Promise.resolve({default: Scene}), ...options
    });
    return {runtime, extension};
};
const importTriangle = extension => extension.importModelText({FORMAT: 'obj', DATA: OBJ, MODEL: '三角形'});

test('importing OBJ text updates the persistent model menu and real geometry metadata', async () => {
    const {runtime, extension} = setup();
    await importTriangle(extension);
    expect(extension.modelMenu()).toEqual([{text: '三角形', value: '三角形'}]);
    expect(extension.hasModel({MODEL: '三角形'})).toBe(true);
    expect(JSON.parse(extension.modelNames())).toEqual(['三角形']);
    expect(await extension.modelInfo({MODEL: '三角形', PROPERTY: 'format'})).toBe('obj');
    expect(await extension.modelInfo({MODEL: '三角形', PROPERTY: 'vertices'})).toBe(3);
    expect(await extension.modelInfo({MODEL: '三角形', PROPERTY: 'triangles'})).toBe(1);
    expect(await extension.modelInfo({MODEL: '三角形', PROPERTY: 'width'})).toBe(20);
    expect(await extension.modelInfo({MODEL: '三角形', PROPERTY: 'height'})).toBe(10);
    expect(runtime.emitProjectChanged).toHaveBeenCalledTimes(1);
    expect(runtime.extensionStorage.planet3d.modelLibrary.models['三角形']).toBeTruthy();
});

test('createModel produces a normalized Group compatible with the scene ordinary transform APIs', async () => {
    const {extension} = setup();
    await importTriangle(extension);
    await extension.createModel({MODEL: '三角形', NAME: '模型物体', SIZE: 100});
    const object = extension.scene.objects.get('模型物体');
    expect(object.isGroup).toBe(true);
    expect(object.scale.toArray()).toEqual([1, 1, 1]);
    expect(new Box3().setFromObject(object)
        .getSize(new Vector3())
        .toArray()).toEqual([100, 50, 0]);
    await extension.setPosition({NAME: '模型物体', X: 10, Y: 20, Z: 30});
    await extension.setRotation({NAME: '模型物体', X: 0, Y: 90, Z: 0});
    await extension.setScale({NAME: '模型物体', X: 2, Y: 3, Z: 1});
    await extension.setColor({NAME: '模型物体', COLOR: '#ff0000'});
    await extension.setVisible({NAME: '模型物体', VISIBLE: 'hide'});
    expect(object.position.toArray()).toEqual([10, 20, 30]);
    expect(object.rotation.y).toBeCloseTo(Math.PI / 2);
    expect(object.scale.toArray()).toEqual([2, 3, 1]);
    object.traverse(node => {
        if (node.material) expect(node.material.color.getHex()).toBe(0xff0000);
    });
    expect(object.visible).toBe(false);
    await extension.deleteObject({NAME: '模型物体'});
    expect(extension.objectExists({NAME: '模型物体'})).toBe(false);
});

test.each(['PROJECT_STOP_ALL', 'PROJECT_LOADED', 'RUNTIME_DISPOSED'])(
    '%s prevents an older parse from writing into the current project library', async event => {
        const deferred = pending();
        const parse = jest.fn(() => deferred.promise);
        const dispose = jest.fn(models.disposeModel);
        const {runtime, extension} = setup({loadModels: () =>
            Promise.resolve({...models, parseModel: parse, disposeModel: dispose})});
        const importing = importTriangle(extension);
        for (let tick = 0; tick < 5 && !parse.mock.calls.length; tick++) await Promise.resolve();
        expect(parse).toHaveBeenCalledTimes(1);
        const freshStorage = {other: {kept: true}};
        runtime.extensionStorage = freshStorage;
        runtime.emit(event);
        const parsed = await models.parseModel({format: 'obj', data: OBJ});
        deferred.resolve(parsed);
        await importing;
        expect(runtime.extensionStorage).toBe(freshStorage);
        expect(extension.modelAssets.list()).toEqual([]);
        expect(dispose).toHaveBeenCalledWith(parsed.object);
        expect(extension.modelMetadata.size).toBe(0);
    }
);

test('invalid replacement data cannot overwrite an already imported model with the same name', async () => {
    const {runtime, extension} = setup();
    await importTriangle(extension);
    const storage = runtime.extensionStorage;
    const original = extension.modelAssets.get('三角形').data;
    await extension.importModelText({FORMAT: 'obj', DATA: '# invalid empty OBJ', MODEL: '三角形'});
    expect(extension.result()).toContain('解析失败');
    expect(runtime.extensionStorage).toBe(storage);
    expect(extension.modelAssets.get('三角形').data).toEqual(original);
    expect(await extension.modelInfo({MODEL: '三角形', PROPERTY: 'vertices'})).toBe(3);
});

const blankProject = () => ({
    targets: [{isStage: true,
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
    meta: {semver: '3.0.0'}
});

test('the actual SB3 wrapper reopens an imported-only library with no model blocks', async () => {
    const vm = new VM(); const reopened = new VM();
    try {
        await vm.loadProject(blankProject());
        const extension = new Planet3DExtension(vm.runtime, {loadModels: () => Promise.resolve(models)});
        await importTriangle(extension);
        expect(vm.runtime.getTargetForStage().blocks.getScripts()).toEqual([]);
        const serialized = planetSb3.serialize(vm.runtime);
        expect(serialized.extensions).toContain('planet3d');
        expect(serialized.extensionStorage.planet3d.modelLibrary.models['三角形']).toBeTruthy();
        expect(serialized.meta.platform.url).toBe('https://www.letcu.com');
        const json = JSON.parse(JSON.stringify(serialized));
        const restored = await planetSb3.deserialize(json, reopened.runtime);
        expect(restored.targets).toHaveLength(1);
        expect(restored.extensions.extensionIDs.has('planet3d')).toBe(true);
        expect(new Planet3DModelAssets(reopened.runtime).list()).toEqual(['三角形']);
        const stored = new Planet3DModelAssets(reopened.runtime).get('三角形');
        expect(stored.data).toEqual(extension.modelAssets.get('三角形').data);
    } finally {
        vm.quit(); reopened.quit();
    }
});
