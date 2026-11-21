import JSZip from '@turbowarp/jszip';
import {loadAssistantArtwork} from './planet-ai-assistant-api';

import {getSpriteLibrary} from './libraries/tw-async-libraries';

import {availableBuiltins, blockCatalog, editorBlockReference, editorWorkspace} from './planet-ai-block-catalog';
import {prepareVmEdit} from './planet-ai-vm-edit';
import {INSPECT, inspectWorkspace} from './planet-ai-vm-inspect';
import {enableExtension} from './planet-extension-management';

import {READ_URL, IMPORT_URL, httpsURL, readURL, importExtensionURL} from './planet-ai-network';

const EDIT_WORKSPACE = 'workspace.edit';
const ENABLE_EXTENSION = 'extensions.enable_builtin';
const CREATE_VARIABLE = 'variables.create';
export const ASSISTANT_VARIABLE_CREATED = 'PLANET_ASSISTANT_VARIABLE_CREATED';
const IMPORT_SPRITE = 'sprites.import_library';
const CREATE_SPRITE = 'sprites.create';
const ADD_COSTUME = 'assets.add_costume';
const ADD_BACKDROP = 'assets.add_backdrop';
const shapeNames = {star: '星星', rocket: '火箭', cloud: '云朵', tree: '树', planet: '行星'};
const TOOL_NAME = 'blocks.create_script';
const MAX_STEPS = 60;
const MAX_DEPTH = 4;
const MAX_CONTEXT_BLOCKS = 480;
const MAX_CONTEXT_BLOCK_BYTES = 60 * 1024;
const MAX_CONTEXT_VARIABLE_BYTES = 12 * 1024;
const MAX_CONTEXT_ASSET_BYTES = 8 * 1024;
const MAX_CONTEXT_TARGETS = 48;
const MAX_CONTEXT_SCRIPTS_PER_TARGET = 40;
const MAX_CONTEXT_VARIABLES_PER_TARGET = 80;
const MAX_CONTEXT_ASSETS_PER_TARGET = 40;
const MOTION_STEPS = new Set([
    'move_steps', 'turn_right', 'turn_left', 'go_to_xy', 'change_x', 'change_y',
    'set_x', 'set_y', 'if_on_edge_bounce'
]);
const SPRITE_ONLY = new Set(['point_direction', 'glide_to_xy', 'next_costume', 'change_size', 'set_size']);
const SUPPORTED_STEPS = new Set([
    ...MOTION_STEPS, ...SPRITE_ONLY, 'say', 'say_for_seconds', 'wait', 'show', 'hide', 'repeat', 'forever',
    'set_variable', 'change_variable', 'if_variable'
]);

const number = (value, fallback = 0) => {
    const result = Number(value);
    if (!Number.isFinite(result) || Math.abs(result) > 1000000) return fallback;
    return result;
};

const xmlEscape = value => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const valueBlock = (name, type, field, value) => (
    `<value name="${name}"><shadow type="${type}"><field name="${field}">` +
    `${xmlEscape(value)}</field></shadow></value>`
);

const numberValue = (name, value) => valueBlock(name, 'math_number', 'NUM', number(value));
const textValue = (name, value) => valueBlock(name, 'text', 'TEXT', String(value || '').slice(0, 200));

const stepBlock = (step, childXml, resolveVariable) => {
    switch (step.type) {
    case 'set_variable':
    case 'change_variable':
    case 'if_variable': {
        const variable = resolveVariable && resolveVariable(step.variable);
        if (!variable || variable.isCloud) throw new Error(`普通变量“${step.variable}”不存在或不可操作`);
        if (!Number.isFinite(step.value) || Math.abs(step.value) > 1000000) throw new Error('变量值超出范围');
        const field = `<field name="VARIABLE" id="${xmlEscape(variable.id)}" variabletype="">${xmlEscape(variable.name)}</field>`;
        if (step.type === 'if_variable') {
            const op = new Map([['eq', 'equals'], ['gt', 'gt'], ['lt', 'lt']]).get(step.operator);
            if (!op) throw new Error('变量比较符无效');
            const reporter = `<block type="data_variable">${field}</block>`;
            return `<block type="control_if"><value name="CONDITION"><block type="operator_${op}">` +
                `<value name="OPERAND1">${reporter}</value>${textValue('OPERAND2', String(step.value))}</block></value>` +
                `<statement name="SUBSTACK">${childXml}</statement></block>`;
        }
        const opcode = step.type === 'set_variable' ? 'data_setvariableto' : 'data_changevariableby';
        return `<block type="${opcode}">${field}${numberValue('VALUE', step.value)}</block>`;
    }
    case 'glide_to_xy':
        return `<block type="motion_glidesecstoxy">${numberValue('SECS', step.seconds)}${numberValue('X', step.x)}${numberValue('Y', step.y)}</block>`;
    case 'point_direction':
        return `<block type="motion_pointindirection">${numberValue('DIRECTION', step.degrees)}</block>`;
    case 'next_costume': return '<block type="looks_nextcostume"></block>';
    case 'set_size': return `<block type="looks_setsizeto">${numberValue('SIZE', step.value)}</block>`;
    case 'change_size': return `<block type="looks_changesizeby">${numberValue('CHANGE', step.value)}</block>`;
    case 'move_steps':
        return `<block type="motion_movesteps">${numberValue('STEPS', step.steps)}</block>`;
    case 'turn_right':
        return `<block type="motion_turnright">${numberValue('DEGREES', step.degrees)}</block>`;
    case 'turn_left':
        return `<block type="motion_turnleft">${numberValue('DEGREES', step.degrees)}</block>`;
    case 'go_to_xy':
        return `<block type="motion_gotoxy">${numberValue('X', step.x)}${numberValue('Y', step.y)}</block>`;
    case 'change_x':
        return `<block type="motion_changexby">${numberValue('DX', step.value)}</block>`;
    case 'change_y':
        return `<block type="motion_changeyby">${numberValue('DY', step.value)}</block>`;
    case 'set_x':
        return `<block type="motion_setx">${numberValue('X', step.value)}</block>`;
    case 'set_y':
        return `<block type="motion_sety">${numberValue('Y', step.value)}</block>`;
    case 'if_on_edge_bounce':
        return '<block type="motion_ifonedgebounce"></block>';
    case 'say':
        return `<block type="looks_say">${textValue('MESSAGE', step.message)}</block>`;
    case 'say_for_seconds':
        return `<block type="looks_sayforsecs">${textValue('MESSAGE', step.message)}` +
            `${numberValue('SECS', step.seconds)}</block>`;
    case 'wait':
        return `<block type="control_wait">${numberValue('DURATION', step.seconds)}</block>`;
    case 'show':
        return '<block type="looks_show"></block>';
    case 'hide':
        return '<block type="looks_hide"></block>';
    case 'repeat':
        return `<block type="control_repeat">${numberValue('TIMES', step.times)}` +
            `<statement name="SUBSTACK">${childXml}</statement></block>`;
    case 'forever':
        return `<block type="control_forever"><statement name="SUBSTACK">${childXml}` +
            '</statement></block>';
    default:
        throw new Error(`暂不支持步骤：${step.type}`);
    }
};

const validateSteps = (steps, depth, counter, isStage) => {
    if (!Array.isArray(steps) || steps.length === 0) throw new Error('脚本步骤不能为空');
    if (depth > MAX_DEPTH) throw new Error(`循环最多嵌套 ${MAX_DEPTH} 层`);
    steps.forEach((step, index) => {
        if (!step || typeof step.type !== 'string') throw new Error('步骤格式不正确');
        if (!SUPPORTED_STEPS.has(step.type)) throw new Error(`暂不支持步骤：${step.type}`);
        if (isStage && (MOTION_STEPS.has(step.type) || SPRITE_ONLY.has(step.type))) throw new Error('舞台不能使用运动积木');
        counter.count++;
        if (counter.count > MAX_STEPS) throw new Error(`一次最多创建 ${MAX_STEPS} 个步骤`);
        if (step.type === 'repeat' || step.type === 'forever' || step.type === 'if_variable') {
            if (step.type === 'forever' && index !== steps.length - 1) {
                throw new Error('无限循环必须是当前脚本的最后一步');
            }
            validateSteps(step.steps, depth + 1, counter, isStage);
        }
    });
};

const chainXml = (steps, resolveVariable) => {
    let xml = '';
    for (let index = steps.length - 1; index >= 0; index--) {
        const step = steps[index];
        const children = Array.isArray(step.steps) && ['repeat', 'forever', 'if_variable'].includes(step.type) ?
            chainXml(step.steps, resolveVariable) : '';
        const current = stepBlock(step, children, resolveVariable);
        if (xml) {
            const closingBlock = current.lastIndexOf('</block>');
            xml = `${current.slice(0, closingBlock)}<next>${xml}</next>${current.slice(closingBlock)}`;
        } else {
            xml = current;
        }
    }
    return xml;
};

const eventXml = (event, isStage) => {
    switch (event.type) {
    case 'green_flag':
        return '<block type="event_whenflagclicked">';
    case 'sprite_clicked':
        return isStage ? '<block type="event_whenstageclicked">' :
            '<block type="event_whenthisspriteclicked">';
    case 'key_pressed':
        return `<block type="event_whenkeypressed"><field name="KEY_OPTION">` +
            `${xmlEscape(event.key || 'space')}</field>`;
    default:
        throw new Error('暂不支持这个事件');
    }
};

export const compileAssistantToolXml = (argumentsValue, isStage = false, resolveVariable) => {
    const script = argumentsValue.script;
    if (!script || !script.event) throw new Error('Tool 参数不完整');
    validateSteps(script.steps, 0, {count: 0}, isStage);
    const x = Math.round(number(argumentsValue.x, 80));
    const y = Math.round(number(argumentsValue.y, 80));
    const event = eventXml(script.event, isStage)
        .replace('<block ', `<block x="${x}" y="${y}" `);
    return `<xml xmlns="http://www.w3.org/1999/xhtml">${event}` +
        `<next>${chainXml(script.steps, resolveVariable)}</next></block></xml>`;
};

const stepLabel = step => {
    switch (step.type) {
    case 'set_variable': return `将“${step.variable}”设为 ${step.value}`;
    case 'change_variable': return `将“${step.variable}”增加 ${step.value}`;
    case 'if_variable': return `如果“${step.variable}”${{eq: '等于', gt: '大于', lt: '小于'}[step.operator]} ${step.value}：${step.steps.map(stepLabel).join(' → ')}`;
    case 'glide_to_xy': return `${number(step.seconds)} 秒滑行到 (${number(step.x)}, ${number(step.y)})`;
    case 'point_direction': return `面向 ${number(step.degrees)} 度`;
    case 'next_costume': return '切换到下一个造型';
    case 'set_size': return `将大小设为 ${number(step.value)}%`;
    case 'change_size': return `大小增加 ${number(step.value)}`;
    case 'move_steps': return `移动 ${number(step.steps)} 步`;
    case 'turn_right': return `右转 ${number(step.degrees)} 度`;
    case 'turn_left': return `左转 ${number(step.degrees)} 度`;
    case 'go_to_xy': return `移到 x:${number(step.x)} y:${number(step.y)}`;
    case 'change_x': return `x 增加 ${number(step.value)}`;
    case 'change_y': return `y 增加 ${number(step.value)}`;
    case 'set_x': return `将 x 设为 ${number(step.value)}`;
    case 'set_y': return `将 y 设为 ${number(step.value)}`;
    case 'if_on_edge_bounce': return '碰到边缘就反弹';
    case 'say': return `说“${String(step.message || '').slice(0, 30)}”`;
    case 'say_for_seconds': return `说“${String(step.message || '').slice(0, 30)}” ${number(step.seconds)} 秒`;
    case 'wait': return `等待 ${number(step.seconds)} 秒`;
    case 'show': return '显示';
    case 'hide': return '隐藏';
    case 'repeat': return `重复 ${number(step.times)} 次（${step.steps.map(stepLabel).join('、')}）`;
    case 'forever': return `重复执行（${step.steps.map(stepLabel).join('、')}）`;
    default: return step.type;
    }
};

const eventLabel = event => {
    if (event.type === 'green_flag') return '当绿旗被点击';
    if (event.type === 'sprite_clicked') return '当角色被点击';
    return `当按下 ${event.key || 'space'} 键`;
};

const compactValue = value => {
    if (Array.isArray(value)) {
        return {
            length: value.length,
            preview: value.slice(0, 12).map(item => String(item).slice(0, 120))
        };
    }
    if (value === null || typeof value === 'undefined') return '';
    return String(value).slice(0, 240);
};

const jsonByteLength = value => {
    const json = JSON.stringify(value);
    if (typeof TextEncoder === 'undefined') return json.length * 3;
    return new TextEncoder().encode(json).length;
};

const collectBlockGraph = (blocks, id, seen, output, budget) => {
    if (!id || seen.has(id) || budget.remaining <= 0 || budget.bytes <= 0) {
        if (id && !seen.has(id)) budget.truncated = true;
        return;
    }
    const block = blocks.getBlock(id);
    if (!block) return;
    const snapshot = {
        id: block.id,
        opcode: block.opcode,
        fields: Object.keys(block.fields || {}).reduce((result, key) => {
            const field = block.fields[key] || {};
            result[key] = {
                value: compactValue(field.value),
                id: field.id || null
            };
            return result;
        }, {}),
        inputs: Object.keys(block.inputs || {}).reduce((result, key) => {
            const input = block.inputs[key] || {};
            result[key] = {
                block: input.block || null,
                shadow: input.shadow || null
            };
            return result;
        }, {}),
        parent: block.parent || null,
        ...(block.shadow ? {shadow: true} : {}),
        ...(block.topLevel ? {x: block.x, y: block.y} : {}),
        ...(block.comment ? {comment: block.comment} : {}),
        ...(block.mutation ? {mutation: block.mutation} : {}),
        next: block.next || null
    };
    const snapshotBytes = jsonByteLength(snapshot);
    if (snapshotBytes > budget.bytes) {
        budget.truncated = true;
        return;
    }
    seen.add(id);
    budget.remaining--;
    budget.bytes -= snapshotBytes;
    output.push(snapshot);
    Object.values(block.inputs || {}).forEach(input => {
        collectBlockGraph(blocks, input.block, seen, output, budget);
        if (input.shadow !== input.block) collectBlockGraph(blocks, input.shadow, seen, output, budget);
    });
    collectBlockGraph(blocks, block.next, seen, output, budget);
};

const targetVariables = (target, budget) => {
    const ids = Object.keys(target.variables || {});
    const output = [];
    ids.slice(0, MAX_CONTEXT_VARIABLES_PER_TARGET).some(id => {
        const variable = target.variables[id];
        const snapshot = {
            id,
            name: variable.name,
            type: variable.type || 'scalar',
            value: compactValue(variable.value),
            isCloud: Boolean(variable.isCloud)
        };
        const snapshotBytes = jsonByteLength(snapshot);
        if (snapshotBytes > budget.bytes) {
            budget.truncated = true;
            return true;
        }
        budget.bytes -= snapshotBytes;
        output.push(snapshot);
        return false;
    });
    if (ids.length > output.length) budget.truncated = true;
    return output;
};

const targetAssets = (target, getter, budget) => {
    if (typeof target[getter] !== 'function') return [];
    const assets = target[getter]();
    const output = [];
    assets.slice(0, MAX_CONTEXT_ASSETS_PER_TARGET).some(asset => {
        const name = String(asset.name || '').slice(0, 120);
        const nameBytes = jsonByteLength(name);
        if (nameBytes > budget.bytes) {
            budget.truncated = true;
            return true;
        }
        budget.bytes -= nameBytes;
        output.push(name);
        return false;
    });
    if (assets.length > output.length) budget.truncated = true;
    return output;
};

const targetState = target => {
    const costumes = typeof target.getCostumes === 'function' ? target.getCostumes() : [];
    const currentCostume = costumes[target.currentCostume] ? costumes[target.currentCostume].name : null;
    if (target.isStage) {
        return {
            currentBackdrop: currentCostume,
            volume: number(target.volume, 100)
        };
    }
    return {
        x: number(target.x),
        y: number(target.y),
        direction: number(target.direction, 90),
        size: number(target.size, 100),
        visible: target.visible !== false,
        draggable: Boolean(target.draggable),
        rotationStyle: target.rotationStyle || 'all around',
        currentCostume,
        volume: number(target.volume, 100)
    };
};

const targetScripts = (target, budget) => {
    const topBlockIds = target.blocks.getScripts();
    const scripts = [];
    topBlockIds.slice(0, MAX_CONTEXT_SCRIPTS_PER_TARGET).forEach(topBlockId => {
        const blocks = [];
        collectBlockGraph(target.blocks, topBlockId, new Set(), blocks, budget);
        if (blocks.length) scripts.push({topBlockId, blocks});
    });
    return {
        scripts,
        scriptCount: topBlockIds.length,
        scriptsTruncated: topBlockIds.length > scripts.length || budget.remaining <= 0
    };
};

export const buildAssistantEditorContext = vm => {
    const originalTargets = vm.runtime.targets.filter(target => target.isOriginal);
    const selected = vm.editingTarget;
    const budget = {
        remaining: MAX_CONTEXT_BLOCKS,
        bytes: MAX_CONTEXT_BLOCK_BYTES,
        truncated: false
    };
    const variableBudget = {bytes: MAX_CONTEXT_VARIABLE_BYTES, truncated: false};
    const assetBudget = {bytes: MAX_CONTEXT_ASSET_BYTES, truncated: false};
    const orderedTargets = selected ? [selected, ...originalTargets.filter(target => target !== selected)] :
        originalTargets;
    const capturedTargets = orderedTargets.slice(0, MAX_CONTEXT_TARGETS);
    const scriptsByTarget = capturedTargets.reduce((result, target) => {
        result[target.id] = targetScripts(target, budget);
        return result;
    }, {});
    const targets = capturedTargets.map(target => ({
        id: target.id,
        name: target.getName(),
        isStage: target.isStage,
        selected: selected === target,
        state: targetState(target),
        variables: targetVariables(target, variableBudget),
        costumes: targetAssets(target, 'getCostumes', assetBudget),
        sounds: targetAssets(target, 'getSounds', assetBudget),
        ...scriptsByTarget[target.id]
    }));
    const catalog = selected && blockCatalog(vm);
    const readOnly = Boolean(editorWorkspace() && editorWorkspace().options && editorWorkspace().options.readOnly);
    const reference = catalog && editorBlockReference(vm, catalog);
    let commentBytes = 12 * 1024;
    for (const snapshot of targets) {
        const target = capturedTargets.find(item => item.id === snapshot.id);
        const comments = Object.values(target.comments || {});
        snapshot.comments = [];
        for (const comment of comments) {
            const row = {id: comment.id, blockId: comment.blockId, text: comment.text.slice(0, 2000),
                x: comment.x, y: comment.y, width: comment.width, height: comment.height, minimized: comment.minimized};
            const bytes = jsonByteLength(row);
            if (bytes > commentBytes) { budget.truncated = true; break; }
            if (row.text !== comment.text) budget.truncated = true;
            commentBytes -= bytes;
            snapshot.comments.push(row);
        }
    }
    const selectedSnapshot = selected ? targets.find(target => target.id === selected.id) : null;
    return {
        version: catalog ? 3 : 2,
        ...(reference ? {vmReference: reference} : {}),
        capturedAt: new Date().toISOString(),
        source: 'scratch-vm-live-on-send',
        locale: document.documentElement.lang || 'zh-cn',
        selectedTarget: selected ? {
            id: selected.id,
            name: selected.getName(),
            isStage: selected.isStage,
            scriptCount: selectedSnapshot ? selectedSnapshot.scriptCount : 0
        } : null,
        stageSize: {
            width: number(vm.runtime.stageWidth, 480),
            height: number(vm.runtime.stageHeight, 360)
        },
        summary: {
            targetCount: originalTargets.length,
            capturedBlockCount: MAX_CONTEXT_BLOCKS - budget.remaining,
            truncated: originalTargets.length > capturedTargets.length || budget.truncated ||
                variableBudget.truncated || assetBudget.truncated ||
                targets.some(target => target.scriptsTruncated)
        },
        targets,
        capabilityBoundary: {
            vectorPaths: !readOnly,
            tools: readOnly ? [INSPECT, READ_URL] : ['assets.generate_image', TOOL_NAME, CREATE_SPRITE, ADD_COSTUME, IMPORT_SPRITE, CREATE_VARIABLE,
                ...(targets.some(item => item.isStage) && vm.runtime.stageWidth <= 4096 && vm.runtime.stageHeight <= 4096 ? [ADD_BACKDROP] : []),
                INSPECT, READ_URL, ...(catalog ? [EDIT_WORKSPACE, ENABLE_EXTENSION, IMPORT_URL] : [])],
            writeScope: readOnly ? 'READ_ONLY' : catalog ? 'EDIT_SELECTED_TARGET_AND_DECLARE_DATA' : 'APPEND_TO_SELECTED_TARGET_OR_ADD_GLOBAL_VARIABLE',
            requiresConfirmation: true
        }
    };
};

const compileForTarget = (args, target, plannedVariable) => compileAssistantToolXml(args, target.isStage,
    name => plannedVariable && plannedVariable.name === name ? plannedVariable : target.lookupVariableByNameAndType(name, ''));

export const previewAssistantTool = (vm, toolCall) => {
    if (!toolCall || ![TOOL_NAME, CREATE_SPRITE, ADD_COSTUME, ADD_BACKDROP, IMPORT_SPRITE, CREATE_VARIABLE, EDIT_WORKSPACE, ENABLE_EXTENSION, IMPORT_URL, READ_URL, INSPECT].includes(toolCall.name)) throw new Error('未开放这个 Tool');
    const args = toolCall.arguments;
    if (!args) throw new Error('Tool 参数不完整');
    const backdrop = toolCall.name === ADD_BACKDROP;
    const target = backdrop ? vm.runtime.getTargetForStage() : vm.editingTarget;
    if (!target || args.targetId !== target.id) {
        throw new Error('目标角色已变化，请让 AI 根据当前角色重新规划');
    }
    if (backdrop && (args.width !== vm.runtime.stageWidth || args.height !== vm.runtime.stageHeight)) throw new Error('舞台尺寸已变化，请重新生成背景');
    if (toolCall.name === INSPECT) return {title: '读取项目详情', description: args.query || args.part};
    if (toolCall.name === READ_URL) return {title: '读取网络资料', description: httpsURL(args.url)};
    if (editorWorkspace() && editorWorkspace().options && editorWorkspace().options.readOnly) throw new Error('当前项目为只读');
    if (toolCall.name === IMPORT_URL) return {title: '引入 URL 扩展', description: httpsURL(args.url)};
    if (toolCall.name === EDIT_WORKSPACE) return prepareVmEdit(vm, args).preview;
    if (toolCall.name === ENABLE_EXTENSION) {
        if (!availableBuiltins(vm).includes(args.name)) throw new Error('此扩展不在当前可启用的内置扩展中');
        return {title: `启用内置扩展 ${args.name}`, description: '启用后，助手可以读取并使用该扩展的积木。'};
    }
    if (toolCall.name === CREATE_VARIABLE) {
        if (typeof args.name !== 'string' || !args.name.trim() || args.name.length > 60 ||
            !['global', 'local'].includes(args.scope) || !Number.isFinite(args.initialValue) ||
            Math.abs(args.initialValue) > 1000000) throw new Error('变量名称、范围或初始值无效');
        const target = vm.editingTarget;
        if (target.isStage && args.scope === 'local') throw new Error('舞台只能创建全局变量');
        if (target.lookupVariableByNameAndType(args.name, '')) throw new Error('同名变量已存在，请引用已有变量');
        const owner = args.scope === 'global' ? '所有角色' : target.getName();
        const details = [`${owner} · 初始值 ${args.initialValue}`];
        if (args.script) {
            compileForTarget(args, target, {id: 'preview', name: args.name});
            details.push(`${eventLabel(args.script.event)}：${args.script.steps.map(stepLabel).join(' → ')}`);
        }
        return {title: `创建变量“${args.name}”`, description: details.join(' · ')};
    }
    if (toolCall.name === IMPORT_SPRITE) {
        if (typeof args.name !== 'string' || !args.name.trim() || args.name.length > 60) throw new Error('角色名称无效');
        return {title: `导入角色“${args.name}”`, description: '从网站角色库加载造型、声音与脚本。'};
    }
    if (toolCall.name !== TOOL_NAME) {
        const custom = Array.isArray(args.paths) && args.paths.length > 0;
        const preset = Object.prototype.hasOwnProperty.call(shapeNames, args.shape) && /^#[0-9a-f]{6}$/i.test(args.color);
        if (typeof args.name !== 'string' || !args.name.trim() || args.name.length > 60 || !(custom || preset)) {
            throw new Error('素材名称、图案或颜色无效');
        }
        const create = toolCall.name === CREATE_SPRITE;
        const kind = create ? '角色' : backdrop || vm.editingTarget.isStage ? '背景' : '造型';
        let description = custom ? `${args.paths.length} 层矢量路径` : `${shapeNames[args.shape]} · ${args.color}`;
        if (create && args.script) {
            compileAssistantToolXml(args);
            description += ` · ${eventLabel(args.script.event)}：${args.script.steps.map(stepLabel).join(' → ')}`;
        }
        return {title: `添加${kind}“${args.name}”`, description};
    }
    compileForTarget(args, vm.editingTarget);
    return {
        title: `给“${vm.editingTarget.getName()}”新增脚本`,
        description: `${eventLabel(args.script.event)}：${args.script.steps.map(stepLabel).join(' → ')}`
    };
};

const addArtwork = async (vm, call, preview, onPhase) => {
    const args = call.arguments;
    const backdrop = call.name === ADD_BACKDROP;
    const original = backdrop ? vm.runtime.getTargetForStage() : vm.editingTarget;
    onPhase('artwork');
    const svg = await loadAssistantArtwork(call);
    const bytes = Uint8Array.from(atob(svg), char => char.charCodeAt(0));
    if ((!backdrop && vm.editingTarget !== original) || !vm.runtime.targets.includes(original)) {
        throw new Error('目标角色已变化，请重新规划');
    }
    if (backdrop && (args.width !== vm.runtime.stageWidth || args.height !== vm.runtime.stageHeight)) throw new Error('舞台尺寸已变化，请重新生成背景');
    const storage = vm.runtime.storage;
    const asset = storage.createAsset(storage.AssetType.ImageVector, storage.DataFormat.SVG, bytes, null, true);
    const md5ext = `${asset.assetId}.svg`;
    const costume = {name: args.name.trim(), assetId: asset.assetId, dataFormat: 'svg', md5ext,
        bitmapResolution: 1, rotationCenterX: (args.width || 96) / 2, rotationCenterY: (args.height || 96) / 2};
    if (call.name === ADD_COSTUME || backdrop) {
        onPhase('apply');
        await vm.addCostume(md5ext, {...costume, asset}, original.id);
        vm.emitTargetsUpdate();
        return {status: 'SUCCEEDED', preview, targetId: original.id, assetId: asset.assetId};
    }
    // Package the script with the sprite so a failed import cannot leave a half-created character.
    let blocks = {};
    if (args.script) {
        onPhase('script');
        const adapter = require('scratch-vm/src/engine/adapter');
        const {serializeBlocks} = require('scratch-vm/src/serialization/sb3');
        const xml = window.ScratchBlocks.Xml.textToDom(compileAssistantToolXml(args)).firstElementChild;
        const parsed = adapter({xml});
        const byId = {};
        for (const block of parsed) byId[block.id] = block;
        [blocks] = serializeBlocks(byId);
    }
    onPhase('apply');
    const sprite = {name: costume.name, isStage: false, variables: {}, lists: {}, broadcasts: {},
        blocks, comments: {}, costumes: [costume], currentCostume: 0, sounds: [], volume: 100,
        layerOrder: vm.runtime.targets.length, visible: true, x: 0, y: 0, size: 100, direction: 90,
        draggable: false, rotationStyle: 'all around'};
    const archive = new JSZip();
    archive.file('sprite.json', JSON.stringify(sprite));
    archive.file(md5ext, bytes);
    const data = await archive.generateAsync({type: 'uint8array'});
    if (vm.editingTarget !== original) throw new Error('目标角色已变化，请重新规划');
    await vm.addSprite(data);
    return {status: 'SUCCEEDED', preview, assetId: asset.assetId, targetId: vm.editingTarget.id};
};

export const executeAssistantTool = (vm, toolCall, onPhase = () => {}, signal) => {
    if (toolCall && toolCall.name === INSPECT) {
        const result = inspectWorkspace(vm, toolCall.arguments, signal);
        const success = data => ({status: 'SUCCEEDED', ...data});
        return result.then ? result.then(success) : success(result);
    }
    if (toolCall && toolCall.name === EDIT_WORKSPACE) {
        onPhase('script');
        const edit = prepareVmEdit(vm, toolCall.arguments);
        onPhase('apply');
        return edit.apply();
    }
    const preview = previewAssistantTool(vm, toolCall);
    if (toolCall.name === READ_URL) {
        return readURL(vm, toolCall.arguments.url, signal).then(data => ({status: 'SUCCEEDED', ...data}));
    }
    if (toolCall.name === IMPORT_URL || toolCall.name === ENABLE_EXTENSION) {
        onPhase('apply');
        const id = toolCall.arguments.name;
        const checkTarget = () => {
            if (signal && signal.aborted) throw new Error('已停止引入扩展');
            previewAssistantTool(vm, toolCall);
        };
        const loaded = toolCall.name === IMPORT_URL ? importExtensionURL(vm, toolCall.arguments.url, checkTarget) :
            enableExtension(vm, id).then(() => [id]);
        return loaded.then(async extensionIds => {
            // The VM registration event precedes React's toolbox refresh. Read the published
            // palette before passing a fresh snapshot back to the planner.
            const started = Date.now();
            while (Date.now() - started < 2000) {
                if (vm.editingTarget.id !== toolCall.arguments.targetId) break;
                const workspace = editorWorkspace();
                const flyout = workspace && workspace.getFlyout();
                if (flyout && flyout.getWorkspace().getTopBlocks(false).some(b => extensionIds.some(extensionId => b.type.startsWith(`${extensionId}_`)))) break;
                await new Promise(done => setTimeout(done, 30));
            }
            return {status: 'SUCCEEDED', preview, extensionIds, targetId: toolCall.arguments.targetId};
        });
    }
    if (toolCall.name === CREATE_VARIABLE) {
        const args = toolCall.arguments;
        const target = vm.editingTarget;
        const owner = args.scope === 'global' ? vm.runtime.getTargetForStage() : target;
        const id = require('scratch-vm/src/util/uid')();
        let blocks = [];
        if (args.script) {
            onPhase('script');
            const xml = window.ScratchBlocks.Xml.textToDom(compileForTarget(args, target, {id, name: args.name}));
            blocks = require('scratch-vm/src/engine/adapter')({xml: xml.firstElementChild});
            if (!blocks.length) throw new Error('脚本未生成');
        }
        onPhase('apply');
        owner.createVariable(id, args.name, '', false);
        try {
            owner.variables[id].value = args.initialValue;
            for (const block of blocks) target.blocks.createBlock(block);
            vm.emitWorkspaceUpdate();
            vm.emitTargetsUpdate();
        } catch (error) {
            for (const block of blocks) target.blocks.deleteBlock(block.id);
            owner.deleteVariable(id);
            vm.emitWorkspaceUpdate();
            throw error;
        }
        vm.emit(ASSISTANT_VARIABLE_CREATED, id);
        return {status: 'SUCCEEDED', preview, variableId: id, targetId: target.id,
            createdTopBlockIds: blocks.filter(block => block.topLevel).map(block => block.id)};
    }
    if (toolCall.name === IMPORT_SPRITE) {
        const target = vm.editingTarget;
        const name = toolCall.arguments.name.trim().toLowerCase();
        onPhase('library');
        return getSpriteLibrary().then(async library => {
            const item = library.find(sprite => String(sprite.name).toLowerCase() === name);
            if (!item) throw new Error(`角色库中没有“${toolCall.arguments.name}”，请核对素材名称`);
            if (vm.editingTarget !== target) throw new Error('目标角色已变化，请重新规划');
            onPhase('apply');
            await vm.addSprite(JSON.stringify(item));
            return {status: 'SUCCEEDED', preview, targetId: vm.editingTarget.id};
        });
    }
    if (toolCall.name !== TOOL_NAME) return addArtwork(vm, toolCall, preview, onPhase);
    onPhase('script');
    const ScratchBlocks = window.ScratchBlocks;
    const workspace = ScratchBlocks && ScratchBlocks.getMainWorkspace();
    if (!ScratchBlocks || !workspace) throw new Error('积木工作区尚未准备好');
    const dom = ScratchBlocks.Xml.textToDom(compileForTarget(toolCall.arguments, vm.editingTarget));
    onPhase('apply');
    const blockIds = ScratchBlocks.Xml.domToWorkspace(dom, workspace);
    if (!blockIds.length) throw new Error('没有创建任何积木');
    workspace.resizeContents();
    return {
        status: 'SUCCEEDED',
        preview,
        createdTopBlockIds: blockIds,
        targetId: vm.editingTarget.id
    };
};

export const installAssistantFloatingInterface = handlers => {
    const api = Object.freeze({
        version: 2,
        readBlockData: handlers.readBlockData,
        open: handlers.open,
        close: handlers.close,
        toggle: handlers.toggle,
        newConversation: handlers.newConversation
    });
    window.PlanetAiAssistant = api;
    window.dispatchEvent(new CustomEvent('planet-ai-assistant-ready', {detail: api}));
    return () => {
        if (window.PlanetAiAssistant === api) delete window.PlanetAiAssistant;
    };
};
