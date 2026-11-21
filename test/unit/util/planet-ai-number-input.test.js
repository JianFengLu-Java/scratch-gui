jest.mock('scratch-render-fonts', () => () => ({}), {virtual: true});
import Blocks from 'scratch-vm/src/engine/blocks';
import {serializeBlocks} from 'scratch-vm/src/serialization/sb3';
import {blockCatalog, graphRevision, paletteEntry} from '../../../src/lib/planet-ai-block-catalog';
import {prepareVmEdit} from '../../../src/lib/planet-ai-vm-edit';

const number = {type: 'math_number', outputConnection: {check_: ['Number']},
    inputList: [{fieldRow: [{name: 'NUM', SERIALIZABLE: true}]}]};
const operand = {name: 'NUM1', fieldRow: [], connection: {targetBlock: () => null}};
const operator = {type: 'operator_add', inputList: [operand], getInput: () => operand,
    outputConnection: {check_: ['Number']}};

afterEach(() => { delete global.window; });

test('creates and saves numeric inputs with no number block in the sprite flyout', () => {
    const workspace = {getFlyout: () => ({getWorkspace: () => ({getTopBlocks: () => [operator]})}),
        getBlockById: () => null};
    global.window = {ScratchBlocks: {NEXT_STATEMENT: 3, getMainWorkspace: () => workspace, Events: {disable () {}, enable () {}},
        Workspace: class {
            createVariable () {}
            newBlock (type) {
                expect(type).toBe('math_number');
                return number;
            }
        },
        DataCategory: () => [],
        Xml: {blockToDom: block => ({outerHTML: block === operator ?
            '<block type="operator_add"><value name="NUM1"><shadow type="math_number"><field name="NUM">0</field></shadow></value></block>' :
            '<block type="math_number"><field name="NUM">0</field></block>'})}
    }};
    const runtime = {threads: [], _blockInfo: [], emitProjectChanged: jest.fn()};
    const target = {id: 'sprite', getName: () => '角色', variables: {}, comments: {}, blocks: new Blocks(runtime)};
    runtime.getTargetForStage = () => target;
    const vm = {runtime, editingTarget: target, emitWorkspaceUpdate: jest.fn(), emitTargetsUpdate: jest.fn(), emit: jest.fn()};
    const plan = operations => prepareVmEdit(vm, {targetId: target.id, revision: graphRevision(target), operations});
    const createNumber = {op: 'create', id: 'value', opcode: 'math_number', fields: {NUM: -2.5}};
    expect(blockCatalog(vm).has('math_number')).toBe(true);
    expect(paletteEntry(blockCatalog(vm).get('math_number'))).toMatchObject({shape: 'Number', fields: {NUM: 'literal'}});
    expect(() => plan([createNumber])).toThrow('数值积木需要连接到输入槽');
    for (const inline of [true, false]) {
        const ops = [{op: 'create', id: 'sum', opcode: 'operator_add'}];
        const link = {parent: 'sum', slot: 'NUM1'};
        ops.push(inline ? {...createNumber, ...link} : createNumber);
        if (!inline) ops.push({op: 'connect', id: 'value', ...link});
        const edit = plan(ops);
        const [root] = edit.apply().createdTopBlockIds;
        const input = target.blocks.getBlock(root).inputs.NUM1;
        expect(target.blocks.getBlock(input.block)).toMatchObject({parent: root, fields: {NUM: {value: '-2.5'}}});
        const [saved] = serializeBlocks(target.blocks._blocks);
        expect(saved[root].inputs.NUM1).toContainEqual([4, '-2.5']);
    }
});
