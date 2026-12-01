import {Box3, BoxGeometry, BufferGeometry, Group, Mesh, MeshStandardMaterial, Texture, Vector3} from 'three';
import {
    parseModel, fitModel, disposeModel, modelMetadata, MAX_MODEL_BYTES
} from '../../../src/lib/planet-3d-model-loader';

const nativeFetch = global.fetch;
const originalSelf = global.self;
const originalProgressEvent = global.ProgressEvent;
const originalBitmap = global.createImageBitmap;
beforeAll(() => {
    global.self = global;
    global.ProgressEvent = class {
        constructor (type, options) { Object.assign(this, {type}, options); }
    };
    global.createImageBitmap = jest.fn(async () => ({width: 2, height: 2, close: jest.fn()}));
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => {
    global.self = originalSelf;
    global.ProgressEvent = originalProgressEvent;
    global.createImageBitmap = originalBitmap;
});

const triangle = () => new Uint8Array(new Float32Array([0, 0, 0, 2, 0, 0, 0, 1, 0]).buffer);
const gltf = (uri = 'triangle.bin') => ({
    asset: {version: '2.0'}, scenes: [{nodes: [0]}], scene: 0, nodes: [{mesh: 0}],
    meshes: [{primitives: [{attributes: {POSITION: 0}}]}],
    buffers: [{uri, byteLength: 36}], bufferViews: [{buffer: 0, byteOffset: 0, byteLength: 36}],
    accessors: [{bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [2, 1, 0]}]
});
const makeGLB = json => {
    const copy = JSON.parse(JSON.stringify(json));
    delete copy.buffers[0].uri;
    let text = JSON.stringify(copy);
    while (text.length % 4) text += ' ';
    const document = new TextEncoder().encode(text);
    const bytes = new Uint8Array(12 + 8 + document.length + 8 + 36);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, bytes.length, true);
    view.setUint32(12, document.length, true); view.setUint32(16, 0x4e4f534a, true);
    bytes.set(document, 20);
    view.setUint32(20 + document.length, 36, true); view.setUint32(24 + document.length, 0x004e4942, true);
    bytes.set(triangle(), 28 + document.length);
    return bytes;
};

test('parses real OBJ groups and normalizes inside an identity transform wrapper', async () => {
    const parsed = await parseModel({format: 'obj', data: 'o Triangle\nv 10 0 0\nv 12 0 0\nv 10 1 0\nf 1 2 3\n'});
    expect(parsed.metadata).toMatchObject({format: 'obj', meshes: 1, vertices: 3, triangles: 1, materials: 1});
    expect(parsed.metadata.bounds.size).toEqual([2, 1, 0]);
    const wrapped = fitModel(parsed.object, 100);
    expect(wrapped.position.toArray()).toEqual([0, 0, 0]);
    expect(wrapped.scale.toArray()).toEqual([1, 1, 1]);
    const box = new Box3().setFromObject(wrapped);
    expect(box.getSize(new Vector3()).toArray()).toEqual([100, 50, 0]);
    expect(box.getCenter(new Vector3()).length()).toBeCloseTo(0);
    wrapped.scale.set(1, 1, 1);
    expect(new Box3().setFromObject(wrapped).getSize(new Vector3()).x).toBe(100);
    disposeModel(wrapped);
});

test('parses both ASCII and binary STL with normals', async () => {
    const ascii = 'solid triangle\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\n' +
        'vertex 0 1 0\nendloop\nendfacet\nendsolid triangle';
    const binary = new Uint8Array(134);
    const view = new DataView(binary.buffer);
    view.setUint32(80, 1, true);
    const values = [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0];
    values.forEach((value, index) => view.setFloat32(84 + index * 4, value, true));
    for (const data of [ascii, binary]) {
        const parsed = await parseModel({format: 'stl', data});
        expect(parsed.metadata).toMatchObject({meshes: 1, vertices: 3, triangles: 1});
        expect(parsed.object.geometry.getAttribute('normal').count).toBe(3);
        disposeModel(parsed.object);
    }
});

test('parses real GLB and glTF sidecars without any remote requests', async () => {
    const fetch = jest.spyOn(global, 'fetch').mockImplementation((...args) => nativeFetch(...args));
    const json = gltf('../buffers/triangle.bin');
    const parsed = await parseModel({format: 'gltf', filename: 'models/triangle.gltf',
        data: JSON.stringify(json), files: {'buffers/triangle.bin': triangle()}});
    expect(parsed.metadata).toMatchObject({format: 'gltf', meshes: 1, vertices: 3, triangles: 1});
    expect(fetch).toHaveBeenCalled();
    expect(fetch.mock.calls.every(([request]) => request.url.startsWith('data:'))).toBe(true);
    const binary = await parseModel({format: 'glb', data: makeGLB(gltf())});
    expect(binary.metadata).toMatchObject({format: 'glb', vertices: 3, triangles: 1});
    disposeModel(parsed.object); disposeModel(binary.object);
});

test('resolves a uniquely selected basename and preserves local glTF material textures', async () => {
    const json = gltf('buffers/triangle.bin');
    json.images = [{uri: 'textures/color.png'}]; json.textures = [{source: 0}];
    json.materials = [{pbrMetallicRoughness: {baseColorTexture: {index: 0}}}];
    json.meshes[0].primitives[0].material = 0;
    const parsed = await parseModel({format: 'gltf', data: JSON.stringify(json),
        files: {'triangle.bin': triangle(), 'color.png': new Uint8Array([137, 80, 78, 71])}});
    expect(parsed.metadata).toMatchObject({textures: 1, materials: 1});
    const mesh = parsed.object.children[0];
    expect(mesh.material.map.isTexture).toBe(true);
    const bitmap = mesh.material.map.source.data;
    disposeModel(parsed.object);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
});

test('rejects missing, ambiguous, remote and escaping dependencies before fetching', async () => {
    const fetch = jest.spyOn(global, 'fetch');
    for (const [uri, files] of [
        ['missing.bin', {}],
        ['folder/triangle.bin', {'a/triangle.bin': triangle(), 'b/triangle.bin': triangle()}],
        ['https://example.com/model.bin', {}],
        ['../../outside.bin', {}],
        ['blob:https://example.com/model', {}]
    ]) {
        await expect(parseModel({format: 'gltf', data: JSON.stringify(gltf(uri)), files})).rejects.toThrow('模型');
    }
    expect(fetch).not.toHaveBeenCalled();
});

test('rejects malformed, oversized, unsupported and empty geometry inputs', async () => {
    await expect(parseModel({format: 'fbx', data: 'x'})).rejects.toThrow('格式');
    await expect(parseModel({format: 'obj', data: new Uint8Array(MAX_MODEL_BYTES + 1)})).rejects.toThrow('16 MB');
    await expect(parseModel({format: 'obj', data: '# no meshes'})).rejects.toThrow('网格或顶点');
    await expect(parseModel({format: 'stl', data: 'truncated data'})).rejects.toThrow('不完整');
    const binary = makeGLB(gltf()); binary[8] = 0;
    await expect(parseModel({format: 'glb', data: binary})).rejects.toThrow('完整');
    const compressed = gltf(); compressed.extensionsRequired = ['KHR_draco_mesh_compression'];
    await expect(parseModel({format: 'gltf', data: JSON.stringify(compressed)})).rejects.toThrow('未压缩');
    const controller = new AbortController(); controller.abort();
    await expect(parseModel({format: 'obj', data: 'x', signal: controller.signal})).rejects.toMatchObject({name: 'AbortError'});
});

test('Group disposal handles shared multi-material geometry, textures and bitmaps exactly once', () => {
    const geometry = new BoxGeometry();
    const bitmap = {width: 1, height: 1, close: jest.fn()};
    const texture = new Texture(bitmap);
    const first = new MeshStandardMaterial({map: texture});
    const second = new MeshStandardMaterial({map: texture});
    const root = new Group(); root.add(new Mesh(geometry, [first, second]), new Mesh(geometry, first));
    const geometryDispose = jest.spyOn(geometry, 'dispose');
    const textureDispose = jest.spyOn(texture, 'dispose');
    const firstDispose = jest.spyOn(first, 'dispose');
    expect(modelMetadata(root, 'obj')).toMatchObject({meshes: 2, triangles: 24, materials: 2, textures: 1});
    disposeModel(root);
    disposeModel(root);
    expect(geometryDispose).toHaveBeenCalledTimes(1);
    expect(textureDispose).toHaveBeenCalledTimes(1);
    expect(firstDispose).toHaveBeenCalledTimes(1);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
});

test('cancellation after asynchronous buffer loading disposes a parsed model', async () => {
    const controller = new AbortController();
    const geometryDispose = jest.spyOn(BufferGeometry.prototype, 'dispose');
    const pending = parseModel({format: 'gltf', data: JSON.stringify(gltf()),
        files: {'triangle.bin': triangle()}, signal: controller.signal});
    controller.abort();
    await expect(pending).rejects.toMatchObject({name: 'AbortError'});
    expect(geometryDispose).toHaveBeenCalledTimes(1);
});

test('non-default glTF scenes remain hidden but their unique resources are released', async () => {
    const json = gltf();
    json.scenes.push({nodes: [1]}); json.nodes.push({mesh: 1});
    json.meshes.push({primitives: [{attributes: {POSITION: 1}}]});
    json.accessors.push({...json.accessors[0]});
    const geometryDispose = jest.spyOn(BufferGeometry.prototype, 'dispose');
    const parsed = await parseModel({format: 'gltf', data: JSON.stringify(json), files: {'triangle.bin': triangle()}});
    expect(parsed.metadata.meshes).toBe(1);
    disposeModel(fitModel(parsed.object));
    expect(geometryDispose).toHaveBeenCalledTimes(2);
});

test('rejects cyclic glTF node graphs before the asynchronous loader can deadlock', async () => {
    const json = gltf(); json.nodes[0].children = [0];
    await expect(parseModel({format: 'gltf', data: JSON.stringify(json),
        files: {'triangle.bin': triangle()}})).rejects.toThrow('循环引用');
});

const objWithMaterial = 'mtllib materials/paint.mtl\no triangle\nv 0 0 0\nv 2 0 0\nv 0 1 0\n' +
    'vt 0 0\nvt 1 0\nvt 0 1\nusemtl Paint\nf 1/1 2/2 3/3\n';
const png = () => Uint8Array.from(atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO3ZVt0AAAAASUVORK5CYII='),
character => character.charCodeAt(0));
const mtl = 'newmtl Paint\nKd 0.8 0.4 0.2\nNs 24\nd 0.7\n' +
    'map_Kd -s 2 3 1 -o 0.25 0.5 0 ../textures/checker.png\nnorm ../textures/checker.png\n';

test('OBJ package MTL materials preserve local textures, UV options and opacity without fetching', async () => {
    const fetch = jest.spyOn(global, 'fetch');
    const bitmapCalls = global.createImageBitmap.mock.calls.length;
    const parsed = await parseModel({format: 'obj', filename: 'model.obj', data: objWithMaterial,
        files: {'materials/paint.mtl': mtl, 'textures/checker.png': png()}});
    expect(parsed.metadata).toMatchObject({format: 'obj', meshes: 1, vertices: 3, triangles: 1,
        materials: 1, textures: 2});
    const material = parsed.object.children[0].material;
    expect(material.isMeshPhongMaterial).toBe(true);
    expect(material.opacity).toBeCloseTo(0.7);
    expect(material.shininess).toBe(24);
    expect(material.map.repeat.toArray()).toEqual([2, 3]);
    expect(material.map.offset.toArray()).toEqual([0.25, 0.5]);
    expect(material.map.colorSpace).toBe('srgb');
    expect(material.normalMap.colorSpace).toBe('');
    expect(material.map.source.data).toBe(material.normalMap.source.data);
    expect(global.createImageBitmap.mock.calls.length - bitmapCalls).toBe(1);
    expect(fetch).not.toHaveBeenCalled();
    const image = material.map.source.data;
    disposeModel(parsed.object);
    expect(image.close).toHaveBeenCalledTimes(1);
});

test('OBJ material parsing waits for associated bitmap decoding before resolving', async () => {
    let finish;
    const bitmap = {width: 1, height: 1, close: jest.fn()};
    global.createImageBitmap.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    let complete = false;
    const loading = parseModel({format: 'obj', data: objWithMaterial,
        files: {'materials/paint.mtl': mtl, 'textures/checker.png': png()}})
        .then(value => { complete = true; return value; });
    await Promise.resolve();
    expect(complete).toBe(false);
    finish(bitmap);
    const parsed = await loading;
    expect(parsed.metadata.textures).toBe(2);
    disposeModel(parsed.object);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
});

test('OBJ missing material or texture files and remote material references fail explicitly', async () => {
    const fetch = jest.spyOn(global, 'fetch');
    await expect(parseModel({format: 'obj', data: objWithMaterial})).rejects.toThrow('材质文件');
    await expect(parseModel({format: 'obj', data: objWithMaterial,
        files: {'materials/paint.mtl': mtl}})).rejects.toThrow('贴图文件');
    await expect(parseModel({format: 'obj', data: objWithMaterial.replace('materials/paint.mtl', 'https://example.com/a.mtl')}))
        .rejects.toThrow('模型包内');
    await expect(parseModel({format: 'obj', data: objWithMaterial,
        files: {'materials/paint.mtl': 'newmtl Paint\nmap_Kd https://example.com/a.png'}})).rejects.toThrow('模型包内');
    await expect(parseModel({format: 'obj', data: objWithMaterial,
        files: {'materials/paint.mtl': mtl, 'textures/checker.png': new Uint8Array([137, 80])}})).rejects.toThrow('无效');
    expect(fetch).not.toHaveBeenCalled();
});

test('OBJ bitmap cancellation closes the late bitmap and releases parsed geometry', async () => {
    let finish;
    const bitmap = {width: 1, height: 1, close: jest.fn()};
    global.createImageBitmap.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const controller = new AbortController();
    const geometryDispose = jest.spyOn(BufferGeometry.prototype, 'dispose');
    const loading = parseModel({format: 'obj', data: objWithMaterial, signal: controller.signal,
        files: {'materials/paint.mtl': mtl, 'textures/checker.png': png()}});
    await Promise.resolve();
    controller.abort(); finish(bitmap);
    await expect(loading).rejects.toMatchObject({name: 'AbortError'});
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    expect(geometryDispose).toHaveBeenCalledTimes(1);
});
