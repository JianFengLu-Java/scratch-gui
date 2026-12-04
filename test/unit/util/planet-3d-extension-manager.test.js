import EventEmitter from 'events';
import {MANAGER_OPEN_EVENT, MANAGER_REQUEST_EVENT, Planet3DExtension} from '../../../src/lib/planet-3d-extension';
import {defaultState, saveState} from '../../../src/lib/planet-3d-project-state';

const deferred = () => {
    let resolve;
    const promise = new Promise(done => {
        resolve = done;
    });
    return {promise, resolve};
};
const settle = async () => {
    for (let index = 0; index < 30; index++) await Promise.resolve();
};
const setup = options => {
    let stage = {id: 'stage', isStage: true};
    const runtime = Object.assign(new EventEmitter(), {renderer: {},
        targets: [stage],
        extensionStorage: {},
        emitProjectChanged: jest.fn(),
        getTargetForStage: () => stage});
    const instances = [];
    class Manager {
        constructor (extension) {
            this.extension = extension;
            this.restore = jest.fn(() => Promise.resolve());
            instances.push(this);
        }
    }
    const loadManager = jest.fn(() => Promise.resolve({default: Manager}));
    const extension = new Planet3DExtension(runtime, {loadManager, ...options});
    return {runtime,
        extension,
        instances,
        loadManager,
        Manager,
        replaceStage: () => {
            stage = {id: 'new-stage', isStage: true}; runtime.targets = [stage];
        }};
};

const highQuality = {quality: 'high', resolutionScale: 1.4, exposure: 1.7, shadows: true, toneMapping: 'neutral'};
class ConfiguredScene {
    constructor (runtime, options = {}) {
        this.options = options;
        this.renderSettings = {...defaultState().scene.rendering, ...options.renderSettings};
        this.objects = new Map();
        this.disposed = false;
    }
    createObject (name) {
        this.objects.set(name, {name});
    }
    dispose () {
        this.disposed = true;
        this.objects.clear();
    }
}

test('opening the manager is lazy and does not create or select Scratch targets', async () => {
    const {runtime, extension, loadManager} = setup();
    const addSprite = jest.fn();
    const select = jest.fn();
    const addTarget = jest.fn();
    runtime.planet3DVM = {addSprite, setEditingTarget: select};
    runtime.addTarget = addTarget;
    const targets = runtime.targets;
    const opened = jest.fn();
    runtime.on('PLANET_3D_MANAGER_OPEN', opened);
    expect(loadManager).not.toHaveBeenCalled();
    await extension.openManager();
    expect(opened).toHaveBeenCalledWith(extension.manager);
    expect(runtime.targets).toBe(targets);
    expect(runtime.addTarget).toBe(addTarget);
    expect(runtime.planet3DVM.setEditingTarget).toBe(select);
    expect(addSprite).not.toHaveBeenCalled();
    extension.reset();
});

test('an editor request resolves the controller for its token while executing the block has no editor effects', async () => {
    const {runtime, extension, loadManager} = setup();
    const opened = jest.fn();
    runtime.on(MANAGER_OPEN_EVENT, opened);
    extension.resourceManager();
    expect(loadManager).not.toHaveBeenCalled();
    const token = {};
    runtime.emit(MANAGER_REQUEST_EVENT, token);
    await settle();
    expect(opened).toHaveBeenCalledTimes(1);
    expect(opened).toHaveBeenCalledWith(extension.manager, token);
});

test('stopping during a cold manager load starts a fresh restore for the saved scene', async () => {
    const pending = deferred();
    const context = setup();
    const {runtime, extension, Manager, instances} = context;
    saveState(runtime, {...defaultState(), scene: {...defaultState().scene, enabled: true}});
    extension.loadManager = jest.fn().mockReturnValueOnce(pending.promise)
        .mockResolvedValue({default: Manager});
    const oldRestore = extension.restoreManagerState();
    runtime.emit('PROJECT_STOP_ALL');
    await settle();
    expect(extension.loadManager).toHaveBeenCalledTimes(2);
    pending.resolve({default: Manager});
    await oldRestore;
    await settle();
    expect(instances).toHaveLength(1);
    expect(extension.manager).toBe(instances[0]);
    expect(instances[0].restore).toHaveBeenCalledWith(expect.objectContaining({
        scene: expect.objectContaining({enabled: true})
    }));
    extension.reset();
});

test('a delayed restore cannot attach an old project scene after the stage changes', async () => {
    const pending = deferred();
    const {runtime, extension, Manager, replaceStage, instances} = setup({loadManager: () => pending.promise});
    saveState(runtime, {...defaultState(), scene: {...defaultState().scene, enabled: true}});
    const restore = extension.restoreManagerState();
    replaceStage();
    pending.resolve({default: Manager});
    await restore;
    expect(instances[0].restore).not.toHaveBeenCalled();
    extension.reset();
});

test('an in-flight state capture never overwrites the next project storage', async () => {
    const {runtime, extension} = setup();
    const pending = deferred();
    extension.manager = {snapshotState: () => pending.promise};
    const save = extension.persistManagerState();
    const nextStorage = {anotherProject: {name: 'keep'}};
    runtime.extensionStorage = nextStorage;
    runtime.emit('PROJECT_LOADED');
    pending.resolve(defaultState());
    await save;
    expect(runtime.extensionStorage).toBe(nextStorage);
    expect(extension.manager).toBeNull();
    extension.reset();
});

test('a failed manager module load can be retried without allocating a scene', async () => {
    const {runtime, extension, Manager} = setup();
    extension.loadManager = jest.fn().mockRejectedValueOnce(new Error('manager unavailable'))
        .mockResolvedValue({default: Manager});
    await extension.openManager();
    expect(extension.result()).toBe('manager unavailable');
    await extension.openManager();
    expect(extension.manager).toBeInstanceOf(Manager);
    expect(extension.scene).toBeNull();
    extension.reset();
    expect(runtime.targets).toHaveLength(1);
});

test.each([
    ['explicit', true], ['implicit', true], ['stop then script', true],
    ['explicit', false], ['implicit', false], ['stop then script', false]
])('%s scene creation inherits all saved rendering settings when authored scene enabled=%s', async (mode, enabled) => {
    const {runtime, extension, loadManager, instances} = setup({
        loadScene: () => Promise.resolve({default: ConfiguredScene})
    });
    const state = defaultState();
    state.scene.enabled = enabled;
    state.scene.rendering = {...highQuality};
    saveState(runtime, state);
    let restoresBeforeScript = 0;
    if (mode === 'stop then script') {
        runtime.emit('PROJECT_STOP_ALL');
        await settle();
        restoresBeforeScript = instances.reduce((sum, manager) => sum + manager.restore.mock.calls.length, 0);
    }
    if (mode !== 'implicit') await extension.createScene();
    await extension.createObject({NAME: 'script-object', SHAPE: 'box', COLOR: '#379bd6'});
    await settle();
    expect(extension.scene.options.renderSettings).toEqual(highQuality);
    expect(extension.scene.renderSettings).toEqual(highQuality);
    expect([...extension.scene.objects.keys()]).toEqual(['script-object']);
    expect(instances.reduce((sum, manager) => sum + manager.restore.mock.calls.length, 0)).toBe(restoresBeforeScript);
    if (mode !== 'stop then script') expect(loadManager).not.toHaveBeenCalled();
    extension.reset();
});

test('legacy projects without stored state retain default quality without loading or restoring a manager', async () => {
    const {extension, loadManager} = setup({loadScene: () => Promise.resolve({default: ConfiguredScene})});
    await extension.createObject({NAME: 'legacy-script-object', SHAPE: 'box', COLOR: '#379bd6'});
    expect(extension.scene.renderSettings).toEqual(defaultState().scene.rendering);
    expect([...extension.scene.objects.keys()]).toEqual(['legacy-script-object']);
    expect(loadManager).not.toHaveBeenCalled();
    extension.reset();
});
