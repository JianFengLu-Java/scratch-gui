// Parse declarations as data. In particular, never instantiate an extension to inspect getInfo:
// constructors and getInfo implementations may open devices or register runtime listeners.
const {parse} = require('acorn');
const fields = node => Object.fromEntries((node && node.properties || [])
    .filter(p => p.key && !p.computed).map(p => [p.key.name || p.key.value, p.value]));
const literal = node => node && node.type === 'Literal' ? node.value : undefined;
const enumValue = node => literal(node) || (node && node.property && node.property.name);
const label = node => {
    if (!node) return undefined;
    if (node.type !== 'CallExpression') return literal(node);
    return literal(node.arguments[0]) || literal(fields(node.arguments[0]).default);
};

module.exports = (source, builtinId) => {
    const pending = [parse(source, {ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true})];
    const rows = [];
    while (pending.length) {
        const node = pending.pop();
        if (node.type === 'ObjectExpression') {
            const category = fields(node);
            if (category.blocks && category.blocks.type === 'ArrayExpression') {
                const id = builtinId || literal(category.id);
                for (const elem of category.blocks.elements) {
                    const block = fields(elem);
                    const opcode = literal(block.opcode);
                    if (typeof opcode !== 'string') continue;
                    const args = Object.fromEntries(Object.entries(fields(block.arguments)).map(([key, arg]) => {
                        const spec = fields(arg);
                        return [key, {type: enumValue(spec.type), menu: literal(spec.menu),
                            defaultValue: literal(spec.defaultValue)}];
                    }));
                    rows.push({extensionId: id, opcode: id ? `${id}_${opcode}` : opcode,
                        blockType: enumValue(block.blockType), text: label(block.text), arguments: args});
                }
            }
        }
        for (const child of Object.values(node)) {
            if (Array.isArray(child)) {
                for (const item of child) if (item && item.type) pending.push(item);
            } else if (child && child.type) pending.push(child);
        }
    }
    return rows;
};
