jest.mock('scratch-render-fonts', () => () => ({}), {virtual: true});
import VM from 'scratch-vm/src/virtual-machine';
import {Planet3DExtension, installPlanet3D} from '../../../src/lib/planet-3d-extension';

const instances = [];
class Scene {
    constructor () {
        this.objects = new Map();
        this.dispose = jest.fn();
        instances.push(this);
    }
    createObject (name) {
        this.objects.set(name, {position: {x: 0, y: 0, z: 0}});
    }
    setPosition (name, x, y, z) {
        this.objects.get(name).position = {x, y, z};
    }
}
class TestExtension extends Planet3DExtension {
    constructor (runtime) {
        super(runtime, {loadScene: () => Promise.resolve({default: Scene})});
    }
}

const project = () => ({
    targets: [{
        isStage: true,
        name: 'Stage',
        variables: {result: ['result', 0]},
        lists: {},
        broadcasts: {},
        blocks: {
            flag: {opcode: 'event_whenflagclicked',
                next: 'create',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0},
            create: {opcode: 'planet3d_createScene',
                next: 'object',
                parent: 'flag',
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: false},
            object: {opcode: 'planet3d_createObject',
                next: 'position',
                parent: 'create',
                inputs: {SHAPE: [1, [10, 'box']], NAME: [1, [10, 'cube']], COLOR: [1, [9, '#379bd6']]},
                fields: {},
                shadow: false,
                topLevel: false},
            position: {opcode: 'planet3d_setPosition',
                next: 'set',
                parent: 'object',
                inputs: {NAME: [1, [10, 'cube']], X: [1, [4, '42']], Y: [1, [4, '20']], Z: [1, [4, '30']]},
                fields: {},
                shadow: false,
                topLevel: false},
            set: {opcode: 'data_setvariableto',
                next: null,
                parent: 'position',
                inputs: {VALUE: [2, 'read']},
                fields: {VARIABLE: ['result', 'result']},
                shadow: false,
                topLevel: false},
            read: {opcode: 'planet3d_position',
                next: null,
                parent: 'set',
                inputs: {NAME: [1, [10, 'cube']], AXIS: [1, [10, 'x']]},
                fields: {},
                shadow: false,
                topLevel: false}
        },
        comments: {},
        currentCostume: 0,
        costumes: [],
        sounds: [],
        volume: 100,
        layerOrder: 0,
        tempo: 60,
        videoTransparency: 50,
        videoState: 'off',
        textToSpeechLanguage: null
    }],
    monitors: [],
    extensions: ['planet3d'],
    meta: {semver: '3.0.0', vm: '0.2.0', agent: 'test'}
});
const execute = async (vm, enabled) => {
    vm.greenFlag();
    if (enabled) expect(vm.runtime.threads[0].isCompiled).toBe(true);
    for (let tick = 0; tick < 60; tick++) {
        vm.runtime._step();
        await Promise.resolve();
    }
};

test.each([false, true])('real VM executes, serializes and reopens 3D blocks (compiler=%s)', async enabled => {
    const vm = new VM();
    installPlanet3D(vm);
    vm.extensionManager.addBuiltinExtension('planet3d', TestExtension);
    await vm.loadProject(project());
    vm.setCompilerOptions({enabled});
    await execute(vm, enabled);
    expect(Number(vm.runtime.getTargetForStage().variables.result.value)).toBe(42);
    const first = instances[instances.length - 1];
    expect(first.objects.get('cube').position).toEqual({x: 42, y: 20, z: 30});
    const saved = JSON.parse(vm.toJSON());
    expect(saved.extensions).toContain('planet3d');
    const savedCreate = Object.values(saved.targets[0].blocks).find(block => block.opcode === 'planet3d_createObject');
    expect(savedCreate.inputs.NAME[1][1]).toBe('cube');
    vm.stopAll();
    expect(first.dispose).toHaveBeenCalledTimes(1);
    await vm.loadProject(saved);
    await execute(vm, enabled);
    expect(Number(vm.runtime.getTargetForStage().variables.result.value)).toBe(42);
    const second = instances[instances.length - 1];
    expect(second).not.toBe(first);
    expect(second.objects.get('cube').position.x).toBe(42);
    vm.quit();
});
