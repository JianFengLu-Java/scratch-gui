jest.mock('scratch-render-fonts', () => () => ({}), {virtual: true});
import {load} from 'cheerio';
import VM from 'scratch-vm/src/virtual-machine';
import {GameRooms} from '../../../src/lib/planet-game-rooms';

const registeredVM = async () => {
    const vm = new VM();
    vm.extensionManager.addBuiltinExtension('planetrooms', GameRooms);
    await vm.extensionManager.loadExtensionURL('planetrooms');
    return vm;
};

test('native VM menus retain reporter input slots, compatible shadow IDs and valid dropdown defaults', async () => {
    const vm = await registeredVM();
    try {
        const category = vm.runtime._blockInfo.find(item => item.id === 'planetrooms');
        const toolbox = load(vm.runtime.getBlocksXML().find(item => item.id === 'planetrooms').xml, {xml: true});
        const json = vm.runtime.getBlocksJSON().filter(Boolean);
        expect(toolbox('block[type="planetrooms_createServer"]')).toHaveLength(1);
        expect(toolbox('block[type="planetrooms_enterServer"]')).toHaveLength(1);
        expect(toolbox('block[type="planetrooms_openServer"]')).toHaveLength(0);
        expect(json.some(block => block.type === 'planetrooms_openServer')).toBe(true);
        const cases = [
            ['listedServerField', 'FIELD', 'serverFields', '服务器 ID'],
            ['currentServerField', 'FIELD', 'serverFields', '标题'],
            ['setServerField', 'FIELD', 'editableServerFields', '标题'],
            ['roomField', 'FIELD', 'fields', '房间号'],
            ['queriedRoomField', 'FIELD', 'fields', '标题'],
            ['setRoomField', 'FIELD', 'editableRoomFields', '标题'],
            ['playerField', 'FIELD', 'playerFields', '名称'],
            ['eventField', 'FIELD', 'playerFields', '会话 ID'],
            ['setPlayerField', 'FIELD', 'editableFields', '名称'],
            ['setLock', 'ACCESS', 'access', '锁定']
        ];
        for (const [opcode, argument, menu, defaultValue] of cases) {
            const type = `planetrooms_${opcode}`;
            const definition = json.find(block => block.type === type);
            const args = Object.entries(definition).filter(([key]) => /^args\d+$/.test(key))
                .reduce((all, [, row]) => all.concat(row), []);
            expect(args.find(arg => arg.name === argument)).toMatchObject({type: 'input_value'});
            expect(category.menuInfo[menu].acceptReporters).toBe(true);
            const menuType = `planetrooms_menu_${menu}`;
            const menuDefinition = category.menus.find(item => item.json.type === menuType).json;
            const dropdown = menuDefinition.args0.find(arg => arg.type === 'field_dropdown');
            expect(dropdown.name).toBe(menu);
            expect(dropdown.options.map(option => option[1])).toContain(defaultValue);
            const shadow = toolbox(`block[type="${type}"] > value[name="${argument}"] > shadow`);
            expect(shadow.attr('type')).toBe(menuType);
            expect(shadow.children(`field[name="${menu}"]`).text()).toBe(defaultValue);
        }
        // These IDs/values are already present in older saved projects.
        for (const menu of ['playerFields', 'editableFields', 'fields', 'access']) {
            expect(category.menus.some(item => item.json.type === `planetrooms_menu_${menu}`)).toBe(true);
        }
        expect(category.menuInfo.access.items).toEqual(['锁定', '解锁']);
        expect(category.menuInfo.fields.items).toEqual(expect.arrayContaining(['房间号', '人数', '人数上限', '锁定状态']));
        const options = menu => category.menus.find(item => item.json.type === `planetrooms_menu_${menu}`)
            .json.args0.find(arg => arg.type === 'field_dropdown').options;
        expect(options('serverFields')).toEqual(expect.arrayContaining([
            ['房间上限', '游戏室上限'], ['房间数量', '游戏室数量']
        ]));
        expect(options('editableServerFields')).toContainEqual(['房间上限', '游戏室上限']);
        for (const menu of category.menus) {
            for (const [label] of menu.json.args0.find(arg => arg.type === 'field_dropdown').options) {
                expect(label).not.toContain('游戏室');
            }
        }
        for (const block of category.blocks.filter(item => !item.info.hideFromPalette)) {
            expect(String(block.info.text)).not.toContain('游戏室');
        }
    } finally {
        vm.quit();
    }
});

test('an actual SB3 save/load preserves old text, menus, variable links and hidden legacy server blocks', async () => {
    const root = (opcode, inputs, x) => ({opcode, next: null, parent: null, inputs, fields: {},
        shadow: false, topLevel: true, x, y: 40});
    const menu = (opcode, parent, field, value) => ({opcode, next: null, parent, inputs: {},
        fields: {[field]: [value]}, shadow: true, topLevel: false});
    const project = {
        targets: [{isStage: true, name: 'Stage', variables: {'field-choice': ['属性名', '名称']},
            lists: {}, broadcasts: {}, comments: {}, currentCostume: 0, costumes: [], sounds: [], volume: 100,
            blocks: {
                'old-text': root('planetrooms_currentServerField', {FIELD: [1, [10, '说明']]}, 20),
                'old-room': root('planetrooms_roomField', {INDEX: [1, [4, '1']], FIELD: [1, 'old-fields']}, 200),
                'old-fields': menu('planetrooms_menu_fields', 'old-room', 'fields', '人数上限'),
                'old-unlock': root('planetrooms_setLock', {ACCESS: [1, 'old-access']}, 380),
                'old-access': menu('planetrooms_menu_access', 'old-unlock', 'access', '解锁'),
                'old-variable': root('planetrooms_playerField', {SESSION: [1, [10, 'session-id']],
                    FIELD: [3, [12, '属性名', 'field-choice'], [10, '名称']]}, 560),
                'old-open': root('planetrooms_openServer', {NAME: [1, [10, '旧服务器']]}, 740),
                'old-server-limit': root('planetrooms_setServerField', {FIELD: [1, 'old-server-limit-menu'],
                    VALUE: [1, [10, '16']]}, 920),
                'old-server-limit-menu': menu('planetrooms_menu_editableServerFields', 'old-server-limit',
                    'editableServerFields', '游戏室上限'),
                'old-server-count': root('planetrooms_currentServerField', {FIELD: [1, 'old-server-count-menu']}, 1100),
                'old-server-count-menu': menu('planetrooms_menu_serverFields', 'old-server-count',
                    'serverFields', '游戏室数量')
            }}],
        monitors: [], extensions: ['planetrooms'], meta: {semver: '3.0.0'}
    };
    const vm = await registeredVM();
    const assertGraph = () => {
        const blocks = vm.runtime.getTargetForStage().blocks;
        // TurboWarp legitimately compresses block IDs on save; compare the graph
        // and the stable variable ID rather than assuming original block IDs.
        const find = opcode => Object.values(blocks._blocks).find(block => block.opcode === opcode);
        const text = Object.values(blocks._blocks).find(block => block.opcode === 'planetrooms_currentServerField' &&
            blocks.getBlock(block.inputs.FIELD.block).opcode === 'text');
        const room = find('planetrooms_roomField');
        const unlock = find('planetrooms_setLock');
        const variable = find('planetrooms_playerField');
        const open = find('planetrooms_openServer');
        const limit = find('planetrooms_setServerField');
        const countMenu = find('planetrooms_menu_serverFields');
        const count = blocks.getBlock(countMenu.parent);
        const input = (id, name) => blocks.getBlock(id).inputs[name];
        const child = (id, name) => blocks.getBlock(input(id, name).block);
        expect(child(text.id, 'FIELD')).toMatchObject({opcode: 'text', parent: text.id,
            shadow: true, fields: {TEXT: {value: '说明'}}});
        expect(input(text.id, 'FIELD').block).toBe(input(text.id, 'FIELD').shadow);
        expect(child(room.id, 'FIELD')).toMatchObject({opcode: 'planetrooms_menu_fields', parent: room.id,
            shadow: true, fields: {fields: {value: '人数上限'}}});
        expect(child(unlock.id, 'ACCESS')).toMatchObject({opcode: 'planetrooms_menu_access', parent: unlock.id,
            shadow: true, fields: {access: {value: '解锁'}}});
        const variableInput = input(variable.id, 'FIELD');
        expect(variableInput.block).not.toBe(variableInput.shadow);
        expect(child(variable.id, 'FIELD')).toMatchObject({opcode: 'data_variable', parent: variable.id,
            shadow: false, fields: {VARIABLE: {id: 'field-choice', value: '属性名'}}});
        expect(blocks.getBlock(variableInput.shadow)).toMatchObject({opcode: 'text', parent: variable.id,
            shadow: true, fields: {TEXT: {value: '名称'}}});
        expect(vm.runtime.getTargetForStage().variables['field-choice'].value).toBe('名称');
        expect(typeof vm.runtime.getOpcodeFunction('planetrooms_openServer')).toBe('function');
        expect(child(open.id, 'NAME')).toMatchObject({opcode: 'text', parent: open.id,
            shadow: true, fields: {TEXT: {value: '旧服务器'}}});
        expect(child(limit.id, 'FIELD')).toMatchObject({opcode: 'planetrooms_menu_editableServerFields', parent: limit.id,
            shadow: true, fields: {editableServerFields: {value: '游戏室上限'}}});
        expect(count.opcode).toBe('planetrooms_currentServerField');
        expect(child(count.id, 'FIELD')).toMatchObject({opcode: 'planetrooms_menu_serverFields', parent: count.id,
            shadow: true, fields: {serverFields: {value: '游戏室数量'}}});
        const saved = JSON.parse(vm.toJSON(undefined, {allowOptimization: false})).targets[0].blocks;
        expect(saved[text.id].inputs.FIELD).toEqual([1, [10, '说明']]);
        expect(saved[input(room.id, 'FIELD').shadow].fields.fields[0]).toBe('人数上限');
        expect(saved[input(unlock.id, 'ACCESS').shadow].fields.access[0]).toBe('解锁');
        expect(saved[variable.id].inputs.FIELD).toEqual([3, [12, '属性名', 'field-choice'], [10, '名称']]);
        expect(saved[open.id].opcode).toBe('planetrooms_openServer');
        expect(saved[open.id].inputs.NAME).toEqual([1, [10, '旧服务器']]);
        expect(saved[input(limit.id, 'FIELD').shadow].fields.editableServerFields[0]).toBe('游戏室上限');
        expect(saved[input(count.id, 'FIELD').shadow].fields.serverFields[0]).toBe('游戏室数量');
    };
    try {
        await vm.loadProject(project);
        assertGraph();
        const sb3 = await vm.saveProjectSb3('uint8array');
        expect(sb3.byteLength).toBeGreaterThan(0);
        await vm.loadProject(sb3);
        assertGraph();
    } finally {
        vm.quit();
    }
});
