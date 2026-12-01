jest.mock('scratch-render-fonts', () => () => ({}), {virtual: true});
import {readFileSync} from 'fs';
import {runInNewContext} from 'vm';
import VM from 'scratch-vm/src/virtual-machine';
import {Planet3DExtension} from '../../../src/lib/planet-3d-extension';

const nativeMethod = (file, name) => {
    const source = readFileSync(require.resolve(`scratch-blocks/core/${file}.js`), 'utf8');
    const start = source.indexOf(`${name} = function(`);
    const end = source.indexOf('\n};', start) + 3;
    if (start < 0 || end < 3) throw new Error(`Missing installed Blockly method: ${name}`);
    return source.slice(start, end);
};

// Execute the installed ScratchBlocks jsonInit, interpolation and tokenizer unchanged.
// Only the DOM/field output sink is replaced, so no browser is required for parsing.
const nativeBlockParser = () => {
    const input = () => ({setCheck: jest.fn(), setAlign: jest.fn(), appendField: jest.fn()});
    const Blockly = {
        Block: function () {},
        utils: {},
        Msg: {},
        Extensions: {apply: jest.fn()},
        Field: {fromJson: value => value},
        FieldLabel: function (value) {
            this.value = value;
        }
    };
    const noop = () => {};
    Object.assign(Blockly.Block.prototype, {
        setColourFromJson_: noop,
        setInputsInline: noop,
        setOutput: noop,
        setPreviousStatement: noop,
        setNextStatement: noop,
        setOutputShape: noop,
        setCheckboxInFlyout: noop,
        setCategory: noop,
        appendValueInput: input,
        appendStatementInput: input,
        appendDummyInput: input
    });
    const context = {Blockly,
        goog: {
            asserts: {assert: (condition, message) => {
                if (!condition) throw new Error(message);
            }},
            isString: value => typeof value === 'string',
            string: {startsWith: (value, prefix) => value.startsWith(prefix)}
        }};
    for (const [file, name] of [
        ['utils', 'Blockly.utils.tokenizeInterpolation_'],
        ['utils', 'Blockly.utils.tokenizeInterpolation'],
        ['block', 'Blockly.Block.prototype.interpolate_'],
        ['block', 'Blockly.Block.prototype.jsonInit']
    ]) runInNewContext(nativeMethod(file, name), context);
    return json => {
        const block = new Blockly.Block();
        block.type = json.type;
        block.jsonInit(json);
        return block;
    };
};

test('all 3D block JSON, including reporters, initializes through native ScratchBlocks interpolation', async () => {
    const parse = nativeBlockParser();
    const vm = new VM();
    class TestExtension extends Planet3DExtension {
        getInfo () {
            return {...super.getInfo(), blockIconURI: 'data:image/svg+xml,%3Csvg%20fill%3D%22%23fff%22/%3E'};
        }
    }
    vm.extensionManager.addBuiltinExtension('planet3d', TestExtension);
    await vm.extensionManager.loadExtensionURL('planet3d');
    const category = vm.runtime._blockInfo.find(item => item.id === 'planet3d');
    // The VM appends block text directly to the icon prefix "%1 %2". A leading
    // digit creates "%23D" and is parsed as argument 23, regardless of icon URI.
    const previous = vm.runtime._convertForScratchBlocks({
        opcode: 'result', blockType: 'reporter', text: '3D 操作结果', disableMonitor: true
    }, category).json;
    expect(() => parse(previous)).toThrow('Message index %23 out of range');
    const blocks = vm.runtime.getBlocksJSON().filter(json => json && json.type.startsWith('planet3d_'));
    expect(blocks.map(json => json.type)).toEqual(expect.arrayContaining([
        'planet3d_position', 'planet3d_result', 'planet3d_objectExists'
    ]));
    for (const json of blocks) expect(() => parse(json)).not.toThrow();
    vm.quit();
});
