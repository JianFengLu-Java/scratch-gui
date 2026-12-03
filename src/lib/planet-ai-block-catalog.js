// The rendered flyout contains the target-specific toolbox, including dynamic menus and extension mutations.
import {isExtensionEnabled} from './planet-extension-management';
import extensionLibrary from './libraries/extensions/index.jsx';

const B = () => window.ScratchBlocks;
export const editorWorkspace = () => B() && B().getMainWorkspace && B().getMainWorkspace();
const builtinIds = extensionLibrary.filter(item => item && item.extensionId && !item.disabled && !item.extensionURL)
    .map(item => item.extensionId);
export const availableBuiltins = vm => builtinIds.filter(id => vm.extensionManager.isBuiltinExtension(id) &&
    !isExtensionEnabled(vm, id));

const supplementalPalettes = new WeakMap();
const supplementalTemplates = blocks => {
    if (supplementalPalettes.has(blocks)) return supplementalPalettes.get(blocks);
    // DataCategory omits the entire variable/list family until the first declaration.
    // Materialize its official templates off-screen so a single patch can declare and use a list.
    const workspace = new blocks.Workspace();
    blocks.Events.disable();
    try {
        workspace.createVariable('variable', '', 'assistant-scalar');
        workspace.createVariable('list', 'list', 'assistant-list');
        const category = blocks.DataCategory({
            getVariablesOfType: type => workspace.getVariablesOfType(type),
            registerButtonCallback: () => {}
        });
        const templates = category.filter(node => node.tagName.toLowerCase() === 'block')
            .map(node => blocks.Xml.domToBlock(node.cloneNode(true), workspace));
        // Number literals normally appear only as input shadows, never as flyout roots.
        // Use a regular reporter template so a plan can create and then connect its numeric operand.
        templates.push(workspace.newBlock('math_number'));
        supplementalPalettes.set(blocks, templates);
        return templates;
    } finally {
        blocks.Events.enable();
    }
};

export const hashString = str => {
    let hash = 2166136261;
    for (let i = 0; i < str.length; i++) hash = Math.imul(hash ^ str.charCodeAt(i), 16777619);
    return (hash >>> 0).toString(36);
};

export const graphRevision = target => hashString(JSON.stringify([target.blocks._blocks, target.comments]));

const fieldSpec = field => {
    if (field.referencesVariables && field.referencesVariables()) return 'variableId';
    if (!field.getOptions) return 'literal';
    try {
        return field.getOptions().map(option => String(option[1]));
    } catch {
        // An extension can require a peripheral before it has menu choices.
        return [];
    }
};

export const describeBlock = block => {
    const shape = block.outputConnection ? (block.outputConnection.check_ || ['reporter']).join('|') :
        block.previousConnection ? (block.nextConnection ? 'stack' : 'end') : 'hat';
    const inputs = Object.create(null);
    const fields = Object.create(null);
    for (const input of block.inputList) {
        for (const field of input.fieldRow) {
            if (field.name && field.SERIALIZABLE) fields[field.name] = fieldSpec(field);
        }
        if (!input.connection || !input.name) continue;
        const child = input.connection.targetBlock();
        inputs[input.name] = input.type === B().NEXT_STATEMENT ? 'stack' :
            child && child.isShadow() ? child.type : (input.connection.check_ || ['reporter']).join('|');
    }
    return {shape, inputs, fields};
};

export const blockCatalog = vm => {
    const workspace = editorWorkspace();
    const flyout = workspace && workspace.getFlyout && workspace.getFlyout();
    if (!flyout || !vm.editingTarget || !vm.editingTarget.blocks._blocks) return null;
    const blocks = B();
    const entries = new Map();
    const extensionIds = new Set(vm.runtime._blockInfo.map(category => category.id));
    const add = block => {
        if (block.disabled) return;
        const prefix = block.type.split('_')[0];
        if (extensionIds.has(prefix) && !isExtensionEnabled(vm, prefix)) return;
        const mutation = block.mutationToDom && block.mutationToDom();
        const variant = mutation && (mutation.getAttribute('proccode') ||
            (mutation.hasAttribute('blockinfo') ? hashString(mutation.outerHTML) : null));
        const key = variant ? `${block.type}:${variant}` : block.type;
        if (!entries.has(key)) entries.set(key, block);
    };
    flyout.getWorkspace().getTopBlocks(false).forEach(add);
    supplementalTemplates(blocks).forEach(add);
    return entries;
};

export const paletteEntry = block => {
    const {shape, fields, inputs} = describeBlock(block);
    const entry = {shape};
    if (Object.keys(inputs).length) entry.inputs = inputs;
    const brief = options => options.slice(0, 80).map(item => item.slice(0, 96));
    if (Object.keys(fields).length) {
        entry.fields = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, Array.isArray(v) ? brief(v) : v]));
    }
    for (const input of block.inputList) {
        const child = input.connection && input.connection.targetBlock();
        if (!child || !child.isShadow()) continue;
        // These are input defaults, not draggable palette entries. Expose their
        // field names and a values example without advertising standalone menus.
        const shadowFields = describeBlock(child).fields;
        if (!entry.shadows) entry.shadows = Object.create(null);
        entry.shadows[input.name] = {
            opcode: child.type,
            fields: Object.fromEntries(Object.entries(shadowFields)
                .map(([key, value]) => [key, Array.isArray(value) ? 'menu' : value]))
        };
        const keys = Object.keys(shadowFields);
        if (keys.length === 1) {
            const field = child.getField && child.getField(keys[0]);
            if (field && field.getValue) {
                if (!entry.values) entry.values = Object.create(null);
                entry.values[input.name] = field.getValue();
            }
        }
        for (const row of child.inputList) for (const field of row.fieldRow) {
            if (!field.name || !field.getOptions) continue;
            const menu = fieldSpec(field);
            if (!entry.menus) entry.menus = Object.create(null);
            entry.menus[input.name] = Array.isArray(menu) ? brief(menu) : menu;
        }
    }
    return entry;
};

export const editorBlockReference = (vm, catalog) => {
    const palette = Object.create(null);
    let used = 0;
    let truncated = false;
    for (const [key, block] of catalog) {
        const entry = paletteEntry(block);
        const size = new TextEncoder().encode(key + JSON.stringify(entry)).length + 6;
        if (used + size > 52000) { truncated = true; continue; }
        palette[key] = entry;
        used += size;
    }
    return {revision: graphRevision(vm.editingTarget), palette, paletteTruncated: truncated,
        inputValueUsage: 'Set native input defaults with values: {INPUT: value}. ' +
            'shadows describes their opcode and fields; internal shadows require the matching parent and slot.',
        availableBuiltins: availableBuiltins(vm)};
};
