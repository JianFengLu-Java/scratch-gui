jest.mock('scratch-render-fonts', () => () => ({}), {virtual: true});
import VM from 'scratch-vm/src/virtual-machine';
import JSZip from '@turbowarp/jszip';
import upstreamSb3 from 'scratch-vm/src/serialization/sb3';
import planetSb3 from '../../../src/lib/planet-sb3';
import {
    Planet3DModelAssets, MAX_MODEL_LIBRARY_BYTES, hasStoredModels
} from '../../../src/lib/planet-3d-model-assets';
import {Planet3DTextureAssets, hasStoredTextures} from '../../../src/lib/planet-3d-texture-assets';
import {
    Planet3DEnvironmentAssets, MAX_ENVIRONMENT_ASSETS, hasStoredEnvironments, readHDRFile, pickHDRFile
} from '../../../src/lib/planet-3d-environment-assets';
import {hdrImageInfo} from '../../../src/lib/planet-3d-hdr-info';

const hdr = ({width = 2, height = 1, magic = 'RADIANCE', format = '32-bit_rle_rgbe',
    orientation, crlf = false, extra = ''} = {}) => {
    const header = `#?${magic}\n# generated fixture\nFORMAT=${format}\n${extra}\n` +
        `${orientation || `-Y ${height} +X ${width}`}\n`;
    const encoded = new TextEncoder().encode(crlf ? header.replace(/\n/g, '\r\n') : header);
    const data = new Uint8Array(encoded.length + 8);
    data.set(encoded);
    data.set([128, 64, 32, 129, 32, 64, 128, 130], encoded.length);
    return data;
};
const png = () => {
    const data = new Uint8Array(24);
    data.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
    new DataView(data.buffer).setUint32(16, 1);
    new DataView(data.buffer).setUint32(20, 1);
    return data;
};
const runtimeFor = () => ({extensionStorage: {planet3d: {materialOverrides: {}}}, emitProjectChanged: jest.fn()});
const zeroData = bytes => ({bytes,
    base64: 'AAAA'.repeat(Math.floor(bytes / 3)) + (bytes % 3 === 1 ? 'AA==' : bytes % 3 === 2 ? 'AAA=' : '')});

test('RGBE headers report exact offsets and bounded dimensions without Three decoding', () => {
    const data = hdr();
    const info = hdrImageInfo(data);
    expect(info).toMatchObject({width: 2, height: 1, format: '32-bit_rle_rgbe'});
    expect(info.dataOffset).toBe(data.length - 8);
    expect(data[info.dataOffset]).toBe(128);
    expect(new TextEncoder().encode(info.header)).toHaveLength(info.dataOffset);
    const crlf = hdrImageInfo(hdr({magic: 'RGBE', crlf: true}));
    expect(crlf).toMatchObject({width: 2, height: 1});
    expect(crlf.header).toContain('\r\n');
    expect(() => hdrImageInfo(hdr({format: '32-bit_rle_xyze'}))).toThrow('32-bit_rle_rgbe');
    expect(() => hdrImageInfo(hdr({magic: 'EXR'}))).toThrow('RGBE');
    expect(() => hdrImageInfo(hdr({orientation: '+Y 1 +X 2'}))).toThrow('排列');
    expect(() => hdrImageInfo(hdr({width: 4097}))).toThrow('4096');
    expect(() => hdrImageInfo(hdr({height: 0}))).toThrow('无效');
    expect(() => hdrImageInfo(data.subarray(0, info.dataOffset))).toThrow('无效');
    expect(() => hdrImageInfo(hdr({extra: `#${'a'.repeat(17000)}`}))).toThrow('文件头');
});

test('environment assets retain independent JSON bytes, current project identity and dirty notifications', () => {
    const runtime = runtimeFor();
    const assets = new Planet3DEnvironmentAssets(runtime);
    assets.register(' 日光 ', {filename: 'sun.HDR', data: hdr()});
    expect(assets.list()).toEqual(['日光']);
    expect(assets.has('日光')).toBe(true);
    expect(hasStoredEnvironments(runtime)).toBe(true);
    expect(runtime.extensionStorage.planet3d.materialOverrides).toEqual({});
    const persisted = JSON.parse(JSON.stringify(runtime.extensionStorage));
    expect(persisted.planet3d.environmentLibrary).toMatchObject({version: 1,
        environments: {日光: {filename: 'sun.HDR', width: 2, height: 1}}});
    const loaded = assets.get('日光');
    loaded.data.fill(0);
    expect(assets.get('日光').data[0]).toBe('#'.charCodeAt(0));
    runtime.extensionStorage = {};
    expect(assets.list()).toEqual([]);
    runtime.extensionStorage = persisted;
    expect([...assets.get('日光').data]).toEqual([...hdr()]);
    expect(assets.remove('日光')).toBe(true);
    expect(assets.remove('日光')).toBe(false);
    expect(runtime.emitProjectChanged).toHaveBeenCalledTimes(2);
    expect(hasStoredEnvironments(runtime)).toBe(false);
});

test('HDR imports atomically reject bad filenames/data and a seventeenth asset', () => {
    const runtime = runtimeFor();
    const assets = new Planet3DEnvironmentAssets(runtime);
    assets.register('first', {data: hdr()});
    const previous = runtime.extensionStorage;
    for (const filename of ['../sun.hdr', '/Users/private/sun.hdr', 'https://example.org/sun.hdr', 'sun.exr']) {
        expect(() => assets.register('first', {filename, data: hdr()})).toThrow();
        expect(runtime.extensionStorage).toBe(previous);
    }
    expect(() => assets.register('first', {data: new Uint8Array([1, 2, 3])})).toThrow('HDR');
    expect(runtime.extensionStorage).toBe(previous);
    for (let index = 1; index < MAX_ENVIRONMENT_ASSETS; index++) assets.register(`env${index}`, {data: hdr()});
    expect(() => assets.register('extra', {data: hdr()})).toThrow('16');
    expect(assets.list()).toHaveLength(16);
    assets.register('first', {data: hdr({magic: 'RGBE'})});
    expect(assets.list()).toHaveLength(16);
});

test.each(['models', 'textures'])('HDR shares one atomic 8 MiB budget with existing %s', library => {
    const runtime = runtimeFor();
    const data = hdr();
    const occupied = zeroData(MAX_MODEL_LIBRARY_BYTES - data.length);
    if (library === 'models') {
        runtime.extensionStorage.planet3d.modelLibrary = {version: 1,
            models: {
                occupied: {format: 'obj', filename: 'model.obj', data: occupied, files: {}}
            }};
    } else {
        runtime.extensionStorage.planet3d.textureLibrary = {version: 1,
            textures: {
                occupied: {filename: 'image.png', mime: 'image/png', data: occupied}
            }};
    }
    const assets = new Planet3DEnvironmentAssets(runtime);
    assets.register('fits', {data});
    const previous = runtime.extensionStorage;
    expect(() => assets.register('extra', {data})).toThrow('8 MB');
    expect(() => new Planet3DModelAssets(runtime).register('extra', {format: 'obj', data: 'v'})).toThrow('8 MB');
    expect(() => new Planet3DTextureAssets(runtime).register('extra', {mime: 'image/png', data: png()}))
        .toThrow('8 MB');
    expect(runtime.extensionStorage).toBe(previous);
    expect(hasStoredEnvironments(runtime)).toBe(true);
    if (library === 'models') expect(hasStoredModels(runtime)).toBe(true);
    else expect(hasStoredTextures(runtime)).toBe(true);
});

test('malformed stored byte counts and dimension tampering cannot be loaded as environment data', () => {
    const runtime = runtimeFor();
    const assets = new Planet3DEnvironmentAssets(runtime);
    assets.register('sun', {data: hdr()});
    const entry = runtime.extensionStorage.planet3d.environmentLibrary.environments.sun;
    entry.width = 3;
    expect(() => assets.get('sun')).toThrow('不一致');
    entry.data = {base64: 'AAAA', bytes: 1};
    expect(assets.has('sun')).toBe(false);
    expect(hasStoredEnvironments(runtime)).toBe(false);
    expect(() => assets.get('sun')).toThrow('无效');
});

test('HDR file reads honor abort signals and retain only a relative filename', async () => {
    const data = hdr();
    const file = {name: 'studio.HDR', size: data.length, arrayBuffer: () => Promise.resolve(data.buffer)};
    await expect(readHDRFile([file])).resolves.toMatchObject({name: 'studio', bundle: {filename: 'studio.HDR'}});
    await expect(readHDRFile([file, file])).rejects.toThrow('一次');
    await expect(readHDRFile([{...file, name: 'studio.exr'}])).rejects.toThrow('.hdr');
    const controller = new AbortController();
    let finish;
    const reading = readHDRFile([{...file,
        arrayBuffer: () => new Promise(resolve => {
            finish = resolve;
        })}], {signal: controller.signal});
    controller.abort();
    finish(data.buffer);
    await expect(reading).rejects.toHaveProperty('name', 'AbortError');
});

test('HDR picker opens synchronously in user activation and removes its input after selection', async () => {
    const previousWindow = global.window;
    const previousDocument = global.document;
    const input = Object.assign(new EventTarget(), {
        style: {}, files: [], setAttribute: jest.fn(), click: jest.fn(), remove: jest.fn()
    });
    global.window = new EventTarget();
    global.document = {createElement: () => input, body: {appendChild: jest.fn()}};
    try {
        const selected = pickHDRFile();
        expect(input.click).toHaveBeenCalledTimes(1);
        expect(input.accept).toContain('.hdr');
        expect(input.multiple).toBe(false);
        const data = hdr();
        input.files = [{name: 'sun.hdr', size: data.length, arrayBuffer: () => Promise.resolve(data.buffer)}];
        input.dispatchEvent(new Event('change'));
        await expect(selected).resolves.toMatchObject({name: 'sun', bundle: {filename: 'sun.hdr'}});
        expect(input.remove).toHaveBeenCalledTimes(1);
    } finally {
        if (typeof previousWindow === 'undefined') delete global.window;
        else Reflect.set(global, 'window', previousWindow);
        if (typeof previousDocument === 'undefined') delete global.document;
        else Reflect.set(global, 'document', previousDocument);
    }
});

const blankProject = () => ({targets: [{isStage: true,
    name: 'Stage',
    variables: {},
    lists: {},
    broadcasts: {},
    blocks: {},
    comments: {},
    currentCostume: 0,
    costumes: [],
    sounds: [],
    volume: 100}],
monitors: [],
extensions: [],
meta: {semver: '3.0.0'}});

test('SB3 adapter retains HDR-only libraries without blocks and registers their builtin on deserialize', async () => {
    const vm = new VM();
    try {
        await vm.loadProject(blankProject());
        const assets = new Planet3DEnvironmentAssets(vm.runtime);
        assets.register('studio', {filename: 'studio.hdr', data: hdr()});
        expect(upstreamSb3.serialize(vm.runtime).extensions).not.toContain('planet3d');
        const saved = planetSb3.serialize(vm.runtime);
        expect(saved.extensions).toContain('planet3d');
        expect(saved.meta.platform.url).toBe('https://www.letcu.com');
        expect(saved.extensionStorage.planet3d.environmentLibrary.environments.studio.filename).toBe('studio.hdr');
        const zip = new JSZip();
        zip.file('project.json', JSON.stringify(saved));
        const archive = await zip.generateAsync({type: 'uint8array'});
        const reopened = JSON.parse(await (await JSZip.loadAsync(archive)).file('project.json').async('string'));
        const result = await planetSb3.deserialize({...reopened, extensions: []}, vm.runtime);
        expect(result.extensions.extensionIDs.has('planet3d')).toBe(true);
        expect([...assets.get('studio').data]).toEqual([...hdr()]);
        await vm.loadProject(blankProject());
        expect(assets.list()).toEqual([]);
    } finally {
        vm.quit();
    }
});
