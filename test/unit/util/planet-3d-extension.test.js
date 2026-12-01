import EventEmitter from 'events';
import {Planet3DExtension, installPlanet3D} from '../../../src/lib/planet-3d-extension';

class Scene {
    constructor () {
        this.objects = new Map();
        this.dispose = jest.fn();
        this.setPosition = jest.fn();
    }
    createObject (name, shape, color) {
        this.objects.set(name, {shape, color, position: {x: 0, y: 0, z: 0}});
    }
    deleteObject (name) {
        this.objects.delete(name);
    }
    clear () {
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
const flushPromises = async () => {
    for (let index = 0; index < 8; index++) await Promise.resolve();
};

test('builtin registration is idempotent and does not load Three or allocate WebGL before use', () => {
    const vm = {extensionManager: {addBuiltinExtension: jest.fn()}};
    installPlanet3D(vm);
    installPlanet3D(vm);
    expect(vm.extensionManager.addBuiltinExtension).toHaveBeenCalledTimes(1);
    expect(vm.extensionManager.addBuiltinExtension).toHaveBeenCalledWith('planet3d', Planet3DExtension);
});

test('concurrent initial commands share one scene and pending deletion/clear preserve operation order', async () => {
    let resolve;
    const loadScene = jest.fn(() => new Promise(done => {
        resolve = done;
    }));
    const extension = new Planet3DExtension(new EventEmitter(), {loadScene});
    const first = extension.createObject({NAME: 'cube', SHAPE: 'box', COLOR: '#ff0000'});
    const remove = extension.deleteObject({NAME: 'cube'});
    resolve({default: Scene});
    await Promise.all([first, remove]);
    expect(extension.objectExists({NAME: 'cube'})).toBe(false);
    expect(loadScene).toHaveBeenCalledTimes(1);
    await extension.createObject({NAME: 'sphere', SHAPE: 'sphere', COLOR: '#ffffff'});
    const scene = extension.scene;
    await extension.clearScene();
    expect(scene.objects.size).toBe(0);
    expect(extension.result()).toBe('成功');
});

test.each(['PROJECT_STOP_ALL', 'PROJECT_LOADED', 'RUNTIME_DISPOSED'])(
    '%s cancels pending lazy initialization and permits a fresh project to recreate the scene', async event => {
        let resolve;
        const loadScene = jest.fn().mockImplementationOnce(() => new Promise(done => {
            resolve = done;
        }))
            .mockResolvedValue({default: Scene});
        const runtime = new EventEmitter();
        const extension = new Planet3DExtension(runtime, {loadScene});
        const first = extension.createObject({NAME: 'stale', SHAPE: 'box', COLOR: '#ffffff'});
        runtime.emit(event);
        resolve({default: Scene});
        await first;
        expect(extension.scene).toBeNull();
        await extension.createObject({NAME: 'new', SHAPE: 'box', COLOR: '#ffffff'});
        expect(extension.objectExists({NAME: 'new'})).toBe(true);
        expect(extension.objectExists({NAME: 'stale'})).toBe(false);
        const scene = extension.scene;
        runtime.emit(event);
        expect(scene.dispose).toHaveBeenCalledTimes(1);
        expect(extension.scene).toBeNull();
    }
);

test('input coercion bounds nonfinite coordinates and failed initialization can be retried', async () => {
    const loadScene = jest.fn().mockRejectedValueOnce(new Error('WebGL unavailable'))
        .mockResolvedValue({default: Scene});
    const extension = new Planet3DExtension(new EventEmitter(), {loadScene});
    await extension.createScene();
    expect(extension.result()).toBe('WebGL unavailable');
    await extension.createObject({NAME: 'cube', SHAPE: 'box', COLOR: '#ff0000'});
    expect(extension.scene.objects.get('cube').color).toBe(0xff0000);
    await extension.setPosition({NAME: 'cube', X: Infinity, Y: 'text', Z: 1e10});
    expect(extension.scene.setPosition).toHaveBeenCalledWith('cube', 0, 0, 1000000);
});

test('a rejected old operation cannot release a replacement scene after a render failure', async () => {
    const scenes = [];
    class CapturedScene extends Scene {
        constructor (runtime, options) {
            super();
            this.onError = options.onError;
            scenes.push(this);
        }
    }
    const oldOperation = deferred();
    const runtime = new EventEmitter();
    const extension = new Planet3DExtension(runtime, {
        loadScene: () => Promise.resolve({default: CapturedScene})
    });
    const first = extension.withScene(() => oldOperation.promise);
    await flushPromises();
    const original = scenes[0];
    original.onError(new Error('render failed'));
    expect(extension.scene).toBeNull();
    const next = jest.fn();
    await extension.withScene(next);
    const replacement = scenes[1];
    oldOperation.reject(new Error('old operation failed'));
    await first;
    expect(extension.scene).toBe(replacement);
    expect(replacement.dispose).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(replacement);
    expect(extension.result()).toBe('成功');
    extension.reset();
});

test('failed allocation is recoverable without creating or selecting any native role', async () => {
    let attempts = 0;
    class FailingScene extends Scene {
        constructor () {
            super();
            if (++attempts === 1) throw new Error('allocation failed');
        }
    }
    const addSprite = jest.fn();
    const select = jest.fn();
    const runtime = Object.assign(new EventEmitter(), {planet3DVM: {addSprite, setEditingTarget: select}});
    const extension = new Planet3DExtension(runtime, {
        loadScene: async () => ({default: FailingScene})
    });
    await extension.createScene();
    expect(extension.result()).toBe('allocation failed');
    expect(extension.pendingScene).toBeNull();
    await extension.createObject({NAME: 'cube', SHAPE: 'box', COLOR: '#ffffff'});
    expect(extension.objectExists({NAME: 'cube'})).toBe(true);
    expect(addSprite).not.toHaveBeenCalled();
    expect(runtime.planet3DVM.setEditingTarget).toBe(select);
    extension.reset();
});
