import JSZip from '@turbowarp/jszip';
import {applyRemoteCostumes} from '../../../src/lib/planet-remote-costumes';

jest.mock('scratch-vm/src/import/load-costume', () => ({
    loadCostume: jest.fn(async (unused, costume) => { costume.skinId = 42; })
}));
jest.mock('scratch-vm/src/serialization/deserialize-assets', () => ({deserializeCostume: jest.fn()}));

const hash = 'f'.repeat(32);
const costume = {name: '正面', md5ext: `${hash}.svg`, dataFormat: 'svg', assetId: hash};
const sprite = {
    id: 'session-a', isOriginal: true, sprite: {planetRoleId: 'sprite:Cat'},
    getCostumes () { return this.sprite.costumes; }
};
const stage = {id: 'stage', isStage: true, currentCostume: 1, getCostumes: () => []};
const local = {
    targets: [
        {isStage: true, currentCostume: 1},
        {planetRoleId: 'sprite:Cat', costumes: [{...costume, name: '旧造型'}], currentCostume: 0}
    ]
};
const snapshot = async (otherChanges = {}) => {
    const zip = new JSZip();
    zip.file('project.json', JSON.stringify({targets: [
        {isStage: true, currentCostume: 0, ...otherChanges},
        {...local.targets[1], costumes: [costume]}
    ]}));
    zip.file(costume.md5ext, '<svg/>');
    return zip.generateAsync({type: 'uint8array'});
};
const vm = {
    toJSON: () => JSON.stringify(local), editingTarget: stage, emitTargetsUpdate: jest.fn(),
    runtime: {targets: [stage, sprite], renderer: {destroySkin: jest.fn()}}
};

beforeEach(() => {
    jest.clearAllMocks();
    sprite.currentCostume = 0;
    sprite.setCostume = jest.fn();
    sprite.sprite.clones = [sprite];
    sprite.sprite.costumes = [{...local.targets[1].costumes[0], skinId: 2}];
});

test('applies the remote costume in place and keeps the local backdrop selection', async () => {
    expect(await applyRemoteCostumes(vm, await snapshot(), 'sprite:Cat', true, () => true)).toBe(true);
    expect(sprite.getCostumes()[0]).toMatchObject({name: '正面', skinId: 42});
    expect(stage.currentCostume).toBe(1);
    expect(vm.emitTargetsUpdate).toHaveBeenCalledWith(false);
});

test('leaves the VM alone for structural changes or if another edit supersedes the snapshot', async () => {
    const original = sprite.getCostumes();
    expect(await applyRemoteCostumes(vm, await snapshot({volume: 15}), 'sprite:Cat', true, () => true)).toBe(false);
    expect(await applyRemoteCostumes(vm, await snapshot(), 'sprite:Cat', true, () => false)).toBe(false);
    expect(sprite.getCostumes()).toBe(original);
    expect(vm.runtime.renderer.destroySkin).toHaveBeenCalledWith(42);
    expect(vm.emitTargetsUpdate).not.toHaveBeenCalled();
});
