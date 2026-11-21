import {inspectWorkspace} from '../../../src/lib/planet-ai-vm-inspect';
import {importExtensionURL, readURL} from '../../../src/lib/planet-ai-network';

const url = 'https://example.org/sample.js';
const source = `throw Error("inspection must not execute source");
class Sample {getInfo() {return {id: "demo", blocks: [
    {opcode: "hello", blockType: Scratch.BlockType.REPORTER, text: "hello [NAME]",
    arguments: {NAME: {type: Scratch.ArgumentType.STRING, defaultValue: "world"}}}]};}}`;
const target = {id: 'sprite', isOriginal: true};
const setup = () => {
    const urls = {};
    return {
        editingTarget: target, on: jest.fn(), emit: jest.fn(), runtime: {targets: [target], on: jest.fn()},
        securityManager: {canFetch: jest.fn(async () => true), canLoadExtensionFromProject: jest.fn(async () => true)},
        extensionManager: {
            isExtensionLoaded: id => id === 'demo' && Boolean(urls.demo),
            getExtensionURLs: () => urls,
            loadExtensionURL: jest.fn(async value => { urls.demo = value; })
        }
    };
};

afterEach(() => { delete global.fetch; });

test('inspects URL source and pages metadata without registering the extension', async () => {
    const vm = setup();
    const chunks = [new TextEncoder().encode(source)];
    global.fetch = jest.fn(async () => ({ok: true, body: {getReader: () => ({
        read: async () => chunks.length ? {value: chunks.shift()} : {done: true}
    })}}));
    const result = await inspectWorkspace(vm, {targetId: 'sprite', part: 'extensionBlocks', url, query: 'hello'});
    expect(result.rows[0]).toMatchObject({opcode: 'demo_hello', arguments: {NAME: {defaultValue: 'world'}}});
    expect(global.fetch).toHaveBeenCalledWith(url, expect.objectContaining({credentials: 'omit', redirect: 'error'}));
    expect(vm.extensionManager.loadExtensionURL).not.toHaveBeenCalled();
});

test('URL loads use the registered ID, reuse a previous import and honor editor permissions', async () => {
    const vm = setup();
    expect(await importExtensionURL(vm, url, () => {})).toEqual(['demo']);
    expect(await importExtensionURL(vm, url, () => {})).toEqual(['demo']);
    expect(vm.extensionManager.loadExtensionURL).toHaveBeenCalledTimes(1);
    vm.securityManager.canLoadExtensionFromProject.mockResolvedValue(false);
    await expect(importExtensionURL(vm, 'https://example.org/other.js', () => {})).rejects.toThrow('未允许');
    vm.securityManager.canFetch.mockResolvedValue(false);
    await expect(readURL(vm, url)).rejects.toThrow('未允许');
    await expect(readURL(vm, 'data:text/javascript,1')).rejects.toThrow('HTTPS');
});
