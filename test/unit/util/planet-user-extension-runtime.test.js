/** @jest-environment node */
jest.mock('scratch-render-fonts', () => () => ({}), {virtual: true});
import VM from 'scratch-vm/src/virtual-machine';
import {
    getUnavailableUserExtensionIds,
    getUserExtensionNotices,
    installUserExtensionRuntime
} from '../../../src/lib/planet-user-extensions';

const extensionId = 'planetgated';
const metadataUrl = '/backend-api/editor-assets/user-extensions/901';
const jsUrl = `${metadataUrl}/extension.js`;
const originalFetch = global.fetch;
const block = (opcode, x) => ({
    opcode, x, y: 24, next: null, parent: null, inputs: {}, fields: {}, shadow: false, topLevel: true
});
const target = (isStage, name, blocks = {}) => ({
    isStage, name, variables: {}, lists: {}, broadcasts: {}, blocks, comments: {},
    currentCostume: 0, costumes: [], sounds: [], volume: 100, layerOrder: 0
});
const project = () => ({
    targets: [target(true, 'Stage'), target(false, 'Sprite', {
        gated: block(`${extensionId}_do`, 10),
        ordinary: block('motion_movesteps', 125)
    })],
    monitors: [],
    extensions: [extensionId],
    extensionURLs: {[extensionId]: jsUrl},
    meta: {semver: '3.0.0', vm: '0.2.0', agent: 'test'}
});
let vm;

beforeEach(() => {
    vm = new VM();
    global.window = {location: {href: 'https://letcu.com/create/editor.html'}};
    installUserExtensionRuntime(vm);
});

afterEach(() => {
    vm.clear();
    vm.quit();
    global.fetch = originalFetch;
    delete global.window;
});

test.each(['PENDING', 'BLOCKED', 'REVIEW_REQUIRED', 'UNKNOWN', null, undefined])(
    'opens and re-saves a project pinned to security decision %s without fetching code',
    async securityStatus => {
        global.fetch = jest.fn().mockResolvedValue({ok: true, json: () => ({
            code: 'OK',
            data: {
                id: '901', extensionId, name: '安全测试', authorName: '测试作者', publishedAt: '2026-12-04T00:00:00Z',
                version: 1, reviewStatus: 'APPROVED', securityStatus, sizeBytes: 17, sha256: 'a'.repeat(64), jsUrl
            }
        })});
        await vm.loadProject(project());
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(global.fetch).toHaveBeenCalledWith(metadataUrl, expect.objectContaining({cache: 'no-store'}));
        expect(vm.runtime.getOpcodeFunction(`${extensionId}_do`)).toBeUndefined();
        expect(vm.runtime.getOpcodeFunction('motion_movesteps')).toEqual(expect.any(Function));
        expect(getUnavailableUserExtensionIds(vm)).toEqual(new Set([extensionId]));
        expect(getUserExtensionNotices(vm)[0]).toMatchObject({id: '901', phase: 'unavailable'});
        const saved = JSON.parse(vm.toJSON());
        expect(saved.extensionURLs).toEqual({[extensionId]: jsUrl});
        expect(Object.values(saved.targets[1].blocks).map(item => item.opcode)).toEqual([
            `${extensionId}_do`, 'motion_movesteps'
        ]);
        await expect(vm.extensionManager.loadExtensionURL(jsUrl)).rejects.toThrow('扩展');
        expect(new Set(global.fetch.mock.calls.map(([url]) => url))).toEqual(new Set([metadataUrl]));
    }
);
