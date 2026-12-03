jest.mock('scratch-render-fonts', () => () => ({}), {virtual: true});
import {readFileSync} from 'fs';
import {runInNewContext} from 'vm';
import {parseDOM} from 'htmlparser2';
import Blocks from 'scratch-vm/src/engine/blocks';
import {serializeBlocks} from 'scratch-vm/src/serialization/sb3';
import {blockCatalog, graphRevision, paletteEntry} from '../../../src/lib/planet-ai-block-catalog';
import {prepareVmEdit} from '../../../src/lib/planet-ai-vm-edit';

const escapeXML = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Supply only the XML DOM sink. Block definitions, fields, validators, connections,
// default toolbox, and XML readers/writers all run from the installed ScratchBlocks.
class XmlNode {
    constructor (name, value) {
        this.nodeType = name === '#text' ? 3 : 1;
        this.nodeName = name;
        this.tagName = name;
        this.data = value;
        this.childNodes = [];
        this.attributes_ = Object.create(null);
        this.style = {};
    }
    get firstChild () { return this.childNodes[0] || null; }
    get lastChild () { return this.childNodes[this.childNodes.length - 1] || null; }
    get children () { return this.childNodes.filter(node => node.nodeType === 1); }
    get attributes () { return Object.entries(this.attributes_).map(([name, value]) => ({name, value})); }
    get textContent () { return this.nodeType === 3 ? this.data : this.childNodes.map(node => node.textContent).join(''); }
    set textContent (value) { this.childNodes = [new XmlNode('#text', String(value))]; }
    get outerHTML () {
        if (this.nodeType === 3) return escapeXML(this.data);
        const attrs = Object.entries(this.attributes_).map(([key, value]) => ` ${key}="${escapeXML(value)}"`).join('');
        return `<${this.nodeName}${attrs}>${this.childNodes.map(node => node.outerHTML).join('')}</${this.nodeName}>`;
    }
    setAttribute (name, value) { this.attributes_[name] = String(value); }
    getAttribute (name) { return Object.prototype.hasOwnProperty.call(this.attributes_, name) ? this.attributes_[name] : null; }
    hasAttribute (name) { return Object.prototype.hasOwnProperty.call(this.attributes_, name); }
    hasAttributes () { return Object.keys(this.attributes_).length > 0; }
    removeAttribute (name) { delete this.attributes_[name]; }
    hasChildNodes () { return this.childNodes.length > 0; }
    appendChild (node) { this.childNodes.push(node); node.parentNode = this; return node; }
    removeChild (node) { this.childNodes.splice(this.childNodes.indexOf(node), 1); return node; }
    cloneNode (deep) {
        const copy = new XmlNode(this.nodeName, this.data);
        copy.attributes_ = {...this.attributes_};
        if (deep) this.childNodes.forEach(node => copy.appendChild(node.cloneNode(true)));
        return copy;
    }
    getElementsByTagName (name) {
        return this.children.reduce((result, child) => result.concat(
            child.nodeName === name ? [child] : [], child.getElementsByTagName(name)), []);
    }
}

const xmlDocument = () => {
    const fromParsed = node => {
        const converted = new XmlNode(node.type === 'text' ? '#text' : node.name, node.data);
        for (const [key, value] of Object.entries(node.attribs || {})) converted.setAttribute(key, value);
        (node.children || []).forEach(child => converted.appendChild(fromParsed(child)));
        return converted;
    };
    return {
        createElement: name => new XmlNode(name),
        createTextNode: value => new XmlNode('#text', String(value)),
        DOMParser: class {
            parseFromString (source) {
                const document = new XmlNode('#document');
                parseDOM(source, {xmlMode: true, decodeEntities: true})
                    .forEach(node => document.appendChild(fromParsed(node)));
                return document;
            }
        }
    };
};

const setup = (types = ['sensing_keypressed', 'event_whenkeypressed', 'operator_add', 'control_repeat', 'control_wait']) => {
    const document = xmlDocument();
    const context = {console, setTimeout, clearTimeout, document, DOMParser: document.DOMParser,
        navigator: {userAgent: 'node'}};
    context.window = context;
    for (const file of ['blockly_compressed_vertical.js', 'msg/messages.js', 'blocks_compressed.js',
        'blocks_compressed_vertical.js']) {
        runInNewContext(readFileSync(require.resolve(`scratch-blocks/${file}`), 'utf8'), context);
    }
    const B = context.Blockly;
    B.Events.disable();
    const workspace = new B.Workspace();
    const flyout = new B.Workspace();
    B.mainWorkspace = workspace;
    workspace.getFlyout = () => ({getWorkspace: () => flyout});
    B.getMainWorkspace = () => workspace;
    const toolbox = B.Xml.textToDom(B.Blocks.defaultToolbox);
    types.forEach(type => {
        const node = toolbox.getElementsByTagName('block').find(block => block.getAttribute('type') === type);
        if (!node) throw new Error(`Missing native toolbox template: ${type}`);
        B.Xml.domToBlock(node.cloneNode(true), flyout);
    });
    global.window = {ScratchBlocks: B};
    global.document = document;
    const runtime = {threads: [], _blockInfo: [], on: jest.fn(), emitProjectChanged: jest.fn()};
    const target = {id: 'sprite', isOriginal: true, getName: () => '角色', variables: {}, comments: {},
        blocks: new Blocks(runtime)};
    runtime.targets = [target];
    runtime.getTargetForStage = () => target;
    const vm = {runtime, editingTarget: target, on: jest.fn(), emit: jest.fn(),
        extensionManager: {isBuiltinExtension: () => false, isExtensionLoaded: () => false},
        emitWorkspaceUpdate: jest.fn(), emitTargetsUpdate: jest.fn()};
    const plan = operations => prepareVmEdit(vm, {targetId: target.id, revision: graphRevision(target), operations});
    return {B, document, workspace, flyout, runtime, target, vm, plan};
};

afterEach(() => {
    delete global.window;
    delete global.document;
});

test('describes a native menu on its parent without adding a draggable menu to the palette', () => {
    const {vm} = setup();
    const catalog = blockCatalog(vm);
    expect(catalog.has('sensing_keyoptions')).toBe(false);
    const entry = paletteEntry(catalog.get('sensing_keypressed'));
    expect(entry.inputs.KEY_OPTION).toBe('sensing_keyoptions');
    expect(entry.shadows.KEY_OPTION).toMatchObject({opcode: 'sensing_keyoptions',
        fields: {KEY_OPTION: 'menu'}});
    expect(entry.menus.KEY_OPTION).toEqual(expect.arrayContaining(['space', 'left arrow', 'a']));
    expect(entry.values.KEY_OPTION).toBe('space');
    expect(paletteEntry(catalog.get('event_whenkeypressed')).fields.KEY_OPTION).toContain('space');
});

test('sets native menu values on the parent and rejects invalid choices without writes', () => {
    const {target, vm, plan} = setup();
    const revision = graphRevision(target);
    expect(() => plan([{op: 'create', id: 'key', opcode: 'sensing_keypressed',
        values: {KEY_OPTION: 'not a real key'}}])).toThrow('不是当前菜单中的值');
    expect(graphRevision(target)).toBe(revision);
    expect(vm.emitWorkspaceUpdate).not.toHaveBeenCalled();
    const edit = plan([{op: 'create', id: 'key', opcode: 'sensing_keypressed', values: {KEY_OPTION: 'left arrow'}}]);
    expect(graphRevision(target)).toBe(revision);
    const [root] = edit.apply().createdTopBlockIds;
    const input = target.blocks.getBlock(root).inputs.KEY_OPTION;
    expect(input.block).toBe(input.shadow);
    expect(target.blocks.getBlock(input.block)).toMatchObject({opcode: 'sensing_keyoptions', shadow: true,
        parent: root, fields: {KEY_OPTION: {value: 'left arrow'}}});
});

test.each(['inline', 'connect', 'menu-first'])('normalizes an explicit menu using %s operations', mode => {
    const {target, vm, plan} = setup();
    const revision = graphRevision(target);
    const parent = {op: 'create', id: 'pressed', opcode: 'sensing_keypressed'};
    const menu = {op: 'create', id: 'key', opcode: 'sensing_keyoptions', fields: {KEY_OPTION: 'a'}};
    const connection = {parent: 'pressed', slot: 'KEY_OPTION'};
    const operations = mode === 'inline' ? [parent, {...menu, ...connection}] :
        mode === 'menu-first' ? [menu, parent, {op: 'connect', id: 'key', ...connection}] :
            [parent, menu, {op: 'connect', id: 'key', ...connection}];
    operations.push({op: 'set', id: 'key', fields: {KEY_OPTION: 'right arrow'}});
    const edit = plan(operations);
    expect(edit.preview.description).toContain('sensing_keyoptions');
    expect(graphRevision(target)).toBe(revision);
    expect(vm.emitWorkspaceUpdate).not.toHaveBeenCalled();
    const result = edit.apply();
    expect(result.operationCount).toBe(operations.length);
    expect(result.createdTopBlockIds).toHaveLength(1);
    const [root] = result.createdTopBlockIds;
    const input = target.blocks.getBlock(root).inputs.KEY_OPTION;
    expect(input.block).toBe(input.shadow);
    expect(target.blocks.getBlock(input.shadow)).toMatchObject({opcode: 'sensing_keyoptions',
        parent: root, shadow: true, topLevel: false, fields: {KEY_OPTION: {value: 'right arrow'}}});
    expect(Object.keys(target.blocks._blocks)).toHaveLength(2);
    expect(target.blocks.getScripts()).toEqual([root]);
    const [saved] = serializeBlocks(target.blocks._blocks);
    expect(saved[input.shadow]).toMatchObject({opcode: 'sensing_keyoptions', shadow: true, parent: root});
    expect(saved[root].inputs.KEY_OPTION).toContain(input.shadow);
});

test('reuses an existing native shadow and retains its value when create has no explicit fields', () => {
    const {target, plan} = setup();
    const [root] = plan([{op: 'create', id: 'pressed', opcode: 'sensing_keypressed',
        values: {KEY_OPTION: 'left arrow'}}]).apply().createdTopBlockIds;
    const shadow = target.blocks.getBlock(root).inputs.KEY_OPTION.shadow;
    const edit = plan([{op: 'create', id: 'key', opcode: 'sensing_keyoptions', parent: root, slot: 'KEY_OPTION'}]);
    expect(target.blocks.getBlock(shadow).fields.KEY_OPTION.value).toBe('left arrow');
    edit.apply();
    expect(target.blocks.getBlock(root).inputs.KEY_OPTION.shadow).toBe(shadow);
    expect(target.blocks.getBlock(shadow).fields.KEY_OPTION.value).toBe('left arrow');
    expect(Object.keys(target.blocks._blocks)).toHaveLength(2);
});

test.each([
    ['control_repeat', 'TIMES', 'math_whole_number', 'NUM', 12],
    ['control_wait', 'DURATION', 'math_positive_number', 'NUM', 0.25],
    ['operator_length', 'STRING', 'text', 'TEXT', '你好'],
    ['sensing_touchingcolor', 'COLOR', 'colour_picker', 'COLOUR', '#123abc']
])('uses the official %s literal shadow without publishing a new reporter', (opcode, slot, type, field, value) => {
    const {target, plan} = setup([opcode]);
    const edit = plan([{op: 'create', id: 'parent', opcode},
        {op: 'create', id: 'literal', opcode: type},
        {op: 'set', id: 'literal', fields: {[field]: value}},
        {op: 'connect', id: 'literal', parent: 'parent', slot}]);
    const [root] = edit.apply().createdTopBlockIds;
    const input = target.blocks.getBlock(root).inputs[slot];
    expect(input.block).toBe(input.shadow);
    expect(target.blocks.getBlock(input.shadow)).toMatchObject({opcode: type, shadow: true,
        fields: {[field]: {value: String(value)}}});
    expect(target.blocks.getScripts()).toEqual([root]);
    expect(Object.keys(target.blocks._blocks)).toHaveLength(2);
});

test.each([
    [{op: 'create', id: 'menu', opcode: 'sensing_keyoptions'}, '需要连接到对应输入槽'],
    [{op: 'create', id: 'menu', opcode: 'sensing_not_a_menu'}, '积木栏没有'],
    [{op: 'create', id: 'menu', opcode: 'unloadedExtension_menu'}, '积木栏没有'],
    [{op: 'create', id: 'menu', opcode: 'sensing_keyoptions', parent: 'parent', slot: 'next'}, '对应的父输入'],
    [{op: 'create', id: 'menu', opcode: 'sensing_keyoptions', parent: 'parent', slot: 'missing'}, '没有匹配'],
    [{op: 'create', id: 'menu', opcode: 'math_whole_number', parent: 'parent', slot: 'KEY_OPTION'}, '没有匹配'],
    [{op: 'create', id: 'menu', opcode: 'sensing_keyoptions', parent: 'parent', slot: 'KEY_OPTION',
        fields: {KEY_OPTION: 'invalid key'}}, '不是当前菜单中的值'],
    [{op: 'create', id: 'menu', opcode: 'sensing_keyoptions', parent: 'parent', slot: 'KEY_OPTION',
        fields: {UNKNOWN: 'a'}}, '没有字段']
])('rejects an unsupported native shadow plan atomically: %j', (operation, error) => {
    const {target, vm, plan} = setup();
    const revision = graphRevision(target);
    expect(() => plan([{op: 'create', id: 'parent', opcode: 'sensing_keypressed'}, operation])).toThrow(error);
    expect(graphRevision(target)).toBe(revision);
    expect(target.blocks.getScripts()).toEqual([]);
    expect(vm.emitWorkspaceUpdate).not.toHaveBeenCalled();
});

test('rejects an invalid deferred menu without publishing earlier valid operations', () => {
    const {target, plan} = setup();
    const revision = graphRevision(target);
    expect(() => plan([{op: 'create', id: 'parent', opcode: 'sensing_keypressed'},
        {op: 'create', id: 'menu', opcode: 'sensing_keyoptions', fields: {KEY_OPTION: 'invalid key'}},
        {op: 'comment', id: 'note', text: 'also staged'},
        {op: 'connect', id: 'menu', parent: 'parent', slot: 'KEY_OPTION'}])).toThrow('第 4 项');
    expect(graphRevision(target)).toBe(revision);
    expect(target.comments).toEqual({});
});

test('validates a shared menu against the destination parent instance', () => {
    const {B, flyout, target, plan} = setup();
    const first = flyout.getTopBlocks(false).find(block => block.type === 'sensing_keypressed');
    const second = B.Xml.domToBlock(B.Xml.blockToDom(first, true), flyout);
    second.type = 'fixture_otherKey';
    const native = second.getInput('KEY_OPTION').connection.targetBlock();
    native.getField('KEY_OPTION').getOptions = () => [['destination choice', 'destination choice']];
    const edit = plan([{op: 'create', id: 'menu', opcode: 'sensing_keyoptions',
        fields: {KEY_OPTION: 'destination choice'}},
    {op: 'create', id: 'other', opcode: 'fixture_otherKey'},
    {op: 'connect', id: 'menu', parent: 'other', slot: 'KEY_OPTION'}]);
    const [root] = edit.apply().createdTopBlockIds;
    const input = target.blocks.getBlock(root).inputs.KEY_OPTION;
    expect(target.blocks.getBlock(input.shadow).fields.KEY_OPTION.value).toBe('destination choice');
});

test('rejects occupied inputs, duplicate menu claims and reparenting an existing shadow', () => {
    const {target, plan} = setup();
    const parent = {op: 'create', id: 'parent', opcode: 'sensing_keypressed'};
    const menu = {op: 'create', id: 'menu', opcode: 'sensing_keyoptions', parent: 'parent', slot: 'KEY_OPTION'};
    expect(() => plan([parent, {op: 'create', id: 'reporter', opcode: 'operator_add',
        parent: 'parent', slot: 'KEY_OPTION'}, menu])).toThrow('该输入已有积木');
    expect(() => plan([parent, menu, {...menu, id: 'other-menu'}])).toThrow('已由另一项');
    const [root] = plan([parent]).apply().createdTopBlockIds;
    const shadow = target.blocks.getBlock(root).inputs.KEY_OPTION.shadow;
    const revision = graphRevision(target);
    expect(() => plan([{op: 'create', id: 'other', opcode: 'sensing_keypressed'},
        {op: 'connect', id: shadow, parent: 'other', slot: 'KEY_OPTION'}])).toThrow('不能改变内部默认积木的连接');
    expect(graphRevision(target)).toBe(revision);
});

test('requires the currently enabled extension parent for its internal menu', () => {
    const {B, vm, flyout, runtime, target, plan} = setup();
    B.defineBlocksWithJsonArray([
        {type: 'fixture_select', message0: 'choice %1', args0: [{type: 'input_value', name: 'CHOICE'}],
            previousStatement: null, nextStatement: null},
        {type: 'fixture_menu', message0: '%1', args0: [{type: 'field_dropdown', name: 'CHOICE',
            options: [['one', 'one'], ['two', 'two']]}], output: 'String'}
    ]);
    const node = B.Xml.textToDom('<xml><block type="fixture_select"><value name="CHOICE">' +
        '<shadow type="fixture_menu"></shadow></value></block></xml>').firstChild;
    B.Xml.domToBlock(node, flyout);
    runtime._blockInfo = [{id: 'fixture'}];
    let enabled = false;
    vm.extensionManager.isExtensionLoaded = id => enabled && id === 'fixture';
    const operations = [{op: 'create', id: 'parent', opcode: 'fixture_select'},
        {op: 'create', id: 'menu', opcode: 'fixture_menu', fields: {CHOICE: 'two'}, parent: 'parent', slot: 'CHOICE'}];
    expect(blockCatalog(vm).has('fixture_select')).toBe(false);
    expect(() => plan([operations[1]])).toThrow('积木栏没有 fixture_menu');
    enabled = true;
    expect(blockCatalog(vm).has('fixture_select')).toBe(true);
    expect(blockCatalog(vm).has('fixture_menu')).toBe(false);
    const edit = plan(operations);
    const before = graphRevision(target);
    enabled = false;
    expect(edit.apply).toThrow('积木栏已变化');
    expect(graphRevision(target)).toBe(before);
    enabled = true;
    const [root] = edit.apply().createdTopBlockIds;
    const shadow = target.blocks.getBlock(root).inputs.CHOICE.shadow;
    expect(target.blocks.getBlock(shadow).fields.CHOICE.value).toBe('two');
    enabled = false;
    const revision = graphRevision(target);
    expect(() => plan([{...operations[1], parent: root}])).toThrow('积木栏没有 fixture_menu');
    expect(graphRevision(target)).toBe(revision);
});
