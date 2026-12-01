jest.mock('scratch-render-fonts', () => () => ({}), {virtual: true});
import VM from 'scratch-vm/src/virtual-machine';
import {SRGBColorSpace} from 'three';
import {Planet3DModelAssets, MAX_MODEL_LIBRARY_BYTES} from '../../../src/lib/planet-3d-model-assets';
import {Planet3DTextureAssets, hasStoredTextures, readTextureFile, disposeTexture}
    from '../../../src/lib/planet-3d-texture-assets';
import {parseTexture} from '../../../src/lib/planet-3d-texture-loader';
import {textureImageInfo} from '../../../src/lib/planet-3d-image-info';

const png = (width = 2, height = 2, length = 24) => {
    const bytes = new Uint8Array(length);
    bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
    const view = new DataView(bytes.buffer);
    view.setUint32(16, width);
    view.setUint32(20, height);
    return bytes;
};
const jpeg = (width = 5, height = 3) => new Uint8Array([
    255, 216, 255, 224, 0, 4, 0, 0, 255, 192, 0, 8, 8, height >> 8, height & 255,
    width >> 8, width & 255, 1
]);
const webp = (type = 'VP8X', width = 7, height = 4) => {
    const bytes = new Uint8Array(type === 'VP8L' ? 26 : 30);
    bytes.set([...Buffer.from('RIFF')]);
    const view = new DataView(bytes.buffer);
    view.setUint32(4, bytes.length - 8, true);
    bytes.set([...Buffer.from('WEBP')], 8);
    bytes.set([...Buffer.from(type)], 12);
    view.setUint32(16, bytes.length - 20, true);
    if (type === 'VP8X') {
        bytes[24] = width - 1;
        bytes[27] = height - 1;
    } else if (type === 'VP8L') {
        bytes[20] = 47;
        view.setUint32(21, (width - 1) | ((height - 1) << 14), true);
    } else {
        bytes.set([157, 1, 42], 23);
        view.setUint16(26, width, true);
        view.setUint16(28, height, true);
    }
    return bytes;
};
const runtimeFor = () => ({extensionStorage: {planet3d: {cameraPreference: 'orbit'}}, emitProjectChanged: jest.fn()});
const image = (width = 2, height = 2) => ({width, height, close: jest.fn()});
const zeroData = bytes => ({bytes,
    base64: 'AAAA'.repeat(Math.floor(bytes / 3)) + (bytes % 3 === 1 ? 'AA==' : bytes % 3 === 2 ? 'AAA=' : '')});

test('PNG, JPEG and all three WebP headers are bounded before decoding', () => {
    expect(textureImageInfo(png())).toMatchObject({mime: 'image/png', width: 2, height: 2});
    expect(textureImageInfo(jpeg())).toMatchObject({mime: 'image/jpeg', width: 5, height: 3});
    for (const type of ['VP8X', 'VP8L', 'VP8 ']) {
        expect(textureImageInfo(webp(type))).toMatchObject({mime: 'image/webp', width: 7, height: 4});
    }
    expect(() => textureImageInfo(png(4097, 1))).toThrow('4096');
    expect(() => textureImageInfo(png(0, 1))).toThrow('无效');
    expect(() => textureImageInfo(png(), 'image/jpeg')).toThrow('不一致');
    expect(() => textureImageInfo('<svg></svg>', 'image/svg+xml')).toThrow('无效');
    expect(() => textureImageInfo(new Uint8Array([1, 2, 3]))).toThrow('无效');
});

test('texture libraries use detached JSON assets, dirty notifications and the current project storage', () => {
    const runtime = runtimeFor();
    const assets = new Planet3DTextureAssets(runtime);
    assets.register(' 网格 ', {mime: 'image/png', filename: 'grid.png', data: png()});
    expect(assets.list()).toEqual(['网格']);
    expect(assets.has('网格')).toBe(true);
    expect(hasStoredTextures(runtime)).toBe(true);
    expect(runtime.extensionStorage.planet3d.cameraPreference).toBe('orbit');
    const first = assets.get('网格');
    first.data.fill(0);
    expect(assets.get('网格').data[0]).toBe(137);
    expect(JSON.parse(JSON.stringify(runtime.extensionStorage)).planet3d.textureLibrary.textures.网格)
        .toMatchObject({filename: 'grid.png', mime: 'image/png', width: 2, height: 2});
    const previous = runtime.extensionStorage;
    runtime.extensionStorage = {};
    expect(assets.list()).toEqual([]);
    runtime.extensionStorage = previous;
    expect(assets.remove('网格')).toBe(true);
    expect(assets.remove('网格')).toBe(false);
    expect(hasStoredTextures(runtime)).toBe(false);
    expect(runtime.emitProjectChanged).toHaveBeenCalledTimes(2);
});

test('models and textures share one atomic 8 MiB budget in either import order', () => {
    const runtime = runtimeFor();
    runtime.extensionStorage.planet3d.modelLibrary = {version: 1,
        models: {
            full: {format: 'obj', filename: 'model.obj', data: zeroData(MAX_MODEL_LIBRARY_BYTES - 24), files: {}}
        }};
    const textures = new Planet3DTextureAssets(runtime);
    textures.register('fits', {mime: 'image/png', data: png()});
    const previous = runtime.extensionStorage;
    expect(() => textures.register('fits', {mime: 'image/png', data: png(2, 2, 25)})).toThrow('8 MB');
    expect(runtime.extensionStorage).toBe(previous);
    expect(() => new Planet3DModelAssets(runtime).register('extra', {format: 'obj', data: 'v'})).toThrow('8 MB');
    expect(runtime.extensionStorage).toBe(previous);
    expect(hasStoredTextures(runtime)).toBe(true);
});

test('local texture reads infer formats from bytes and reject cancellation or unsupported pictures', async () => {
    const bytes = png();
    const file = {name: 'grid.PNG', size: bytes.length, type: '', arrayBuffer: () => Promise.resolve(bytes.buffer)};
    await expect(readTextureFile([file])).resolves.toMatchObject({name: 'grid',
        bundle: {mime: 'image/png', filename: 'grid.PNG'}});
    await expect(readTextureFile([file, file])).rejects.toThrow('一次');
    const controller = new AbortController();
    controller.abort();
    await expect(readTextureFile([file], {signal: controller.signal})).rejects.toHaveProperty('name', 'AbortError');
    await expect(readTextureFile([{...file, type: 'image/svg+xml'}])).rejects.toThrow('不一致');
});

test('decoding creates an independent color texture and unused owners close their image exactly once', async () => {
    const pixels = image();
    const decodeImage = jest.fn(() => Promise.resolve(pixels));
    const texture = await parseTexture({data: png(), mime: 'image/png'}, {decodeImage});
    expect(texture.source.data).toBe(pixels);
    expect(texture.colorSpace).toBe(SRGBColorSpace);
    expect(texture.flipY).toBe(false);
    expect(decodeImage.mock.calls[0][0]).toBeInstanceOf(Blob);
    const dispose = jest.spyOn(texture, 'dispose');
    disposeTexture(texture);
    disposeTexture(texture);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(pixels.close).toHaveBeenCalledTimes(1);
});

test('image limits are checked before decoding and late cancellation closes the newly decoded bitmap', async () => {
    const decodeImage = jest.fn();
    await expect(parseTexture({data: png(4097, 1)}, {decodeImage})).rejects.toThrow('4096');
    expect(decodeImage).not.toHaveBeenCalled();
    const huge = image(5000, 1);
    await expect(parseTexture({data: png()}, {decodeImage: () => Promise.resolve(huge)})).rejects.toThrow('4096');
    expect(huge.close).toHaveBeenCalledTimes(1);
    let finish;
    const controller = new AbortController();
    const pending = parseTexture({data: png(), signal: controller.signal}, {decodeImage: () => new Promise(resolve => {
        finish = resolve;
    })});
    controller.abort();
    const late = image();
    finish(late);
    await expect(pending).rejects.toHaveProperty('name', 'AbortError');
    expect(late.close).toHaveBeenCalledTimes(1);
});

class TextureExtension {
    getInfo () {
        return {id: 'planet3d', name: '3D', blocks: [{opcode: 'texture', blockType: 'command', text: '应用贴图'}]};
    }
    texture () {}
}

test('actual VM SB3 archives preserve texture bytes and do not carry a library into another project', async () => {
    const project = {targets: [{isStage: true,
        name: 'Stage',
        variables: {},
        lists: {},
        broadcasts: {},
        blocks: {texture: {opcode: 'planet3d_texture',
            next: null,
            parent: null,
            inputs: {},
            fields: {},
            shadow: false,
            topLevel: true,
            x: 0,
            y: 0}},
        comments: {},
        currentCostume: 0,
        costumes: [],
        sounds: [],
        volume: 100}],
    monitors: [],
    extensions: ['planet3d'],
    meta: {semver: '3.0.0'}};
    const vm = new VM();
    try {
        vm.extensionManager.addBuiltinExtension('planet3d', TextureExtension);
        await vm.loadProject(project);
        const textures = new Planet3DTextureAssets(vm.runtime);
        textures.register('grid', {mime: 'image/png', filename: 'grid.png', data: png()});
        const archive = await vm.saveProjectSb3('uint8array');
        await vm.loadProject(archive);
        expect([...textures.get('grid').data]).toEqual([...png()]);
        vm.stopAll();
        expect(textures.has('grid')).toBe(true);
        await vm.loadProject({...project, targets: [{...project.targets[0], blocks: {}}], extensions: []});
        expect(textures.list()).toEqual([]);
    } finally {
        vm.quit();
    }
});
