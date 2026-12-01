import {PLANET_3D_EXTENSION_ID} from './planet-project-platform';

// Base64 adds roughly one third before ZIP compression. Reserve room for the
// project's costumes, sounds and scripts below the existing 20 MB upload cap.
export const MAX_MODEL_LIBRARY_BYTES = 8 * 1024 * 1024;
export const MAX_MODEL_ASSETS = 32;
export const MAX_MODEL_FILES = 128;
export const MODEL_FORMATS = ['glb', 'gltf', 'obj', 'stl'];
const VERSION = 1;
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = () => new Error('模型资源数据无效，请重新导入模型');
const abortError = () => {
    const error = new Error('已取消模型导入');
    error.name = 'AbortError';
    return error;
};
const checkSignal = signal => {
    if (signal && signal.aborted) throw abortError();
};
const modelName = value => {
    if (typeof value !== 'string') throw new Error('请输入模型名称');
    const name = value.trim();
    if (!name || name.length > 128) throw new Error('模型名称应为 1–128 个字符');
    return name;
};
const modelFormat = value => {
    const format = typeof value === 'string' ? value.toLowerCase() : '';
    if (!MODEL_FORMATS.includes(format)) throw new Error('支持的模型格式为 GLB、glTF、OBJ 和 STL');
    return format;
};

export const normalizeModelPath = value => {
    if (typeof value !== 'string' || !value || value.length > 512 ||
        Array.from(value).some(character => character.charCodeAt(0) < 32)) {
        throw new Error('模型文件路径无效');
    }
    const path = value.replace(/\\/g, '/');
    if (path.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(path) || /[?#]/.test(path)) {
        throw new Error('模型资源只能使用相对文件路径');
    }
    const parts = path.split('/').filter(part => part && part !== '.');
    if (!parts.length || parts.some(part => part === '..')) throw new Error('模型资源路径不能超出导入目录');
    return parts.join('/');
};

const bytesFor = value => {
    if (typeof value === 'string') return new TextEncoder().encode(value);
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw invalid();
};
const encodeFile = value => {
    const bytes = bytesFor(value);
    if (bytes.byteLength > MAX_MODEL_LIBRARY_BYTES) throw new Error('模型资源总量不能超过 8 MB');
    const chunks = [];
    for (let offset = 0; offset < bytes.length; offset += 32768) {
        chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 32768)));
    }
    return {base64: btoa(chunks.join('')), bytes: bytes.byteLength};
};
const checkFile = value => {
    if (!record(value) || typeof value.base64 !== 'string' || !Number.isInteger(value.bytes) ||
        value.bytes < 0 || value.bytes > MAX_MODEL_LIBRARY_BYTES ||
        value.base64.length !== 4 * Math.ceil(value.bytes / 3) || /[^A-Za-z0-9+/=]/.test(value.base64)) {
        throw invalid();
    }
    const padding = value.base64.endsWith('==') ? 2 : value.base64.endsWith('=') ? 1 : 0;
    if (value.base64.slice(0, value.base64.length - padding).includes('=')) throw invalid();
    if ((value.base64.length / 4 * 3) - padding !== value.bytes) throw invalid();
    return value.bytes;
};
const decodeFile = value => {
    checkFile(value);
    const binary = atob(value.base64);
    if (binary.length !== value.bytes) throw invalid();
    const result = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) result[index] = binary.charCodeAt(index);
    return result;
};
const checkModel = value => {
    if (!record(value) || !record(value.files)) throw invalid();
    modelFormat(value.format);
    if (normalizeModelPath(value.filename) !== value.filename) throw invalid();
    const entries = Object.entries(value.files);
    if (entries.length > MAX_MODEL_FILES) throw invalid();
    let bytes = checkFile(value.data);
    for (const [path, file] of entries) {
        if (normalizeModelPath(path) !== path || path === value.filename) throw invalid();
        bytes += checkFile(file);
        if (bytes > MAX_MODEL_LIBRARY_BYTES) throw new Error('模型资源总量不能超过 8 MB');
    }
    return bytes;
};
const encodeModel = bundle => {
    if (!record(bundle)) throw invalid();
    const format = modelFormat(bundle.format);
    const filename = normalizeModelPath(bundle.filename || `model.${format}`);
    const sourceFiles = bundle.files || {};
    if (!record(sourceFiles) || Object.keys(sourceFiles).length > MAX_MODEL_FILES) {
        throw new Error('一个模型最多包含 128 个关联文件');
    }
    const files = Object.create(null);
    for (const [source, data] of Object.entries(sourceFiles)) {
        const path = normalizeModelPath(source);
        if (path === filename || own(files, path)) throw new Error('模型关联文件路径重复');
        files[path] = encodeFile(data);
    }
    const result = {format, filename, data: encodeFile(bundle.data), files};
    checkModel(result);
    return result;
};
const libraryFor = runtime => {
    const extension = runtime.extensionStorage && runtime.extensionStorage[PLANET_3D_EXTENSION_ID];
    const library = extension && extension.modelLibrary;
    if (!library) return {version: VERSION, models: {}};
    if (!record(library) || library.version !== VERSION || !record(library.models) ||
        Object.keys(library.models).length > MAX_MODEL_ASSETS) throw invalid();
    return library;
};

export const modelLibraryBytes = runtime => Object.entries(libraryFor(runtime).models)
    .reduce((bytes, [name, model]) => {
        modelName(name);
        return bytes + checkModel(model);
    }, 0);

// All asset libraries share the same project budget. This deliberately only
// reads encoded byte counts, so importing a model does not decode every image.
export const textureLibraryBytes = runtime => {
    const extension = runtime.extensionStorage && runtime.extensionStorage[PLANET_3D_EXTENSION_ID];
    const library = extension && extension.textureLibrary;
    if (!library) return 0;
    if (!record(library) || library.version !== VERSION || !record(library.textures)) throw invalid();
    let bytes = 0;
    for (const texture of Object.values(library.textures)) {
        if (!record(texture)) throw invalid();
        bytes += checkFile(texture.data);
        if (bytes > MAX_MODEL_LIBRARY_BYTES) throw new Error('模型与贴图资源总量不能超过 8 MB');
    }
    return bytes;
};

export const environmentLibraryBytes = runtime => {
    const extension = runtime.extensionStorage && runtime.extensionStorage[PLANET_3D_EXTENSION_ID];
    const library = extension && extension.environmentLibrary;
    if (!library) return 0;
    if (!record(library) || library.version !== VERSION || !record(library.environments) ||
        Object.keys(library.environments).length > 16) throw invalid();
    let bytes = 0;
    for (const environment of Object.values(library.environments)) {
        if (!record(environment)) throw invalid();
        bytes += checkFile(environment.data);
        if (bytes > MAX_MODEL_LIBRARY_BYTES) throw new Error('3D 资源总量不能超过 8 MB');
    }
    return bytes;
};

export {bytesFor as assetBytes, encodeFile as encodeAssetData, decodeFile as decodeAssetData,
    checkFile as assetDataBytes};

// This stays small and does not decode files. Serializers can preserve a model
// library even before the author has dragged its first 3D block into a script.
export const hasStoredModels = runtime => {
    try {
        const models = libraryFor(runtime).models;
        let bytes = textureLibraryBytes(runtime) + environmentLibraryBytes(runtime);
        const entries = Object.entries(models);
        for (const [name, model] of entries) {
            modelName(name);
            bytes += checkModel(model);
            if (bytes > MAX_MODEL_LIBRARY_BYTES) return false;
        }
        return entries.length > 0;
    } catch (error) {
        return false;
    }
};

export class Planet3DModelAssets {
    constructor (runtime) {
        this.runtime = runtime;
    }

    register (name, bundle) {
        name = modelName(name);
        const encoded = encodeModel(bundle);
        const previous = libraryFor(this.runtime).models;
        const models = {...previous, [name]: encoded};
        if (Object.keys(models).length > MAX_MODEL_ASSETS) throw new Error('模型库最多保存 32 个模型');
        let bytes = textureLibraryBytes(this.runtime) + environmentLibraryBytes(this.runtime);
        for (const [key, model] of Object.entries(models)) {
            modelName(key);
            bytes += checkModel(model);
            if (bytes > MAX_MODEL_LIBRARY_BYTES) throw new Error('3D 资源总量不能超过 8 MB');
        }
        const storage = this.runtime.extensionStorage || {};
        this.runtime.extensionStorage = {
            ...storage,
            [PLANET_3D_EXTENSION_ID]: {...storage[PLANET_3D_EXTENSION_ID], modelLibrary: {version: VERSION, models}}
        };
        this.changed();
        return name;
    }

    get (name) {
        name = modelName(name);
        const models = libraryFor(this.runtime).models;
        if (!own(models, name)) throw new Error(`找不到模型「${name}」，请先导入`);
        const model = models[name];
        checkModel(model);
        return {
            format: model.format,
            filename: model.filename,
            data: decodeFile(model.data),
            files: Object.fromEntries(Object.entries(model.files).map(([path, file]) => [path, decodeFile(file)]))
        };
    }

    has (name) {
        try {
            const models = libraryFor(this.runtime).models;
            if (!own(models, modelName(name))) return false;
            checkModel(models[name.trim()]);
            return true;
        } catch (error) {
            return false;
        }
    }

    list () {
        return Object.keys(libraryFor(this.runtime).models);
    }

    remove (name) {
        name = modelName(name);
        const previous = libraryFor(this.runtime).models;
        if (!own(previous, name)) return false;
        const models = {...previous};
        delete models[name];
        const storage = this.runtime.extensionStorage;
        this.runtime.extensionStorage = {
            ...storage,
            [PLANET_3D_EXTENSION_ID]: {...storage[PLANET_3D_EXTENSION_ID], modelLibrary: {version: VERSION, models}}
        };
        this.changed();
        return true;
    }

    changed () {
        if (this.runtime.emitProjectChanged) this.runtime.emitProjectChanged();
    }
}

export const readModelFiles = async (selected, {signal, entry} = {}) => {
    checkSignal(signal);
    const files = Array.from(selected);
    if (!files.length) throw abortError();
    if (files.length > MAX_MODEL_FILES + 1) throw new Error('一个模型最多包含 128 个关联文件');
    let total = 0;
    const paths = files.map(file => {
        total += file.size;
        if (!Number.isFinite(total) || total > MAX_MODEL_LIBRARY_BYTES) {
            throw new Error('模型资源总量不能超过 8 MB');
        }
        return normalizeModelPath(file.webkitRelativePath || file.name);
    });
    if (new Set(paths).size !== paths.length) throw new Error('模型文件路径重复');
    const candidates = paths.filter(path => MODEL_FORMATS.includes(path.split('.').pop()
        .toLowerCase()));
    const mainPath = entry ? normalizeModelPath(entry) : candidates.length === 1 ? candidates[0] : null;
    if (!mainPath || !candidates.includes(mainPath)) {
        throw new Error(candidates.length > 1 ? '一次请选择一个模型及其关联文件' : '请选择 GLB、glTF、OBJ 或 STL 模型');
    }
    const shared = paths[0].split('/').slice(0, -1);
    for (const path of paths) {
        const parts = path.split('/');
        while (shared.some((part, index) => part !== parts[index])) shared.pop();
    }
    const prefix = shared.length ? `${shared.join('/')}/` : '';
    const data = Object.create(null);
    for (let index = 0; index < files.length; index++) {
        checkSignal(signal);
        const file = files[index];
        let buffer;
        if (typeof file.arrayBuffer === 'function') {
            buffer = await file.arrayBuffer();
        } else {
            buffer = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                const abort = () => reader.abort();
                const finish = (callback, value) => {
                    if (signal) signal.removeEventListener('abort', abort);
                    callback(value);
                };
                reader.onload = () => finish(resolve, reader.result);
                reader.onerror = () => finish(reject, reader.error || new Error('无法读取模型文件'));
                reader.onabort = () => finish(reject, abortError());
                if (signal) signal.addEventListener('abort', abort, {once: true});
                reader.readAsArrayBuffer(file);
            });
        }
        checkSignal(signal);
        const bytes = bytesFor(buffer);
        if (bytes.byteLength !== file.size) throw new Error('模型文件读取不完整，请重新选择');
        data[paths[index].slice(prefix.length)] = bytes;
    }
    const filename = mainPath.slice(prefix.length);
    const mainData = data[filename];
    delete data[filename];
    return {
        name: filename.split('/').pop()
            .replace(/\.[^.]+$/, '')
            .slice(0, 128) || '模型1',
        bundle: {format: filename.split('.').pop()
            .toLowerCase(),
        filename,
        data: mainData,
        files: data}
    };
};

export const pickLocalAssetFiles = ({directory = false, multiple = false, accept = '', signal, read}) =>
    new Promise((resolve, reject) => {
        checkSignal(signal);
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = multiple;
        if (directory) input.setAttribute('webkitdirectory', '');
        else input.accept = accept;
        input.style.display = 'none';
        let settled = false;
        let reading = false;
        let focusTimer = null;
        const listeners = {};
        const finish = (callback, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(focusTimer);
            input.removeEventListener('change', listeners.change);
            input.removeEventListener('cancel', listeners.cancel);
            window.removeEventListener('focus', listeners.focus);
            if (signal) signal.removeEventListener('abort', listeners.cancel);
            input.remove();
            callback(value);
        };
        listeners.cancel = () => finish(reject, abortError());
        listeners.change = async () => {
            if (settled || reading) return;
            reading = true;
            try {
                finish(resolve, await read(input.files, {signal}));
            } catch (error) {
                finish(reject, error);
            }
        };
        listeners.focus = () => {
            clearTimeout(focusTimer);
            focusTimer = setTimeout(() => {
                if (!reading && !input.files.length) listeners.cancel();
            }, 300);
        };
        input.addEventListener('change', listeners.change);
        input.addEventListener('cancel', listeners.cancel);
        window.addEventListener('focus', listeners.focus);
        if (signal) signal.addEventListener('abort', listeners.cancel, {once: true});
        document.body.appendChild(input);
        try {
            input.click();
        } catch (error) {
            finish(reject, error);
        }
    });

export const pickModelFiles = ({directory = false, signal} = {}) => pickLocalAssetFiles({directory,
    multiple: true,
    accept: '.glb,.gltf,.obj,.stl,.bin,.png,.jpg,.jpeg,.webp,.gif,.bmp,.mtl',
    signal,
    read: readModelFiles});

export default Planet3DModelAssets;
