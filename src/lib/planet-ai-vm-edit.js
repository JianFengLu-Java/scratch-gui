import adaptBlock from 'scratch-vm/src/engine/adapter';
import Comment from 'scratch-vm/src/engine/comment';
import uid from 'scratch-vm/src/util/uid';
import {blockCatalog, describeBlock, editorWorkspace, graphRevision} from './planet-ai-block-catalog';

export const VM_TOOLBOX_CHANGED = 'PLANET_ASSISTANT_TOOLBOX_CHANGED';

const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const check = (condition, message) => { if (!condition) throw new Error(message); };
const xml = (tag, attributes = {}) => {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
};
const coordinate = value => {
    check(Number.isFinite(value) && Math.abs(value) <= 1000000, '坐标超出工作区范围');
    return value;
};
const text = (value, max = 160) => {
    check(typeof value === 'string' && value.trim() && value.length <= max, '缺少有效的名称或标识');
    return value;
};
const primitives = obj => {
    check(obj && typeof obj === 'object' && !Array.isArray(obj), '字段和输入需要使用键值对象');
    for (const value of Object.values(obj)) {
        check(['number', 'string', 'boolean'].includes(typeof value) && String(value).length <= 2000, '无效的字段值');
    }
    return Object.entries(obj);
};
const fieldTypes = {VARIABLE: '', LIST: 'list', BROADCAST_OPTION: 'broadcast_msg'};
const names = {create: '新增积木', duplicate: '复制积木', define: '定义积木', set: '修改参数', connect: '连接', detach: '拆开',
    move: '移动', delete: '删除子树', declare: '声明数据', comment: '写注释', uncomment: '删除注释'};

// Use the VM's own graph operations on a detached container. Until every edit has passed,
// the project, running threads, Blockly and autosave listeners see the original state.
export const prepareVmEdit = (vm, args) => {
    const target = vm.editingTarget;
    check(target && args.targetId === target.id && args.revision === graphRevision(target), '工作区已变化，请根据当前项目重新规划');
    check(Array.isArray(args.operations) && args.operations.length && args.operations.length <= 80, '每次可编辑 1 至 80 项');
    const catalog = blockCatalog(vm);
    check(catalog, '积木工作区尚未准备好');
    const B = window.ScratchBlocks;
    const workspace = editorWorkspace();
    check(!workspace.options || !workspace.options.readOnly, '当前项目为只读');
    const graph = target.blocks.duplicate();
    graph.forceNoGlow = true;
    const stage = vm.runtime.getTargetForStage();
    const comments = Object.assign(Object.create(null), target.comments);
    const variables = new Map(Object.values({...stage.variables, ...target.variables}).map(v => [v.id, v]));
    const declarations = [];
    const aliases = new Map();
    const shapes = new Map();
    // Internal menus/literals may be named before a later connect operation.
    // Keep them outside the staged VM graph until their native parent is known.
    const pendingShadows = new Map();
    const claimedShadows = new Set();
    const shadowParents = new Set();
    const shadowTemplates = new Map();
    for (const template of catalog.values()) {
        for (const input of template.inputList) {
            const child = input.connection && input.connection.targetBlock();
            if (child && child.isShadow() && child.outputConnection && !shadowTemplates.has(child.type)) {
                shadowTemplates.set(child.type, child);
            }
        }
    }
    const touchedRoots = new Set();
    const procedureCodesRemoved = new Set();
    const descriptions = [];
    const resolve = id => aliases.get(id) || text(id);
    const bind = (alias, realId) => {
        text(alias);
        check(!aliases.has(alias) && !own(graph._blocks, alias) && !own(comments, alias) && !variables.has(alias),
            '操作中的新标识重复');
        aliases.set(alias, realId);
    };
    const find = id => {
        const key = resolve(id);
        if (pendingShadows.has(key)) return pendingShadows.get(key).block;
        check(own(graph._blocks, key), '找不到引用的积木');
        const block = graph.getBlock(key);
        touchedRoots.add(graph.getTopLevelScript(key));
        return block;
    };
    const templateFor = block => shapes.get(block.id) || workspace.getBlockById(block.id) || catalog.get(block.opcode);
    const spec = block => {
        const template = templateFor(block);
        check(template, `无法读取 ${block.opcode} 的连接定义`);
        return template.inputList ? describeBlock(template) : template;
    };
    const insert = (node, template) => {
        const records = adaptBlock({xml: node});
        for (const record of records) graph.createBlock(record);
        const root = records.find(record => record.topLevel);
        shapes.set(root.id, template);
        // Keep native shadow fields and extension menu validators for literal edits.
        if (template.inputList) {
            for (const input of template.inputList) {
                const child = input.connection && input.connection.targetBlock();
                if (child && child.isShadow() && root.inputs[input.name]) shapes.set(root.inputs[input.name].shadow, child);
            }
        }
        return root;
    };
    const variableField = (block, key, value) => {
        const type = fieldTypes[key];
        const id = aliases.get(value) || value;
        const variable = variables.get(id) || Array.from(variables.values()).find(v => v.type === type && v.name === value);
        check(variable && variable.type === type, `找不到 ${key} 对应的变量、列表或广播`);
        Object.assign(block.fields[key], {value: variable.name, id: variable.id, variableType: type});
    };
    const setField = (block, key, value) => {
        check(own(block.fields, key), `${block.opcode} 没有字段 ${key}`);
        const pending = pendingShadows.get(block.id);
        if (pending) {
            // Validate against the destination's live menu, not a different
            // instance of the same menu type in the flyout.
            pending.fields.set(key, value);
            return;
        }
        if (own(fieldTypes, key)) return variableField(block, key, value);
        const template = templateFor(block);
        const field = template && template.getField && template.getField(key);
        if (field && field.getOptions) {
            check(field.getOptions().some(option => String(option[1]) === String(value)), `${key} 不是当前菜单中的值`);
        }
        if (block.opcode.startsWith('math_')) check(value !== '' && Number.isFinite(Number(value)), '数值输入无效');
        if (block.opcode === 'colour_picker') check(/^#[0-9a-f]{6}$/i.test(value), '颜色需要六位十六进制值');
        block.fields[key].value = String(value);
        if (block.opcode === 'control_stop' && key === 'STOP_OPTION') {
            const hasNext = value === 'other scripts in sprite' || value === 'other scripts in stage';
            check(hasNext || !block.next, '请先拆开停止积木后方的脚本');
            block.mutation.hasnext = String(hasNext);
            shapes.set(block.id, {...spec(block), shape: hasNext ? 'stack' : 'end'});
        }
    };
    const fill = (block, op) => {
        for (const [key, value] of primitives(op.fields || {})) setField(block, key, value);
        for (const [key, value] of primitives(op.values || {})) {
            const input = own(block.inputs, key) && block.inputs[key];
            check(input && input.shadow && input.block === input.shadow, `${key} 需要连接积木，或先拆开已有输入`);
            const child = graph.getBlock(input.shadow);
            const keys = Object.keys(child.fields);
            check(keys.length === 1, `${key} 需要指定具体字段`);
            setField(child, keys[0], value);
        }
    };
    const detach = block => {
        check(!block.shadow, '默认输入不能单独拆开');
        if (!block.parent) return;
        const parent = graph.getBlock(block.parent);
        const input = Object.values(parent.inputs).find(item => item.block === block.id);
        graph.moveBlock({id: block.id, oldParent: parent.id, oldInput: input && input.name});
        if (input) input.block = input.shadow;
    };
    const connect = (block, op) => {
        const parent = find(op.parent);
        const slot = text(op.slot);
        const pending = pendingShadows.get(block.id);
        if (pending) {
            check(!parent.shadow && slot !== 'next', '内部默认积木需要对应的父输入');
            // Existing workspace blocks can outlive a disabled extension. A new
            // menu must still be backed by a currently available parent template.
            check(Array.from(catalog.values()).some(template => template.type === parent.opcode),
                `当前角色的积木栏没有 ${parent.opcode}`);
            shadowParents.add(parent.opcode);
            const source = templateFor(parent);
            const inlet = source && source.getInput && source.getInput(slot);
            const native = inlet && inlet.connection && inlet.connection.targetBlock();
            const input = own(parent.inputs, slot) && parent.inputs[slot];
            check(!input || input.block === input.shadow, '该输入已有积木，请先拆开');
            check(native && native.isShadow() && native.type === block.opcode && input && input.shadow,
                `${parent.opcode}.${slot} 没有匹配的 ${block.opcode} 默认输入`);
            check(!claimedShadows.has(input.shadow), '该输入已由另一项默认积木创建操作使用');
            const child = graph.getBlock(input.shadow);
            check(child && child.shadow && child.opcode === native.type, '默认输入与积木定义不匹配');
            shapes.set(child.id, native);
            for (const [key, value] of pending.fields) setField(child, key, value);
            for (const [alias, id] of aliases) {
                if (id === block.id) aliases.set(alias, child.id);
            }
            claimedShadows.add(child.id);
            pendingShadows.delete(block.id);
            shapes.delete(block.id);
            return;
        }
        check(!block.shadow && !parent.shadow, '不能改变内部默认积木的连接');
        for (let p = parent; p; p = p.parent && graph.getBlock(p.parent)) check(p !== block, '积木连接形成循环');
        const parentSpec = spec(parent);
        const childSpec = spec(block);
        const statement = ['stack', 'end'].includes(childSpec.shape);
        if (slot === 'next') {
            check(['hat', 'stack'].includes(parentSpec.shape) && statement, '这里不能连接下一块');
            check(!parent.next || parent.next === block.id, '已有后续积木，请先拆开');
        } else {
            check(own(parentSpec.inputs, slot), `${parent.opcode} 没有输入 ${slot}`);
            const type = parentSpec.inputs[slot];
            const childIsValue = !['hat', 'stack', 'end'].includes(childSpec.shape);
            check(type === 'stack' ? statement : childIsValue, '输入与积木形状不匹配');
            const source = templateFor(parent);
            const inlet = source && source.getInput && source.getInput(slot);
            const checks = inlet && inlet.connection && inlet.connection.check_;
            if (checks || type === 'Boolean') {
                const output = childSpec.shape.split('|');
                check(childIsValue && (output.includes('reporter') || (checks || ['Boolean']).some(c => output.includes(c))),
                    '输入需要不同类型的报告积木');
            }
            const input = own(parent.inputs, slot) && parent.inputs[slot];
            check(!input || !input.block || input.block === input.shadow || input.block === block.id, '该输入已有积木，请先拆开');
        }
        detach(block);
        graph.moveBlock({id: block.id, newParent: parent.id, newInput: slot === 'next' ? undefined : slot});
    };
    const duplicate = op => {
        const source = find(op.source);
        check(!source.shadow && source.opcode !== 'procedures_definition', '请选择普通积木或脚本进行复制');
        const mapping = new Map();
        const pending = [source.id];
        while (pending.length) {
            const id = pending.pop();
            if (!id || mapping.has(id)) continue;
            const block = graph.getBlock(id);
            mapping.set(id, uid());
            pending.push(block.next);
            for (const input of Object.values(block.inputs)) pending.push(input.block, input.shadow);
        }
        for (const [id, copiedId] of mapping) {
            const original = graph.getBlock(id);
            const b = JSON.parse(JSON.stringify(original));
            b.id = copiedId;
            b.topLevel = id === source.id;
            b.parent = b.topLevel ? null : mapping.get(b.parent);
            b.next = mapping.get(b.next) || null;
            for (const input of Object.values(b.inputs)) {
                input.block = mapping.get(input.block) || null;
                input.shadow = mapping.get(input.shadow) || null;
            }
            if (b.comment && comments[b.comment]) {
                const c = comments[b.comment];
                const copy = new Comment(uid(), c.text, c.x, c.y, c.width, c.height, c.minimized);
                copy.blockId = copiedId;
                b.comment = copy.id;
                comments[copy.id] = copy;
            }
            graph.createBlock(b);
            shapes.set(copiedId, templateFor(original));
        }
        return graph.getBlock(mapping.get(source.id));
    };
    const procByName = name => Object.values(graph._blocks).find(b =>
        b.opcode === 'procedures_prototype' && b.mutation && b.mutation.proccode === name);
    const procedure = op => {
        const name = text(op.procedure);
        const params = op.parameters || [];
        check(Array.isArray(params) && params.length <= 16, '自定义积木最多可配置 16 个参数');
        const markers = name.match(/%[bsn]/g) || [];
        check(params.length === markers.length && new Set(params).size === params.length, '参数名必须唯一并与 %s、%n、%b 一一对应');
        params.forEach(p => text(p, 80));
        check(!procByName(name), '已经定义了同名自定义积木');
        const ids = params.map(() => uid());
        const wrapper = xml('block', {type: 'procedures_definition'});
        const input = xml('statement', {name: 'custom_block'});
        const prototype = xml('shadow', {type: 'procedures_prototype'});
        prototype.appendChild(xml('mutation', {proccode: name, argumentids: JSON.stringify(ids),
            argumentnames: JSON.stringify(params), argumentdefaults: JSON.stringify(markers.map(m => m === '%b' ? false : '')),
            warp: String(op.warp === true)}));
        params.forEach((p, i) => {
            const slot = xml('value', {name: ids[i]});
            const arg = xml('shadow', {type: markers[i] === '%b' ? 'argument_reporter_boolean' : 'argument_reporter_string_number'});
            const field = xml('field', {name: 'VALUE'});
            field.textContent = p;
            arg.appendChild(field);
            slot.appendChild(arg);
            prototype.appendChild(slot);
        });
        input.appendChild(prototype);
        wrapper.appendChild(input);
        return insert(wrapper, {shape: 'hat', inputs: {}});
    };
    const create = op => {
        if (op.op === 'define') return procedure(op);
        if (op.op === 'duplicate') return duplicate(op);
        let template = catalog.get(op.opcode);
        if (op.procedure && op.opcode === 'procedures_call') {
            const proto = procByName(op.procedure);
            check(proto, '当前角色没有这个自定义积木');
            template = catalog.get(`procedures_call:${op.procedure}`);
            if (!template) {
                const node = xml('block', {type: 'procedures_call'});
                const {proccode, argumentids, warp} = proto.mutation;
                node.appendChild(xml('mutation', {proccode, argumentids, warp}));
                const inputs = Object.create(null);
                const markers = proccode.match(/%[bsn]/g) || [];
                JSON.parse(argumentids).forEach((id, i) => {
                    inputs[id] = markers[i] === '%b' ? 'Boolean' : 'text';
                    if (markers[i] === '%b') return;
                    const slot = xml('value', {name: id});
                    const shadow = xml('shadow', {type: 'text'});
                    shadow.appendChild(xml('field', {name: 'TEXT'}));
                    slot.appendChild(shadow);
                    node.appendChild(slot);
                });
                return insert(node, {shape: 'stack', inputs});
            }
        }
        if (['argument_reporter_boolean', 'argument_reporter_string_number'].includes(op.opcode)) {
            const proto = procByName(op.procedure);
            const idx = proto && JSON.parse(proto.mutation.argumentnames).indexOf(op.fields && op.fields.VALUE);
            check(proto && idx >= 0 && ((proto.mutation.proccode.match(/%[bsn]/g)[idx] === '%b') ===
                (op.opcode === 'argument_reporter_boolean')), '找不到匹配类型的自定义积木参数');
            const node = xml('block', {type: op.opcode});
            node.appendChild(xml('field', {name: 'VALUE'}));
            return insert(node, {shape: op.opcode === 'argument_reporter_boolean' ? 'Boolean' : 'String|Number', inputs: {}});
        }
        if (!template && shadowTemplates.has(op.opcode)) {
            template = shadowTemplates.get(op.opcode);
            const records = adaptBlock({xml: B.Xml.blockToDom(template, true)});
            check(records.length === 1, '内部默认积木需要通过父输入设置');
            const block = records[0];
            block.topLevel = false;
            block.shadow = true;
            shapes.set(block.id, template);
            pendingShadows.set(block.id, {block, fields: new Map()});
            return block;
        }
        check(template, `当前角色的积木栏没有 ${op.opcode}`);
        return insert(B.Xml.blockToDom(template, true), template);
    };
    const argSlots = (block, op) => {
        if (block.opcode !== 'procedures_call') return op;
        const proto = procByName(block.mutation.proccode);
        if (!proto) return op;
        const ids = JSON.parse(proto.mutation.argumentids);
        const params = JSON.parse(proto.mutation.argumentnames);
        const slot = key => params.includes(key) ? ids[params.indexOf(key)] : key;
        return {...op, slot: slot(op.slot), values: Object.fromEntries(primitives(op.values || {}).map(([k, v]) => [slot(k), v]))};
    };
    const link = (block, op) => connect(block, argSlots(find(op.parent), op));
    for (const [index, op] of args.operations.entries()) {
        try {
            check(op && own(names, op.op), '未知的 VM 编辑操作');
            text(op.id);
            let detail = op.id;
            let action = names[op.op];
            if (op.op === 'declare') {
                const type = {scalar: '', list: 'list', broadcast: 'broadcast_msg'}[op.kind];
                check(['scalar', 'list', 'broadcast'].includes(op.kind) && ['local', 'global'].includes(op.scope), '声明类型或范围无效');
                check(op.scope === 'global' || (!target.isStage && op.kind !== 'broadcast'), '舞台数据和广播使用全局范围');
                const name = text(op.name, 80);
                check(!Array.from(variables.values()).some(v => v.name === name && v.type === type), '同名数据已存在');
                const id = uid();
                bind(op.id, id);
                const variable = {id, name, type, owner: op.scope === 'local' ? target : stage};
                declarations.push(variable);
                variables.set(id, variable);
                detail = name;
            } else if (op.op === 'comment' || op.op === 'uncomment') {
                let id = resolve(op.id);
                const old = comments[id];
                if (op.op === 'uncomment') {
                    check(old, '找不到要删除的注释');
                    if (old.blockId) delete find(old.blockId).comment;
                    delete comments[id];
                    detail = old.text.slice(0, 50);
                } else {
                    if (!old) { id = uid(); bind(op.id, id); }
                    const blockId = op.parent ? find(op.parent).id : old ? old.blockId : null;
                    const block = blockId && find(blockId);
                    check(!block || (!block.shadow && (!block.comment || block.comment === id)), '该积木不能附加另一条注释');
                    if (old && old.blockId && old.blockId !== blockId) delete find(old.blockId).comment;
                    const comment = new Comment(id, op.text === undefined && old ? old.text : text(op.text, 2000),
                        op.x === undefined ? old ? old.x : 60 : coordinate(op.x),
                        op.y === undefined ? old ? old.y : 60 : coordinate(op.y),
                        op.width === undefined ? old ? old.width : 200 : coordinate(op.width),
                        op.height === undefined ? old ? old.height : 110 : coordinate(op.height),
                        op.minimized === undefined ? Boolean(old && old.minimized) : op.minimized === true);
                    comment.blockId = blockId;
                    comments[id] = comment;
                    if (block) block.comment = id;
                    detail = comment.text.slice(0, 50);
                }
            } else {
                const isNew = ['create', 'define', 'duplicate'].includes(op.op);
                const block = isNew ? create(op) : find(op.id);
                check(!pendingShadows.has(block.id) || isNew || ['set', 'connect'].includes(op.op),
                    '内部默认积木需要先连接到对应的父输入');
                if (isNew && pendingShadows.has(block.id)) action = '设置默认输入';
                if (isNew) {
                    bind(op.id, block.id);
                    block.x = coordinate(op.x === undefined ? 40 + 36 * (graph.getScripts().length % 10) : op.x);
                    block.y = coordinate(op.y === undefined ? 40 + 60 * (graph.getScripts().length % 10) : op.y);
                }
                const changes = [...primitives(op.fields || {}), ...primitives(op.values || {})]
                    .map(([key, value]) => `${key}=${String(value).slice(0, 48)}`).join('、');
                detail = [block.opcode, op.id, changes, op.parent && `→ ${op.parent}.${op.slot}`].filter(Boolean).join(' ');
                if (isNew || op.op === 'set') {
                    fill(block, argSlots(block, op));
                    if (isNew && op.parent) link(block, op);
                } else if (op.op === 'connect') link(block, op);
                else if (op.op === 'detach') detach(block);
                else if (op.op === 'move') {
                    check(!block.parent, '只能移动整段脚本，请先拆开');
                    graph.moveBlock({id: block.id, newCoordinate: {x: coordinate(op.x), y: coordinate(op.y)}});
                } else if (op.op === 'delete') {
                    detach(block);
                    if (block.opcode === 'procedures_definition') {
                        procedureCodesRemoved.add(graph.getBlock(block.inputs.custom_block.block).mutation.proccode);
                    }
                    graph.deleteBlock(block.id);
                }
            }
            descriptions.push(`${action} · ${detail}`);
        } catch (error) {
            throw new Error(`第 ${index + 1} 项：${error.message}`);
        }
    }
    check(!pendingShadows.size, '内部默认积木需要连接到对应输入槽，请指定 parent 和 slot 或添加 connect 操作');
    for (const comment of Object.values(comments)) {
        if (comment.blockId && !graph.getBlock(comment.blockId)) delete comments[comment.id];
    }
    for (const block of Object.values(graph._blocks)) {
        if (procedureCodesRemoved.has(block.mutation && block.mutation.proccode) && block.opcode === 'procedures_call') {
            check(procByName(block.mutation.proccode), '删除定义前请先移除所有调用');
        }
        // SB3 only persists a numeric primitive as part of a parent's input.
        if (block.opcode === 'math_number' && !block.parent && !own(target.blocks._blocks, block.id)) {
            throw new Error('数值积木需要连接到输入槽，请指定 parent 和 slot 或添加 connect 操作');
        }
        if (!own(target.blocks._blocks, block.id) && !block.shadow && block.opcode.startsWith('argument_reporter_')) {
            const root = graph.getBlock(graph.getTopLevelScript(block.id));
            const prototype = root.inputs.custom_block && graph.getBlock(root.inputs.custom_block.block);
            check(prototype && prototype.mutation && JSON.parse(prototype.mutation.argumentnames).includes(block.fields.VALUE.value),
                '参数报告积木必须放在匹配的自定义积木定义中');
        }
        if (!own(target.blocks._blocks, block.id)) for (const [key, field] of Object.entries(block.fields)) {
            if (own(fieldTypes, key)) variableField(block, key, field.id || field.value);
        }
    }
    for (const variable of declarations) if (variable.type === 'broadcast_msg') {
        check(Object.values(graph._blocks).some(b => b.fields.BROADCAST_OPTION && b.fields.BROADCAST_OPTION.id === variable.id),
            '新广播需要在本批脚本中使用');
    }
    const deleted = Object.keys(target.blocks._blocks).filter(id => !own(graph._blocks, id)).length;
    const preview = {title: `编辑“${target.getName()}” · ${descriptions.length} 项`,
        description: [deleted ? `将移除 ${deleted} 个积木（含默认输入）` : '', ...descriptions].filter(Boolean).join('；')};
    return {preview, apply: () => {
        check(!workspace.options || !workspace.options.readOnly, '当前项目为只读');
        check(vm.editingTarget === target && args.revision === graphRevision(target), '工作区已变化，请重新规划');
        if (shadowParents.size) {
            const current = blockCatalog(vm);
            check(current && Array.from(shadowParents).every(opcode =>
                Array.from(current.values()).some(template => template.type === opcode)),
            '积木栏已变化，请根据当前启用的积木重新规划');
        }
        // Keep the Blocks object shared by the target and its clones. Invalidate the compiler
        // and retire active threads using an edited stack, including calls into edited procedures.
        const editedProcedure = Array.from(touchedRoots).some(id =>
            target.blocks.getBlock(id) && target.blocks.getBlock(id).opcode === 'procedures_definition');
        for (const thread of vm.runtime.threads.slice()) {
            if (thread.target && thread.target.blocks === target.blocks && (editedProcedure || touchedRoots.has(thread.topBlock))) {
                vm.runtime._stopThread(thread);
            }
        }
        for (const v of declarations) v.owner.createVariable(v.id, v.name, v.type, false);
        target.blocks._blocks = graph._blocks;
        target.blocks._scripts = graph._scripts;
        target.comments = comments;
        target.blocks.resetCache();
        vm.emitWorkspaceUpdate();
        vm.emitTargetsUpdate();
        if (declarations.length || procedureCodesRemoved.size || args.operations.some(op => op.op === 'define')) {
            vm.emit(VM_TOOLBOX_CHANGED);
        }
        return {status: 'SUCCEEDED', targetId: target.id, operationCount: args.operations.length,
            createdTopBlockIds: graph.getScripts().filter(id => Array.from(aliases.values()).includes(id))};
    }};
};
