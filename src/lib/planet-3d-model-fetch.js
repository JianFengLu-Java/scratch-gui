const MAX_BYTES = 8 * 1024 * 1024;
const MAX_RESOURCES = 128;
const FORMATS = ['glb', 'gltf', 'obj', 'stl'];
const encoder = () => new TextEncoder();

const modelURL = (value, base) => {
    let url;
    try {
        url = base ? new URL(String(value), base) : new URL(String(value));
    } catch (error) {
        throw new Error('请输入完整的模型网址，或使用本地模型导入');
    }
    if (!['https:', 'http:', 'data:'].includes(url.protocol) || url.username || url.password) {
        throw new Error('模型网址仅支持 HTTP、HTTPS 或 data，不可包含登录信息');
    }
    return url;
};

const readBytes = async (response, remaining, signal) => {
    if (!response.ok) throw new Error(`模型下载失败（HTTP ${response.status}）`);
    if (Number(response.headers.get('content-length')) > remaining) throw new Error('模型及依赖总大小不能超过 8 MB');
    if (!response.body) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.byteLength > remaining) throw new Error('模型及依赖总大小不能超过 8 MB');
        return bytes;
    }
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
        for (;;) {
            if (signal.aborted) throw new Error('模型导入已取消');
            const {done, value} = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > remaining) throw new Error('模型及依赖总大小不能超过 8 MB');
            chunks.push(value);
        }
    } catch (error) {
        await reader.cancel().catch(() => {});
        throw error;
    } finally {
        reader.releaseLock();
    }
    const result = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return result;
};

// Every remote dependency goes through the editor's existing fetch permission.
// The parser receives only bundled bytes, never an implicit network base URL.
export const fetchModelBundle = async (vm, value, requestedFormat = 'auto', signal, options = {}) => {
    const root = modelURL(value);
    if (!vm || !vm.securityManager || typeof vm.securityManager.canFetch !== 'function') {
        throw new Error('当前环境无法请求模型网址，请使用本地导入');
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal && signal.aborted) abort();
    if (signal) signal.addEventListener('abort', abort);
    const timeout = setTimeout(abort, options.timeout || 30000);
    const fetchResource = options.fetch || fetch;
    let remaining = MAX_BYTES;
    const download = async url => {
        if (controller.signal.aborted) throw new Error('模型导入已取消或下载超时');
        // Match Scratch.fetch: inline data never makes a remote request.
        if (url.protocol !== 'data:' && !await vm.securityManager.canFetch(url.href)) {
            throw new Error('编辑器未允许访问该模型或依赖地址');
        }
        if (controller.signal.aborted) throw new Error('模型导入已取消或下载超时');
        const response = await fetchResource(url.href, {
            credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: controller.signal
        });
        const bytes = await readBytes(response, remaining, controller.signal);
        remaining -= bytes.byteLength;
        return {bytes, contentType: response.headers.get('content-type') || ''};
    };
    try {
        const {bytes, contentType} = await download(root);
        const filename = root.protocol === 'data:' ? 'model' :
            decodeURIComponent(root.pathname.split('/').pop() || '模型');
        const suffix = filename.split('.').pop()
            .toLowerCase();
        let format = String(requestedFormat).toLowerCase();
        if (format === 'auto') {
            if (FORMATS.includes(suffix)) format = suffix;
            else if (bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46) format = 'glb';
            else if (/gltf\+json/i.test(contentType)) format = 'gltf';
            else throw new Error('无法识别模型格式，请选择 GLB、glTF、OBJ 或 STL');
        }
        if (!FORMATS.includes(format)) throw new Error('请选择 GLB、glTF、OBJ 或 STL 模型');
        const files = Object.create(null);
        let data = bytes;
        if (format === 'gltf') {
            let json;
            try {
                json = JSON.parse(new TextDecoder().decode(bytes));
            } catch (error) {
                throw new Error('glTF 文件不是有效的 JSON');
            }
            if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('glTF 文件结构无效');
            const dependencies = [...(json.buffers || []), ...(json.images || [])]
                .filter(item => item && typeof item.uri === 'string' && !item.uri.startsWith('data:'));
            if (dependencies.length > MAX_RESOURCES) throw new Error('模型依赖文件过多');
            const downloads = new Map();
            for (const item of dependencies) {
                const url = modelURL(item.uri, root.href);
                let path = downloads.get(url.href);
                if (!path) {
                    const extension = /\.([a-z0-9]{1,8})$/i.exec(url.pathname);
                    path = `resources/file-${downloads.size}.${extension ? extension[1] : 'bin'}`;
                    const dependency = await download(url);
                    files[path] = dependency.bytes;
                    downloads.set(url.href, path);
                }
                item.uri = path;
            }
            data = encoder().encode(JSON.stringify(json));
            // Rewriting embedded URI references must not expand a bundle past the limit.
            if (data.byteLength - bytes.byteLength > remaining) throw new Error('模型及依赖总大小不能超过 8 MB');
        }
        return {name: root.protocol === 'data:' ? '网络模型' : filename.replace(/\.[^.]+$/, '') || '网络模型',
            bundle: {format, filename: root.protocol === 'data:' ? `model.${format}` : filename, data, files}};
    } catch (error) {
        if (controller.signal.aborted) throw new Error('模型导入已取消或下载超时');
        if (error instanceof TypeError) throw new Error('模型下载失败，请检查网址、跨域设置或使用本地导入');
        throw error;
    } finally {
        clearTimeout(timeout);
        if (signal) signal.removeEventListener('abort', abort);
        controller.abort();
    }
};

export const fetchTextureBundle = async (vm, value, signal, options = {}) => {
    const url = modelURL(value);
    if (!vm || !vm.securityManager || typeof vm.securityManager.canFetch !== 'function') {
        throw new Error('当前环境无法请求贴图网址，请使用本地导入');
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal && signal.aborted) abort();
    if (signal) signal.addEventListener('abort', abort);
    const timeout = setTimeout(abort, options.timeout || 30000);
    try {
        if (url.protocol !== 'data:' && !await vm.securityManager.canFetch(url.href)) {
            throw new Error('编辑器未允许访问该贴图地址');
        }
        if (controller.signal.aborted) throw new Error('贴图导入已取消或下载超时');
        const response = await (options.fetch || fetch)(url.href, {
            credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: controller.signal
        });
        const data = await readBytes(response, MAX_BYTES, controller.signal);
        const filename = url.protocol === 'data:' ? 'texture.png' :
            decodeURIComponent(url.pathname.split('/').pop() || 'texture.png');
        return {name: filename.replace(/\.[^.]+$/, '') || '贴图1',
            bundle: {filename, mime: (response.headers.get('content-type') || '').split(';')[0], data}};
    } catch (error) {
        if (controller.signal.aborted) throw new Error('贴图导入已取消或下载超时');
        if (error instanceof TypeError) throw new Error('贴图下载失败，请检查网址、跨域设置或使用本地导入');
        throw error;
    } finally {
        clearTimeout(timeout);
        if (signal) signal.removeEventListener('abort', abort);
        controller.abort();
    }
};

export const fetchEnvironmentBundle = async (vm, value, signal, options = {}) => {
    try {
        const result = await fetchTextureBundle(vm, value, signal, options);
        if (modelURL(value).protocol === 'data:') {
            result.name = '环境1';
            result.bundle.filename = 'environment.hdr';
        }
        if (!/\.hdr$/i.test(result.bundle.filename)) result.bundle.filename += '.hdr';
        return result;
    } catch (error) {
        throw new Error(error.message.replace(/模型及依赖|模型|贴图/g, 'HDR 环境贴图'));
    }
};
