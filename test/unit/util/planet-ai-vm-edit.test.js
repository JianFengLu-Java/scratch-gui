import Blocks from 'scratch-vm/src/engine/blocks';
import {prepareVmEdit} from '../../../src/lib/planet-ai-vm-edit';
import {graphRevision} from '../../../src/lib/planet-ai-block-catalog';
import {inspectWorkspace} from '../../../src/lib/planet-ai-vm-inspect';

jest.mock('../../../src/lib/planet-ai-block-catalog', () => {
    const actual = jest.requireActual('../../../src/lib/planet-ai-block-catalog');
    return {...actual, blockCatalog: () => new Map(), editorWorkspace: () => ({getBlockById: () => null})};
});

beforeEach(() => { global.window = {ScratchBlocks: {}}; });
afterEach(() => { delete global.window; });

const fixture = () => {
    const runtime = {threads: [], emitProjectChanged: jest.fn()};
    const target = {id: 'sprite', isOriginal: true, getName: () => '角色', variables: {}, comments: {},
        blocks: new Blocks(runtime)};
    runtime.targets = [target];
    runtime.getTargetForStage = () => target;
    for (const [id, parent, next] of [['hat', null, 'body'], ['body', 'hat', null]]) {
        target.blocks.createBlock({id, opcode: id === 'hat' ? 'event_whenflagclicked' : 'music_restForBeats',
            fields: {}, inputs: {}, parent, next, topLevel: !parent, shadow: false});
    }
    const vm = {editingTarget: target, runtime, emitTargetsUpdate: jest.fn(), emitWorkspaceUpdate: jest.fn(), emit: jest.fn()};
    const plan = operations => prepareVmEdit(vm, {targetId: target.id, revision: graphRevision(target), operations});
    return {vm, target, plan};
};

test('previews without writes and clones native comments, identities and graph edges', () => {
    const {target, plan, vm} = fixture();
    const edit = plan([{op: 'comment', id: 'note', parent: 'body', text: '停顿'},
        {op: 'duplicate', id: 'copy', source: 'hat', x: 10, y: 20}]);
    expect(target.comments).toEqual({});
    expect(target.blocks.getScripts()).toEqual(['hat']);
    const result = edit.apply();
    const [newRoot] = result.createdTopBlockIds;
    expect(target.blocks.getBlock(newRoot)).toMatchObject({x: 10, y: 20, topLevel: true});
    const copiedChild = target.blocks.getBlock(target.blocks.getBlock(newRoot).next);
    expect(copiedChild).toMatchObject({parent: newRoot, opcode: 'music_restForBeats'});
    expect(copiedChild.id).not.toBe('body');
    expect(Object.values(target.comments).map(c => c.blockId).sort()).toEqual(['body', copiedChild.id].sort());
    expect(vm.emitWorkspaceUpdate).toHaveBeenCalledTimes(1);
});

test('rejects a stale or partly invalid transaction before publishing any write', () => {
    const {target, plan, vm} = fixture();
    const stale = plan([{op: 'delete', id: 'body'}]);
    plan([{op: 'comment', id: 'new', text: '变化'}]).apply();
    expect(stale.apply).toThrow('工作区已变化');
    expect(() => plan([{op: 'delete', id: 'body'}, {op: 'move', id: 'missing', x: 1, y: 2}])).toThrow('第 2 项');
    expect(target.blocks.getBlock('hat').next).toBe('body');
    expect(vm.emitWorkspaceUpdate).toHaveBeenCalledTimes(1);
});

test('reads an existing extension subtree and follows paging beyond the initial summary', () => {
    const {vm, target} = fixture();
    expect(inspectWorkspace(vm, {targetId: 'sprite', part: 'blocks', blockId: 'hat'}).rows.map(b => b.id)).toEqual(['hat', 'body']);
    for (let i = 0; i < 280; i++) target.blocks.createBlock({id: `note${i}`, opcode: 'music_playNoteForBeats',
        topLevel: true, fields: {}, inputs: {}, next: null, parent: null});
    const page = inspectWorkspace(vm, {targetId: 'sprite', part: 'blocks', query: 'music_playNote', offset: 250});
    expect(page.rows).toHaveLength(30);
    expect(page.rows[29].id).toBe('note279');
    expect(page.nextOffset).toBeNull();
});
