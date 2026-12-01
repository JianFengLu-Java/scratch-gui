jest.mock('scratch-render-fonts', () => () => ({}), {virtual: true});
import fs from 'fs';
import path from 'path';
import EventEmitter from 'events';
import JSZip from '@turbowarp/jszip';
import ScratchStorage from '@turbowarp/scratch-storage';
import VM from 'scratch-vm/src/virtual-machine';
import {DataUtils, HalfFloatType} from 'three';
import {Planet3DExtension, installPlanet3D} from '../../../src/lib/planet-3d-extension';
import {Planet3DEnvironmentAssets} from '../../../src/lib/planet-3d-environment-assets';
import {parseHDR} from '../../../src/lib/planet-3d-hdr-loader';

const sampleFile = path.resolve(__dirname, '../../../src/examples/extensions/planet3d-environment.sb3');
const sampleBytes = fs.readFileSync(sampleFile);
const readSample = async () => {
    const zip = await JSZip.loadAsync(sampleBytes);
    return JSON.parse(await zip.file('project.json').async('string'));
};

test('the environment sample uses available native block/menu APIs and embeds its offline HDR', async () => {
    const project = await readSample();
    const extension = new Planet3DExtension(new EventEmitter());
    const info = extension.getInfo();
    const commands = new Set(info.blocks.filter(block => block && block.opcode)
        .map(block => `planet3d_${block.opcode}`));
    const blocks = Object.values(project.targets[0].blocks);
    for (const block of blocks) {
        if (!block.opcode.startsWith('planet3d_')) continue;
        if (block.opcode.startsWith('planet3d_menu_')) {
            const menu = block.opcode.slice('planet3d_menu_'.length);
            expect(info.menus).toHaveProperty(menu);
            expect(block.fields).toHaveProperty(menu);
        } else expect(commands.has(block.opcode)).toBe(true);
    }
    expect(blocks.some(block => block.opcode === 'planet3d_importEnvironmentURL')).toBe(false);
    expect(blocks.filter(block => block.opcode === 'event_whenkeypressed').map(block => block.fields.KEY_OPTION[0]))
        .toEqual(['space', 's']);
    expect(blocks.some(block => block.opcode === 'planet3d_createLight')).toBe(true);
    expect(blocks.some(block => block.opcode === 'planet3d_createLocalLight')).toBe(true);
    const assets = new Planet3DEnvironmentAssets({extensionStorage: project.extensionStorage});
    const texture = await parseHDR(assets.get('渐变摄影棚'));
    try {
        expect(texture.type).toBe(HalfFloatType);
        expect(texture.image).toMatchObject({width: 128, height: 64});
        const hasHDR = texture.image.data.some((value, index) => index % 4 !== 3 && DataUtils.fromHalfFloat(value) > 1);
        expect(hasHDR).toBe(true);
    } finally {
        texture.dispose();
    }
});

test('actual VM save/reopen keeps the complete sample and its embedded HDR library', async () => {
    const vm = new VM();
    let drawable = 0;
    let skin = 0;
    vm.attachRenderer({
        setLayerGroupOrdering: jest.fn(),
        setStageSize: jest.fn(),
        setCustomFonts: jest.fn(),
        createSVGSkin: jest.fn(() => ++skin),
        getSkinSize: () => [80, 80],
        getSkinRotationCenter: () => [40, 40],
        createDrawable: jest.fn(() => ++drawable),
        destroyDrawable: jest.fn(),
        getDrawableOrder: () => 1,
        updateDrawablePosition: jest.fn(),
        updateDrawableDirectionScale: jest.fn(),
        updateDrawableVisible: jest.fn(),
        updateDrawableSkinId: jest.fn(),
        updateDrawableEffect: jest.fn()
    });
    vm.attachStorage(new ScratchStorage());
    installPlanet3D(vm);
    try {
        await vm.loadProject(new Uint8Array(sampleBytes));
        const assets = new Planet3DEnvironmentAssets(vm.runtime);
        const original = assets.get('渐变摄影棚');
        expect(original.filename).toBe('studio-gradient.hdr');
        const saved = await vm.saveProjectSb3('uint8array');
        await vm.loadProject(saved);
        expect([...assets.get('渐变摄影棚').data]).toEqual([...original.data]);
        const json = JSON.parse(vm.toJSON());
        expect(json.extensions).toContain('planet3d');
        expect(json.extensionStorage.planet3d.environmentLibrary.environments.渐变摄影棚.width).toBe(128);
        const blocks = Object.values(json.targets[0].blocks);
        expect(blocks.some(block => block.opcode === 'planet3d_setEnvironment')).toBe(true);
        expect(blocks.some(block => block.opcode === 'planet3d_setSky')).toBe(true);
        expect(json.targets[0].variables['environment-hint'][1]).toContain('空格 HDR');
    } finally {
        vm.quit();
    }
});
