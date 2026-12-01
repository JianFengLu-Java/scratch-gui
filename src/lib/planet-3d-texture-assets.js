import {PLANET_3D_EXTENSION_ID} from './planet-project-platform';
import {
    MAX_MODEL_LIBRARY_BYTES, assetBytes, encodeAssetData, decodeAssetData, assetDataBytes,
    modelLibraryBytes, environmentLibraryBytes, normalizeModelPath, pickLocalAssetFiles
} from './planet-3d-model-assets';
import {textureImageInfo} from './planet-3d-image-info';

export const MAX_TEXTURE_ASSETS = 64;
const disposedTextures = new WeakSet();
const closedImages = new WeakSet();
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const textureName = value => {
    const name = typeof value === 'string' ? value.trim() : '';
    if (!name || name.length > 128 || name === '__original__') throw new Error('贴图名称应为 1–128 个字符');
    return name;
};
const libraryFor = runtime => {
    const extension = runtime.extensionStorage && runtime.extensionStorage[PLANET_3D_EXTENSION_ID];
    const library = extension && extension.textureLibrary;
    if (!library) return {version: 1, textures: {}};
    if (!record(library) || library.version !== 1 || !record(library.textures) ||
        Object.keys(library.textures).length > MAX_TEXTURE_ASSETS) throw new Error('贴图库数据无效，请重新导入');
    return library;
};
const checkEntry = entry => {
    if (!record(entry) || !['image/png', 'image/jpeg', 'image/webp'].includes(entry.mime) ||
        normalizeModelPath(entry.filename) !== entry.filename) throw new Error('贴图数据无效，请重新导入');
    return assetDataBytes(entry.data);
};

export const hasStoredTextures = runtime => {
    try {
        const entries = Object.entries(libraryFor(runtime).textures);
        let bytes = modelLibraryBytes(runtime) + environmentLibraryBytes(runtime);
        for (const [name, entry] of entries) {
            textureName(name);
            bytes += checkEntry(entry);
            if (bytes > MAX_MODEL_LIBRARY_BYTES) return false;
        }
        return entries.length > 0;
    } catch (error) {
        return false;
    }
};

export class Planet3DTextureAssets {
    constructor (runtime) {
        this.runtime = runtime;
    }
    register (name, bundle) {
        name = textureName(name);
        const info = textureImageInfo(bundle.data, bundle.mime);
        const filename = normalizeModelPath(bundle.filename || `${name}.${info.mime === 'image/jpeg' ?
            'jpg' : info.mime.split('/')[1]}`);
        const entry = {mime: info.mime,
            filename,
            width: info.width,
            height: info.height,
            data: encodeAssetData(bundle.data)};
        const textures = {...libraryFor(this.runtime).textures, [name]: entry};
        if (Object.keys(textures).length > MAX_TEXTURE_ASSETS) throw new Error('贴图库最多保存 64 张贴图');
        let bytes = modelLibraryBytes(this.runtime) + environmentLibraryBytes(this.runtime);
        for (const [key, value] of Object.entries(textures)) {
            textureName(key);
            bytes += checkEntry(value);
            if (bytes > MAX_MODEL_LIBRARY_BYTES) throw new Error('3D 资源总量不能超过 8 MB');
        }
        const storage = this.runtime.extensionStorage || {};
        this.runtime.extensionStorage = {...storage,
            [PLANET_3D_EXTENSION_ID]: {...storage[PLANET_3D_EXTENSION_ID], textureLibrary: {version: 1, textures}}};
        if (this.runtime.emitProjectChanged) this.runtime.emitProjectChanged();
        return name;
    }
    get (name) {
        name = textureName(name);
        const textures = libraryFor(this.runtime).textures;
        if (!own(textures, name)) throw new Error(`找不到贴图「${name}」，请先导入`);
        const entry = textures[name];
        checkEntry(entry);
        return {mime: entry.mime, filename: entry.filename, data: decodeAssetData(entry.data)};
    }
    has (name) {
        try {
            const textures = libraryFor(this.runtime).textures;
            if (!own(textures, textureName(name))) return false;
            checkEntry(textures[name.trim()]);
            return true;
        } catch (error) {
            return false;
        }
    }
    list () {
        return Object.keys(libraryFor(this.runtime).textures);
    }
    remove (name) {
        name = textureName(name);
        const textures = {...libraryFor(this.runtime).textures};
        if (!own(textures, name)) return false;
        delete textures[name];
        const storage = this.runtime.extensionStorage;
        this.runtime.extensionStorage = {...storage,
            [PLANET_3D_EXTENSION_ID]: {...storage[PLANET_3D_EXTENSION_ID], textureLibrary: {version: 1, textures}}};
        if (this.runtime.emitProjectChanged) this.runtime.emitProjectChanged();
        return true;
    }
}

export const readTextureFile = async (selected, {signal} = {}) => {
    const files = Array.from(selected);
    if (files.length !== 1) throw new Error('一次请选择一张 PNG、JPEG 或 WebP 贴图');
    const file = files[0];
    if (file.size > MAX_MODEL_LIBRARY_BYTES) throw new Error('贴图文件不能超过 8 MB');
    const abortError = () => Object.assign(new Error('已取消贴图导入'), {name: 'AbortError'});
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
            reader.onerror = () => finish(reject, reader.error || new Error('无法读取贴图文件'));
            reader.onabort = () => finish(reject, abortError());
            if (signal) signal.addEventListener('abort', abort, {once: true});
            reader.readAsArrayBuffer(file);
        });
    if (signal && signal.aborted) throw abortError();
    const data = assetBytes(buffer);
    if (data.byteLength !== file.size) throw new Error('贴图文件读取不完整');
    const info = textureImageInfo(data, file.type || '');
    const filename = normalizeModelPath(file.name);
    const name = filename.replace(/\.[^.]+$/, '').slice(0, 128) || '贴图1';
    return {name, bundle: {mime: info.mime, filename, data}};
};

export const pickTextureFile = ({signal} = {}) => pickLocalAssetFiles({
    accept: 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp', signal, read: readTextureFile
});

// Keep image decoding and Three.js out of the editor's initial bundle.
export const parseTexture = async bundle => {
    const module = await import(/* webpackChunkName: "planet-3d-textures" */ './planet-3d-texture-loader');
    return module.parseTexture(bundle);
};

// Only for an independent, decoded owner that has not been consumed by
// applyMaterial. Scene/model disposal owns the images after successful apply.
export const disposeTexture = texture => {
    if (!texture || disposedTextures.has(texture)) return;
    disposedTextures.add(texture);
    texture.dispose();
    const image = texture.source && texture.source.data;
    if (image && typeof image.close === 'function' && !closedImages.has(image)) {
        closedImages.add(image);
        image.close();
    }
};

export default Planet3DTextureAssets;
