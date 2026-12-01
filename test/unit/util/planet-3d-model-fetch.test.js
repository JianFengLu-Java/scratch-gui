/* eslint-disable no-script-url -- Exercise forbidden model URL schemes. */
import {fetchModelBundle, fetchTextureBundle} from '../../../src/lib/planet-3d-model-fetch';

const root = 'https://models.example/scenes/demo/model.gltf';
const MAX_BYTES = 8 * 1024 * 1024;
const vm = () => ({securityManager: {canFetch: jest.fn(() => Promise.resolve(true))}});
const reply = (data, headers = {}) => new Response(typeof data === 'string' ? data : new Uint8Array(data), {headers});
const streamed = values => {
    const chunks = [...values];
    const reader = {read: jest.fn(() => Promise.resolve(chunks.length ?
        {done: false, value: chunks.shift()} : {done: true})),
    cancel: jest.fn(() => Promise.resolve()),
    releaseLock: jest.fn()};
    return {response: {ok: true, headers: new Headers(), body: {getReader: () => reader}}, reader};
};
const deferred = () => {
    let resolve;
    const promise = new Promise(done => {
        resolve = done;
    });
    return {promise, resolve};
};

test('inline model and texture data follow Scratch.fetch without requesting network permission', async () => {
    const editor = vm();
    editor.securityManager.canFetch.mockResolvedValue(false);
    const model = await fetchModelBundle(editor, 'data:text/plain,v%200%200%200', 'obj', null,
        {fetch: () => Promise.resolve(reply('v 0 0 0'))});
    const texture = await fetchTextureBundle(editor, 'data:image/png;base64,iVBORw==', null,
        {fetch: () => Promise.resolve(reply([137, 80, 78, 71], {'content-type': 'image/png'}))});
    expect(model.bundle.format).toBe('obj');
    expect(texture.bundle.mime).toBe('image/png');
    expect(editor.securityManager.canFetch).not.toHaveBeenCalled();
});

test('denied root and dependency permissions prevent those network requests', async () => {
    const denied = vm(); denied.securityManager.canFetch.mockResolvedValue(false);
    const fetch = jest.fn(() => Promise.resolve(reply('')));
    await expect(fetchModelBundle(denied, 'https://models.example/model.obj', 'obj', null, {fetch}))
        .rejects.toThrow('未允许');
    expect(fetch).not.toHaveBeenCalled();
    const restricted = vm();
    restricted.securityManager.canFetch.mockImplementation(url => Promise.resolve(url === root));
    fetch.mockResolvedValue(reply(JSON.stringify({asset: {version: '2.0'}, buffers: [{uri: 'mesh.bin'}]})));
    await expect(fetchModelBundle(restricted, root, 'gltf', null, {fetch})).rejects.toThrow('未允许');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(restricted.securityManager.canFetch).toHaveBeenLastCalledWith('https://models.example/scenes/demo/mesh.bin');
});

test('glTF dependencies are permission-checked, deduplicated and rewritten into portable paths', async () => {
    const json = {asset: {version: '2.0'},
        buffers: [{uri: './meshes/triangle.bin', byteLength: 3}],
        images: [{uri: '../textures/color.png'}, {uri: '../textures/color.png'}]};
    const responses = new Map([
        [root, JSON.stringify(json)],
        ['https://models.example/scenes/demo/meshes/triangle.bin', [1, 2, 3]],
        ['https://models.example/scenes/textures/color.png', [137, 80, 78, 71]]
    ]);
    const fetch = jest.fn(url => Promise.resolve(reply(responses.get(url))));
    const editor = vm();
    const result = await fetchModelBundle(editor, root, 'auto', null, {fetch});
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(editor.securityManager.canFetch).toHaveBeenCalledTimes(3);
    for (const [, options] of fetch.mock.calls) {
        expect(options).toMatchObject({credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error'});
        expect(options.signal).toBeInstanceOf(AbortSignal);
    }
    const bundled = JSON.parse(new TextDecoder().decode(result.bundle.data));
    expect(result).toMatchObject({name: 'model', bundle: {format: 'gltf', filename: 'model.gltf'}});
    expect(bundled.buffers[0].uri).toBe('resources/file-0.bin');
    expect(bundled.images[0].uri).toBe('resources/file-1.png');
    expect(bundled.images[1].uri).toBe(bundled.images[0].uri);
    expect(Object.keys(result.bundle.files)).toHaveLength(2);
    expect(result.bundle.files['resources/file-0.bin']).toEqual(new Uint8Array([1, 2, 3]));
});

test('unsafe URL schemes and embedded credentials are rejected before fetching', async () => {
    const editor = vm(); const fetch = jest.fn();
    for (const url of ['file:///tmp/model.obj', 'javascript:alert(1)', 'https://user:secret@models.example/model.obj']) {
        await expect(fetchModelBundle(editor, url, 'obj', null, {fetch})).rejects.toThrow('网址');
    }
    expect(fetch).not.toHaveBeenCalled();
    const response = reply(JSON.stringify({asset: {version: '2.0'}, images: [{uri: 'file:///tmp/image.png'}]}));
    fetch.mockResolvedValue(response);
    await expect(fetchModelBundle(editor, root, 'gltf', null, {fetch})).rejects.toThrow('网址');
    expect(fetch).toHaveBeenCalledTimes(1);
});

test('automatic format detection handles GLB magic and glTF content type without file suffixes', async () => {
    const editor = vm();
    const glb = await fetchModelBundle(editor, 'https://models.example/download', 'auto', null,
        {fetch: () => Promise.resolve(reply([0x67, 0x6c, 0x54, 0x46]))});
    expect(glb.bundle.format).toBe('glb');
    const gltf = await fetchModelBundle(editor, 'https://models.example/download', 'auto', null,
        {fetch: () => Promise.resolve(reply('{"asset":{"version":"2.0"}}', {'content-type': 'model/gltf+json'}))});
    expect(gltf.bundle.format).toBe('gltf');
    await expect(fetchModelBundle(editor, 'https://models.example/download', 'auto', null,
        {fetch: () => Promise.resolve(reply('unknown'))})).rejects.toThrow('无法识别');
});

test('content length and streamed size limits stop oversized downloads and release the stream lock', async () => {
    const editor = vm();
    await expect(fetchModelBundle(editor, 'https://models.example/model.obj', 'obj', null,
        {fetch: () => Promise.resolve(reply('', {'content-length': String(MAX_BYTES + 1)}))}))
        .rejects.toThrow('8 MB');
    const {response, reader} = streamed([new Uint8Array(MAX_BYTES), new Uint8Array([1])]);
    await expect(fetchModelBundle(editor, 'https://models.example/model.obj', 'obj', null,
        {fetch: () => Promise.resolve(response)})).rejects.toThrow('8 MB');
    expect(reader.cancel).toHaveBeenCalledTimes(1);
    expect(reader.releaseLock).toHaveBeenCalledTimes(1);
});

test('the combined dependency budget includes the main glTF document', async () => {
    const editor = vm();
    const fetch = jest.fn().mockResolvedValueOnce(reply('{"buffers":[{"uri":"large.bin"}]}'))
        .mockResolvedValueOnce(reply('', {'content-length': String(MAX_BYTES)}));
    await expect(fetchModelBundle(editor, root, 'gltf', null, {fetch})).rejects.toThrow('8 MB');
    expect(fetch).toHaveBeenCalledTimes(2);
});

test('cancelling before a permission decision completes never starts a fetch', async () => {
    const permission = deferred();
    const editor = vm(); editor.securityManager.canFetch.mockReturnValue(permission.promise);
    const controller = new AbortController(); const fetch = jest.fn();
    const downloading = fetchModelBundle(editor, 'https://models.example/model.obj', 'obj', controller.signal, {fetch});
    controller.abort(); permission.resolve(true);
    await expect(downloading).rejects.toThrow('取消');
    expect(fetch).not.toHaveBeenCalled();
});

test('stream cancellation and timeout propagate abort and release active resources', async () => {
    const editor = vm(); const controller = new AbortController();
    const {response, reader} = streamed([]);
    reader.read.mockImplementation(() => {
        controller.abort();
        return Promise.resolve({done: false, value: new Uint8Array([1])});
    });
    await expect(fetchModelBundle(editor, 'https://models.example/model.obj', 'obj', controller.signal,
        {fetch: () => Promise.resolve(response)})).rejects.toThrow('取消');
    expect(reader.cancel).toHaveBeenCalledTimes(1);
    expect(reader.releaseLock).toHaveBeenCalledTimes(1);
    const fetch = jest.fn((url, options) => new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    await expect(fetchModelBundle(editor, 'https://models.example/model.obj', 'obj', null, {fetch, timeout: 1}))
        .rejects.toThrow('超时');
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
});

test('texture URL imports use the same permission and credential-free download boundary', async () => {
    const editor = vm();
    const fetch = jest.fn(() => Promise.resolve(reply([137, 80, 78, 71], {'content-type': 'image/png'})));
    const result = await fetchTextureBundle(editor, 'https://models.example/color.png', null, {fetch});
    expect(result).toMatchObject({name: 'color', bundle: {filename: 'color.png', mime: 'image/png'}});
    expect(fetch.mock.calls[0][1]).toMatchObject({credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer'});
    editor.securityManager.canFetch.mockResolvedValue(false);
    await expect(fetchTextureBundle(editor, 'https://models.example/denied.png', null, {fetch}))
        .rejects.toThrow('未允许');
    expect(fetch).toHaveBeenCalledTimes(1);
});
