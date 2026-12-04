jest.mock('scratch-render-fonts', () => () => ({}), {virtual: true});
import dispatch from 'scratch-vm/src/dispatch/central-dispatch';
import VM from 'scratch-vm/src/virtual-machine';
import {getRegisteredExtensions} from '../../../src/lib/planet-extension-management';
import {installNativeExtensionTitles} from '../../../src/lib/planet-native-extension-titles';

const id = 'nativeextension';
const defaultName = '传统名称';
const info = {id, name: defaultName, blocks: [{opcode: 'value', blockType: 'reporter', text: '读值'}]};
let vm;
const services = new Set();

beforeEach(() => {
    vm = new VM();
    installNativeExtensionTitles(vm);
});

afterEach(() => {
    for (const service of services) delete dispatch.services[service];
    services.clear();
    vm.quit();
});

const register = (service, source) => {
    services.add(service);
    dispatch.setServiceSync(service, {getInfo: () => source, value: () => 7});
    vm.extensionManager._loadedExtensions.set(id, service);
    vm.extensionManager.registerExtensionServiceSync(service);
    return vm.runtime._blockInfo.find(category => category.id === id);
};

test.each(['extension.2.1', 'unsandboxed.2.nativeextension'])(
    'uses the title for native external service %s and refreshes it using the same validation',
    async service => {
        const source = {...info, title: '  标题 < 10  '};
        const category = register(service, source);
        expect(category.name).toBe('标题 < 10');
        expect(source.name).toBe(defaultName);
        expect(vm.runtime.getOpcodeFunction(`${id}_value`)()).toBe(7);
        expect(getRegisteredExtensions(vm)[0]).toMatchObject({name: '标题 < 10', enabled: true});

        source.title = '更新后的标题';
        await vm.extensionManager.refreshBlocks(id);
        expect(category.name).toBe('更新后的标题');
        expect(getRegisteredExtensions(vm)[0]).toMatchObject({name: '更新后的标题'});

        source.title = '首行\n下一行';
        await vm.extensionManager.refreshBlocks(id);
        expect(category.name).toBe(defaultName);
    }
);

test('keeps native fallback and leaves built-in services unchanged', () => {
    const manager = vm.extensionManager;
    const adapter = manager._prepareExtensionInfo;
    installNativeExtensionTitles(vm);
    expect(manager._prepareExtensionInfo).toBe(adapter);
    expect(adapter('extension.3.1', info).name).toBe(defaultName);
    expect(adapter('extension_3_nativeextension', {...info, title: '不应读取此字段'}).name).toBe(defaultName);
});
