jest.mock('scratch-render-fonts', () => () => ({}), {virtual: true});
import VM from 'scratch-vm/src/virtual-machine';
import MonitorRecord from 'scratch-vm/src/engine/monitor-record';
import upstreamSb3 from 'scratch-vm/src/serialization/sb3';
import planetSb3 from '../../../src/lib/planet-sb3';
import extensionTags from '../../../src/lib/libraries/tw-extension-tags';
import library, {galleryLoading, galleryMore, galleryError} from '../../../src/lib/libraries/extensions/index.jsx';

const source = {name: '编程宇宙', url: 'https://www.letcu.com'};

test('keeps the site extensions and the TurboWarp gallery in their own categories', () => {
    expect(extensionTags).toContainEqual({tag: 'tw', intlLabel: 'TurboWarp'});
    expect(extensionTags).toContainEqual({tag: 'planet', intlLabel: '编程宇宙官方'});
    const official = library.filter(item => item.tags.includes('planet'));
    expect(official.map(item => item.extensionId).sort()).toEqual(['planet3d', 'planetachievement', 'planetrooms']);
    for (const item of official) {
        expect(item.tags).toEqual(['planet']);
        expect(item.incompatibleWithScratch).toBe(true);
        expect(item.compatibilityNotice).toBeTruthy();
    }
    expect(library.find(item => item.extensionId === 'pen').tags).toEqual(['scratch']);
    for (const item of [library.find(entry => entry.extensionId === 'tw'), galleryLoading, galleryMore, galleryError]) {
        expect(item.tags).toEqual(['tw']);
        expect(item.name.props.values.APP_NAME).toBe('TurboWarp');
    }
});

describe('SB3 project source', () => {
    let vm;
    let stage;
    beforeEach(async () => {
        vm = new VM();
        await vm.loadProject({
            targets: [{isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, blocks: {},
                comments: {}, currentCostume: 0, costumes: [], sounds: [], volume: 100}],
            monitors: [], extensions: [], meta: {semver: '3.0.0'}
        });
        stage = vm.runtime.getTargetForStage();
    });
    afterEach(() => vm.quit());

    test.each(['planetrooms_status', 'planetachievement_has', 'planet3d_createObject'])(
        '%s identifies its source to upstream only',
        async opcode => {
            stage.blocks.createBlock({id: 'block', opcode, topLevel: true, parent: null, next: null,
                inputs: {}, fields: {}, x: 0, y: 0});
            const project = planetSb3.serialize(vm.runtime);
            expect(project.meta).toMatchObject({platform: source, origin: source.url});
            const mismatch = jest.fn((platform, proceed) => proceed());
            vm.runtime.on('PLATFORM_MISMATCH', mismatch);
            await planetSb3.deserialize(project, vm.runtime);
            expect(mismatch).not.toHaveBeenCalled();
            await upstreamSb3.deserialize(project, vm.runtime);
            expect(mismatch).toHaveBeenCalledWith(source, expect.any(Function));
        });

    test('only visible site monitors require the platform and existing project origins are preserved', () => {
        const monitor = new MonitorRecord({id: 'status', opcode: 'planetrooms_status', visible: false});
        vm.runtime.origin = 'https://example.org';
        vm.runtime.requestAddMonitor(monitor);
        expect(planetSb3.serialize(vm.runtime).meta.platform).toEqual(vm.runtime.platform);
        vm.runtime.requestShowMonitor(monitor.id);
        expect(planetSb3.serialize(vm.runtime).meta).toMatchObject({
            platform: source, origin: 'https://example.org'
        });
    });

    test.each(['event_whenflagclicked', 'pen_clear', 'tw_getLastKeyPressed'])('%s keeps upstream metadata', opcode => {
        stage.blocks.createBlock({id: 'block', opcode, topLevel: true, parent: null, next: null,
            inputs: {}, fields: {}, x: 0, y: 0});
        expect(planetSb3.serialize(vm.runtime).meta).toEqual(upstreamSb3.serialize(vm.runtime).meta);
    });
});
