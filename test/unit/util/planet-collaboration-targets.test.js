import {
    findVmTarget,
    getSelectedTarget,
    listPermissionTargets
} from '../../../src/lib/planet-collaboration-targets';

const costume = {
    assetId: '0f1e2d3c4b5a69788796a5b4c3d2e1f0',
    name: '行走'
};

const targets = {
    editingTarget: 'sprite-1',
    sprites: {
        'sprite-1': {
            costumes: [costume],
            currentCostume: 0,
            id: 'sprite-1',
            isStage: false,
            name: '星球猫'
        }
    },
    stage: {
        costumes: [{assetId: 'backdrop-asset', name: '太空'}],
        currentCostume: 0,
        id: 'stage-1',
        isStage: true,
        name: '舞台'
    }
};

describe('planet collaboration targets', () => {
    test('only the stage and sprites are assignable, including projects with existing name-based grants', () => {
        expect(listPermissionTargets(targets).map(t => t.targetId)).toEqual(['stage', 'sprite:星球猫']);
        expect(getSelectedTarget({...targets, editingTarget: 'stage-1'}).targetId).toBe('stage');
    });

    test('drawing, adding costumes and renaming a sprite keep its permission key', () => {
        const sprite = {...targets.sprites['sprite-1'], planetRoleId: 'sprite:星球猫', name: '改名'};
        for (const costumes of [[], [costume], [{name: '新造型', assetId: 'changed'}]]) {
            expect(getSelectedTarget({...targets, sprites: {'sprite-1': {...sprite, costumes}}}))
                .toMatchObject({targetId: 'sprite:星球猫', targetName: '改名'});
        }
    });

    test('finds the original role after the VM regenerates target ids', () => {
        const target = {id: 'new', isOriginal: true, sprite: {planetRoleId: 'sprite:星球猫'}};
        expect(findVmTarget([{...target, isOriginal: false}, target], 'sprite:星球猫')).toBe(target);
    });
});
