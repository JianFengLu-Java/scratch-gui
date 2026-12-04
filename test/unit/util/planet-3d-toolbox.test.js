jest.mock('scratch-render-fonts', () => () => ({}), {virtual: true});
import {load} from 'cheerio';
import VM from 'scratch-vm/src/virtual-machine';
import {MANAGER_BLOCK_TYPE, Planet3DExtension} from '../../../src/lib/planet-3d-extension';
import splitCategories from '../../../src/lib/planet-3d-toolbox';
import makeToolboxXML from '../../../src/lib/make-toolbox-xml';

test('the native toolbox splits one 3D extension into camera, model and scene categories without duplicate blocks', async () => {
    const vm = new VM();
    vm.extensionManager.addBuiltinExtension('planet3d', Planet3DExtension);
    await vm.extensionManager.loadExtensionURL('planet3d');
    const original = vm.runtime.getBlocksXML().find(category => category.id === 'planet3d');
    const parse = xml => load(xml, {xml: true});
    const categories = splitCategories(original);
    expect(categories.map(category => category.id)).toEqual(['planet3d', 'planet3d_models', 'planet3d_scene']);
    const root = parse(makeToolboxXML(false, false, 'sprite', [original]));
    const names = root('category').slice(-3).map((index, category) => root(category).attr('name')).get();
    expect(names).toEqual(['3D 镜头', '3D 模型', '3D 场景']);
    const topBlocks = xml => {
        const document = parse(`<xml>${xml}</xml>`);
        return document('category > block').map((index, block) => document(block).attr('type')).get().sort();
    };
    expect(topBlocks(categories.map(category => category.xml).join(''))).toEqual(topBlocks(original.xml));
    const camera = parse(categories[0].xml);
    const models = parse(categories[1].xml);
    const scene = parse(categories[2].xml);
    expect(root(`block[type="${MANAGER_BLOCK_TYPE}"]`)).toHaveLength(1);
    expect(models(`category > block[type="${MANAGER_BLOCK_TYPE}"]`)).toHaveLength(1);
    expect(root('button[callbackData="planet3d_openManager"]')).toHaveLength(0);
    expect(camera('block[type="planet3d_setMouseControl"]')).toHaveLength(1);
    expect(models('block[type="planet3d_createObject"]')).toHaveLength(1);
    expect(models('block[type="planet3d_setMaterialNumber"]')).toHaveLength(1);
    expect(models('button[callbackData="planet3d_importLocalModel"]')).toHaveLength(1);
    expect(scene('block[type="planet3d_createScene"]')).toHaveLength(1);
    expect(scene('block[type="planet3d_setSky"]')).toHaveLength(1);
    expect(scene('block[type="planet3d_createLocalLight"]')).toHaveLength(1);
    expect(scene('button[callbackData="planet3d_importEnvironmentButton"]')).toHaveLength(1);
    vm.quit();
});

test('unrelated extensions and incomplete categories pass through unchanged', () => {
    const category = {id: 'planet3d', xml: '<category name="3D" id="planet3d"><block type="old"/></category>'};
    expect(splitCategories(category)).toEqual([category]);
    const other = {...category, id: 'music'};
    expect(splitCategories(other)).toEqual([other]);
});
