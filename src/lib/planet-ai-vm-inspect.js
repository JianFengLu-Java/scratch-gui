import {blockCatalog, paletteEntry} from './planet-ai-block-catalog';

import extractExtensionMetadata from './planet-ai-extension-metadata';
import {readURL} from './planet-ai-network';
import builtinBlocks from './planet-ai-extension-blocks.json';
import {fetchExtensionLibrary} from './planet-extension-mirror';

const extensionBlocks = vm => {
    const rows = new Map(builtinBlocks.map(row => [row.opcode, row]));
    for (const category of vm.runtime._blockInfo || []) {
        for (const {info} of category.blocks || []) {
            if (!info || !info.opcode || info.hideFromPalette) continue;
            const opcode = `${category.id}_${info.opcode}`;
            rows.set(opcode, {extensionId: category.id, opcode, blockType: info.blockType,
                text: info.text, arguments: info.arguments});
        }
    }
    return rows.values();
};

export const INSPECT = 'workspace.inspect';

// Unlike the summary sent with every turn, this read walks the requested live target.
// A cursor counts matching records so even a script beyond the summary budget is reachable.
export const inspectWorkspace = (vm, args, signal) => {
    const target = vm.runtime.targets.find(t => t.isOriginal && t.id === (args.readTargetId || args.targetId));
    if (!target || !vm.editingTarget || vm.editingTarget.id !== args.targetId) throw new Error('读取目标已变化');
    const offset = args.offset === undefined ? 0 : args.offset;
    if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('读取位置无效');
    const query = String(args.query || '').toLowerCase();
    let entries;
    switch (args.part) {
    case 'targets':
        entries = vm.runtime.targets.filter(t => t.isOriginal).map(t => ({id: t.id, name: t.getName(), isStage: t.isStage}));
        break;
    case 'extensionBlocks':
        if (args.url) {
            return readURL(vm, args.url, signal, 1024 * 1024).then(({text, truncated}) => {
                if (truncated) throw new Error('扩展源码超过 1 MiB');
                const rows = extractExtensionMetadata(text);
                return {...pageEntries(rows, target.id, args.part, offset, query), source: 'static',
                    note: '仅包含源码中静态声明的积木，动态生成的积木在引入后可查。'};
            });
        }
        entries = extensionBlocks(vm);
        break;
    case 'extensionLibrary':
        return fetchExtensionLibrary().then(library => pageEntries(library.extensions.map(item => ({
            extensionId: item.id, name: item.name, description: item.description,
            url: `https://extensions.turbowarp.org/${item.slug}.js`
        })), target.id, args.part, offset, query));
    case 'palette':
        if (target !== vm.editingTarget) throw new Error('积木栏属于当前选中的目标');
        entries = Array.from(blockCatalog(vm) || [], ([opcode, block]) => ({opcode, ...paletteEntry(block)}));
        break;
    case 'scripts':
        entries = target.blocks.getScripts().map(id => {
            const b = target.blocks.getBlock(id);
            return {id, opcode: b.opcode, x: b.x, y: b.y, comment: b.comment};
        });
        break;
    case 'blocks': {
        if (args.blockId) {
            const pending = [args.blockId];
            const seen = new Set();
            entries = [];
            while (pending.length) {
                const id = pending.pop();
                if (seen.has(id)) continue;
                seen.add(id);
                if (!Object.prototype.hasOwnProperty.call(target.blocks._blocks, id)) throw new Error('找不到积木');
                const block = target.blocks.getBlock(id);
                entries.push(block);
                if (block.next) pending.push(block.next);
                for (const input of Object.values(block.inputs)) {
                    if (input.shadow) pending.push(input.shadow);
                    if (input.block) pending.push(input.block);
                }
            }
        } else entries = Object.values(target.blocks._blocks);
        break;
    }
    case 'comments': entries = Object.values(target.comments); break;
    case 'variables':
        entries = Object.values({...vm.runtime.getTargetForStage().variables, ...target.variables}).map(v =>
            ({id: v.id, name: v.name, type: v.type || 'scalar', value: Array.isArray(v.value) ?
                {length: v.value.length, firstItems: v.value.slice(0, 40)} : v.value}));
        break;
    default: throw new Error('未知的读取范围');
    }
    return pageEntries(entries, target.id, args.part, offset, query);
};

const pageEntries = (entries, targetId, part, offset, query) => {
    const rows = [];
    let matches = 0;
    let bytes = 0;
    let hasMore = false;
    for (const entry of entries) {
        const raw = JSON.stringify(entry);
        if (query && !raw.toLowerCase().includes(query)) continue;
        if (matches++ < offset) continue;
        const size = new TextEncoder().encode(raw).length;
        if (rows.length && (rows.length >= 50 || bytes + size > 11000)) { hasMore = true; break; }
        rows.push(size > 11000 ? {id: entry.id, opcode: entry.opcode, truncated: true, excerpt: raw.slice(0, 2400)} : entry);
        bytes += size;
    }
    return {targetId, part, rows, nextOffset: hasMore ? offset + rows.length : null};
};
