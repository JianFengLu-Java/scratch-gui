import {PLANET_3D_EXTENSION_ID} from './planet-project-platform';
import {
    MAX_MODEL_LIBRARY_BYTES, assetBytes, encodeAssetData, decodeAssetData, assetDataBytes,
    modelLibraryBytes, textureLibraryBytes, normalizeModelPath, pickLocalAssetFiles
} from './planet-3d-model-assets';
import {hdrImageInfo, validateHDRSize} from './planet-3d-hdr-info';

export const MAX_ENVIRONMENT_ASSETS = 16;
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const environmentName = value => {
    const name = typeof value === 'string' ? value.trim() : '';
    if (!name || name.length > 128) throw new Error('HDR 环境名称应为 1–128 个字符');
    return name;
};
const filenameFor = value => {
    const filename = normalizeModelPath(value);
    if (!/\.hdr$/i.test(filename)) throw new Error('请选择 .hdr 格式的 RGBE 环境贴图');
    return filename;
};
const libraryFor = runtime => {
    const extension = runtime.extensionStorage && runtime.extensionStorage[PLANET_3D_EXTENSION_ID];
    const library = extension && extension.environmentLibrary;
    if (!library) return {version: 1, environments: {}};
    if (!record(library) || library.version !== 1 || !record(library.environments) ||
        Object.keys(library.environments).length > MAX_ENVIRONMENT_ASSETS) {
        throw new Error('HDR 环境库数据无效，请重新导入');
    }
    return library;
};
const checkEntry = entry => {
    if (!record(entry) || filenameFor(entry.filename) !== entry.filename) throw new Error('HDR 环境数据无效');
    validateHDRSize(entry.width, entry.height);
    return assetDataBytes(entry.data);
};

export const hasStoredEnvironments = runtime => {
    try {
        const entries = Object.entries(libraryFor(runtime).environments);
        let bytes = modelLibraryBytes(runtime) + textureLibraryBytes(runtime);
        for (const [name, entry] of entries) {
            environmentName(name);
            bytes += checkEntry(entry);
            if (bytes > MAX_MODEL_LIBRARY_BYTES) return false;
        }
        return entries.length > 0;
    } catch (error) {
        return false;
    }
};

export class Planet3DEnvironmentAssets {
    constructor (runtime) {
        this.runtime = runtime;
    }
    register (name, {data, filename}) {
        name = environmentName(name);
        filename = filenameFor(filename || `${name}.hdr`);
        const info = hdrImageInfo(data);
        const entry = {filename, width: info.width, height: info.height, data: encodeAssetData(data)};
        const environments = {...libraryFor(this.runtime).environments, [name]: entry};
        if (Object.keys(environments).length > MAX_ENVIRONMENT_ASSETS) {
            throw new Error('环境库最多保存 16 张 HDR 环境贴图');
        }
        let bytes = modelLibraryBytes(this.runtime) + textureLibraryBytes(this.runtime);
        for (const [key, environment] of Object.entries(environments)) {
            environmentName(key);
            bytes += checkEntry(environment);
            if (bytes > MAX_MODEL_LIBRARY_BYTES) throw new Error('3D 资源总量不能超过 8 MB');
        }
        const storage = this.runtime.extensionStorage || {};
        this.runtime.extensionStorage = {...storage,
            [PLANET_3D_EXTENSION_ID]: {...storage[PLANET_3D_EXTENSION_ID],
                environmentLibrary: {version: 1, environments}}};
        if (this.runtime.emitProjectChanged) this.runtime.emitProjectChanged();
        return name;
    }
    get (name) {
        name = environmentName(name);
        const environments = libraryFor(this.runtime).environments;
        if (!own(environments, name)) throw new Error(`找不到 HDR 环境「${name}」，请先导入`);
        const entry = environments[name];
        checkEntry(entry);
        const data = decodeAssetData(entry.data);
        const info = hdrImageInfo(data);
        if (info.width !== entry.width || info.height !== entry.height) throw new Error('HDR 环境尺寸与文件内容不一致');
        return {filename: entry.filename, data};
    }
    has (name) {
        try {
            const environments = libraryFor(this.runtime).environments;
            if (!own(environments, environmentName(name))) return false;
            checkEntry(environments[name.trim()]);
            return true;
        } catch (error) {
            return false;
        }
    }
    list () {
        return Object.keys(libraryFor(this.runtime).environments);
    }
    remove (name) {
        name = environmentName(name);
        const environments = {...libraryFor(this.runtime).environments};
        if (!own(environments, name)) return false;
        delete environments[name];
        const storage = this.runtime.extensionStorage;
        this.runtime.extensionStorage = {...storage,
            [PLANET_3D_EXTENSION_ID]: {...storage[PLANET_3D_EXTENSION_ID],
                environmentLibrary: {version: 1, environments}}};
        if (this.runtime.emitProjectChanged) this.runtime.emitProjectChanged();
        return true;
    }
}

export const readHDRFile = async (selected, {signal} = {}) => {
    const files = Array.from(selected);
    if (files.length !== 1) throw new Error('一次请选择一张 RGBE 格式的 .hdr 环境贴图');
    const file = files[0];
    const filename = filenameFor(file.name);
    if (file.size > MAX_MODEL_LIBRARY_BYTES) throw new Error('HDR 文件不能超过 8 MB');
    const abortError = () => Object.assign(new Error('已取消 HDR 环境导入'), {name: 'AbortError'});
    if (signal && signal.aborted) throw abortError();
    const buffer = typeof file.arrayBuffer === 'function' ?
        await file.arrayBuffer() : await new Promise((resolve, reject) => {
            const reader = new FileReader();
            const abort = () => reader.abort();
            const finish = (callback, value) => {
                if (signal) signal.removeEventListener('abort', abort);
                callback(value);
            };
            reader.onload = () => finish(resolve, reader.result);
            reader.onerror = () => finish(reject, reader.error || new Error('无法读取 HDR 文件'));
            reader.onabort = () => finish(reject, abortError());
            if (signal) signal.addEventListener('abort', abort, {once: true});
            reader.readAsArrayBuffer(file);
        });
    if (signal && signal.aborted) throw abortError();
    const data = assetBytes(buffer);
    if (data.byteLength !== file.size) throw new Error('HDR 文件读取不完整');
    hdrImageInfo(data);
    const name = filename.replace(/\.hdr$/i, '').slice(0, 128) || '环境1';
    return {name, bundle: {filename, data}};
};

export const pickHDRFile = ({signal} = {}) => pickLocalAssetFiles({
    accept: '.hdr,image/vnd.radiance', signal, read: readHDRFile
});

export default Planet3DEnvironmentAssets;
