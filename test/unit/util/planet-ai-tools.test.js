import {
    buildAssistantEditorContext,
    compileAssistantToolXml,
    executeAssistantTool,
    installAssistantFloatingInterface
} from '../../../src/lib/planet-ai-tools';

const toolCall = {
    id: 'tc-1',
    name: 'blocks.create_script',
    arguments: {
        targetId: 'sprite-1',
        x: 120,
        y: 90,
        script: {
            event: {type: 'green_flag'},
            steps: [
                {type: 'move_steps', steps: 10},
                {type: 'say', message: '你好'}
            ]
        }
    }
};

const vm = () => {
    const target = {
        id: 'sprite-1',
        isOriginal: true,
        isStage: false,
        getName: () => '角色1',
        getCostumes: () => [{name: '造型1'}],
        getSounds: () => [{name: '喵'}],
        currentCostume: 0,
        x: 12,
        y: -8,
        direction: 90,
        size: 100,
        visible: true,
        variables: {
            score: {name: '得分', type: '', value: 3, isCloud: false}
        },
        blocks: {
            getScripts: () => [],
            getBlock: jest.fn()
        }
    };
    return {
        editingTarget: target,
        runtime: {targets: [target], stageWidth: 480, stageHeight: 360}
    };
};

describe('planet AI tools', () => {
    beforeEach(() => {
        global.window = {dispatchEvent: jest.fn()};
        global.document = {documentElement: {lang: 'zh-cn'}};
        global.CustomEvent = class CustomEvent {
            constructor (name, options) {
                this.name = name;
                this.detail = options.detail;
            }
        };
    });

    afterEach(() => {
        delete global.window;
        delete global.document;
        delete global.CustomEvent;
    });

    test('compiles next block after the complete shadow value', () => {
        const xml = compileAssistantToolXml(toolCall.arguments);

        expect(xml).toContain('<block x="120" y="90" type="event_whenflagclicked">');
        expect(xml).toContain('</shadow></value><next><block type="looks_say">');
        expect(xml).toContain('<field name="TEXT">你好</field>');
    });

    test.each([
        [{type: 'point_direction', degrees: 90}, 'motion_pointindirection'],
        [{type: 'glide_to_xy', x: 10, y: 20, seconds: 1}, 'motion_glidesecstoxy'],
        [{type: 'next_costume'}, 'looks_nextcostume'],
        [{type: 'set_size', value: 50}, 'looks_setsizeto'],
        [{type: 'change_size', value: -5}, 'looks_changesizeby']
    ])('compiles sprite animation %o and rejects it on stage', (step, opcode) => {
        const args = {...toolCall.arguments, script: {...toolCall.arguments.script, steps: [step]}};
        expect(compileAssistantToolXml(args)).toContain(`type="${opcode}"`);
        expect(() => compileAssistantToolXml(args, true)).toThrow();
    });

    test('rejects motion blocks on the stage', () => {
        expect(() => compileAssistantToolXml(toolCall.arguments, true))
            .toThrow('舞台不能使用运动积木');
    });

    test('creates a global variable on the stage and binds nested operations on the sprite to its ID', () => {
        const editorVm = vm();
        const target = editorVm.editingTarget;
        const stage = {variables: {}, createVariable (id, name) { this.variables[id] = {id, name}; }};
        editorVm.runtime.getTargetForStage = () => stage;
        target.lookupVariableByNameAndType = name => Object.values(stage.variables).find(v => v.name === name);
        const created = [];
        target.blocks.createBlock = block => created.push(block);
        editorVm.emitWorkspaceUpdate = jest.fn();
        editorVm.emitTargetsUpdate = jest.fn();
        editorVm.emit = jest.fn();
        window.ScratchBlocks = {Xml: {textToDom: xml => ({
            firstElementChild: {outerHTML: xml.slice(xml.indexOf('>') + 1, -6)}
        })}};
        const call = {name: 'variables.create', arguments: {targetId: target.id, name: '能量', scope: 'global',
            initialValue: 2, script: {event: {type: 'green_flag'}, steps: [
                {type: 'repeat', times: 3, steps: [{type: 'change_variable', variable: '能量', value: 2}]},
                {type: 'if_variable', variable: '能量', operator: 'gt', value: 7, steps: [{type: 'move_steps', steps: 10}]}
            ]}}};
        const phase = jest.fn();
        const result = executeAssistantTool(editorVm, call, phase);
        expect(stage.variables[result.variableId].value).toBe(2);
        expect(editorVm.emit).toHaveBeenCalledWith('PLANET_ASSISTANT_VARIABLE_CREATED', result.variableId);
        expect(target.variables[result.variableId]).toBeUndefined();
        expect(created.filter(b => b.fields.VARIABLE).map(b => b.fields.VARIABLE.id)).toEqual([
            result.variableId, result.variableId
        ]);
        expect(created.map(b => b.opcode)).toEqual(expect.arrayContaining([
            'event_whenflagclicked', 'control_repeat', 'data_changevariableby', 'control_if',
            'operator_gt', 'data_variable', 'motion_movesteps'
        ]));
        expect(phase.mock.calls).toEqual([['script'], ['apply']]);
        expect(() => executeAssistantTool(editorVm, call)).toThrow('同名变量');
        const count = created.length;
        const invalid = {...call, arguments: {...call.arguments, name: '新变量', script: {
            event: {type: 'green_flag'}, steps: [{type: 'set_variable', variable: '不存在', value: 1}]
        }}};
        expect(() => executeAssistantTool(editorVm, invalid)).toThrow('不存在');
        expect(Object.keys(stage.variables)).toEqual([result.variableId]);
        expect(created).toHaveLength(count);
    });

    test('executes a confirmed script through ScratchBlocks XML', () => {
        const editorVm = vm();
        const workspace = {resizeContents: jest.fn()};
        window.ScratchBlocks = {
            getMainWorkspace: () => workspace,
            Xml: {
                textToDom: jest.fn(text => ({text})),
                domToWorkspace: jest.fn(() => ['created-block'])
            }
        };

        const result = executeAssistantTool(editorVm, toolCall);

        expect(result.status).toBe('SUCCEEDED');
        expect(result.createdTopBlockIds).toEqual(['created-block']);
        expect(window.ScratchBlocks.Xml.domToWorkspace).toHaveBeenCalled();
        expect(workspace.resizeContents).toHaveBeenCalled();
    });

    test('builds scoped context and exposes the global block reader', () => {
        const editorVm = vm();
        expect(buildAssistantEditorContext(editorVm)).toMatchObject({
            version: 2,
            source: 'scratch-vm-live-on-send',
            selectedTarget: {id: 'sprite-1', name: '角色1', isStage: false, scriptCount: 0},
            stageSize: {width: 480, height: 360},
            targets: [{
                id: 'sprite-1',
                state: {x: 12, y: -8, currentCostume: '造型1'},
                variables: [{id: 'score', name: '得分', type: 'scalar', value: '3'}],
                costumes: ['造型1'],
                sounds: ['喵']
            }],
            capabilityBoundary: {
                tools: ['assets.generate_image', 'blocks.create_script', 'sprites.create', 'assets.add_costume',
                    'sprites.import_library', 'variables.create', 'workspace.inspect', 'network.read_url'],
                writeScope: 'APPEND_TO_SELECTED_TARGET_OR_ADD_GLOBAL_VARIABLE',
                requiresConfirmation: true
            }
        });
        const uninstall = installAssistantFloatingInterface({
            open: jest.fn(),
            close: jest.fn(),
            toggle: jest.fn(),
            newConversation: jest.fn()
        });

        expect(Object.keys(window.PlanetAiAssistant).sort()).toEqual([
            'close', 'newConversation', 'open', 'readBlockData', 'toggle', 'version'
        ]);
        expect(Object.isFrozen(window.PlanetAiAssistant)).toBe(true);
        uninstall();
        expect(window.PlanetAiAssistant).toBeUndefined();
    });

    test('reads unreferenced built-in block definitions without a flyout or loading an extension', () => {
        const editorVm = vm();
        const result = executeAssistantTool(editorVm, {name: 'workspace.inspect',
            arguments: {targetId: 'sprite-1', part: 'extensionBlocks', query: 'pen_setPenColorToColor'}});
        expect(result.rows).toEqual([expect.objectContaining({extensionId: 'pen', opcode: 'pen_setPenColorToColor',
            arguments: {COLOR: {type: 'COLOR'}}})]);
    });

    test('captures live block relationships for workspace-aware advice', () => {
        const editorVm = vm();
        const blocks = {
            event: {
                id: 'event',
                opcode: 'event_whenflagclicked',
                fields: {},
                inputs: {},
                next: 'say'
            },
            say: {
                id: 'say',
                opcode: 'looks_say',
                fields: {},
                inputs: {MESSAGE: {block: 'message', shadow: 'default-text'}},
                next: null
            },
            'default-text': {
                id: 'default-text', opcode: 'text', fields: {TEXT: {value: '默认值'}}
            },
            message: {
                id: 'message',
                opcode: 'text',
                fields: {TEXT: {value: '你好', id: null}},
                inputs: {},
                next: null
            }
        };
        editorVm.editingTarget.blocks = {
            getScripts: () => ['event'],
            getBlock: id => blocks[id]
        };

        const context = buildAssistantEditorContext(editorVm);
        const scriptBlocks = context.targets[0].scripts[0].blocks;

        expect(context.selectedTarget.scriptCount).toBe(1);
        expect(scriptBlocks).toEqual(expect.arrayContaining([
            expect.objectContaining({id: 'event', next: 'say'}),
            expect.objectContaining({
                id: 'say',
                inputs: {MESSAGE: {block: 'message', shadow: 'default-text'}}
            }),
            expect.objectContaining({id: 'default-text', fields: {TEXT: {value: '默认值', id: null}}}),
            expect.objectContaining({
                id: 'message',
                fields: {TEXT: {value: '你好', id: null}}
            })
        ]));
    });

    test('bounds a large workspace snapshot to the backend context limit', () => {
        const blocks = {};
        for (let index = 0; index < 300; index++) {
            blocks[`block-${index}`] = {
                id: `block-${index}`,
                opcode: 'looks_say',
                fields: {TEXT: {value: '很长的工作台内容'.repeat(40), id: null}},
                inputs: {},
                next: index < 299 ? `block-${index + 1}` : null
            };
        }
        const targets = Array.from({length: 45}, (_, targetIndex) => ({
            id: `sprite-${targetIndex}`,
            isOriginal: true,
            isStage: false,
            getName: () => `角色${targetIndex}`,
            getCostumes: () => Array.from({length: 50}, (unused, assetIndex) => ({
                name: `造型-${targetIndex}-${assetIndex}-${'长'.repeat(30)}`
            })),
            getSounds: () => [],
            currentCostume: 0,
            variables: Object.fromEntries(Array.from({length: 100}, (unused, variableIndex) => [
                `variable-${targetIndex}-${variableIndex}`,
                {name: `变量${variableIndex}`, type: '', value: '值'.repeat(240), isCloud: false}
            ])),
            blocks: {
                getScripts: () => ['block-0'],
                getBlock: id => blocks[id]
            }
        }));
        const editorVm = {
            editingTarget: targets[0],
            runtime: {targets, stageWidth: 480, stageHeight: 360}
        };

        const context = buildAssistantEditorContext(editorVm);
        const bytes = new TextEncoder().encode(JSON.stringify(context)).length;

        expect(bytes).toBeLessThan(192 * 1024);
        expect(context.targets).toHaveLength(45);
        expect(bytes).toBeGreaterThan(64 * 1024);
        expect(context.summary.truncated).toBe(true);
    });
});
