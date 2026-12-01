import {DoubleSide, Group, LoadingManager, Mesh, MeshStandardMaterial, Object3D, Texture} from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {MTLLoader} from 'three/examples/jsm/loaders/MTLLoader.js';
import {OBJLoader} from 'three/examples/jsm/loaders/OBJLoader.js';
import {STLLoader} from 'three/examples/jsm/loaders/STLLoader.js';
import {
    disposeModel, modelMetadata, registerModelResources, MAX_MODEL_MESHES, MAX_MODEL_VERTICES
} from './planet-3d-model-utils';
import {textureImageInfo} from './planet-3d-image-info';
import {parseTexture} from './planet-3d-texture-loader';

export {disposeModel, fitModel, modelMetadata} from './planet-3d-model-utils';
export const MAX_MODEL_BYTES = 16 * 1024 * 1024;
const decoder = () => new TextDecoder();
const bytesOf = value => {
    if (typeof value === 'string') return new TextEncoder().encode(value);
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new Error('模型数据必须是文本或二进制文件');
};
const toBuffer = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const cancelled = signal => {
    if (!signal || !signal.aborted) return;
    const error = new Error('模型导入已取消');
    error.name = 'AbortError';
    throw error;
};
const normalizedPath = path => {
    const clean = decodeURIComponent(String(path)).replace(/\\/g, '/');
    if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(clean)) throw new Error('模型依赖只能引用模型包内的文件');
    const result = [];
    for (const part of clean.split('/')) {
        if (!part || part === '.') continue;
        if (part === '..') {
            if (!result.length) throw new Error('模型依赖路径不能超出模型包目录');
            result.pop();
        } else result.push(part);
    }
    return result.join('/');
};
const base64 = bytes => {
    let binary = '';
    for (let start = 0; start < bytes.length; start += 32768) {
        binary += String.fromCharCode(...bytes.subarray(start, start + 32768));
    }
    return btoa(binary);
};
const imageMime = (uri, bytes, mime) => {
    if (['image/png', 'image/jpeg', 'image/webp'].includes(mime)) return mime;
    const suffix = uri.split(/[?#]/)[0].split('.').pop()
        .toLowerCase();
    if (suffix === 'png' || (bytes[0] === 137 && bytes[1] === 80)) return 'image/png';
    if (suffix === 'jpg' || suffix === 'jpeg' || (bytes[0] === 255 && bytes[1] === 216)) return 'image/jpeg';
    if (suffix === 'webp' || String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return 'image/webp';
    throw new Error('模型贴图仅支持 PNG、JPEG 和 WebP');
};
const validateInlineURI = (uri, image) => {
    const match = /^data:([^;,]+);base64,([a-z0-9+/]*={0,2})$/i.exec(uri);
    if (!match || (image ? !['image/png', 'image/jpeg', 'image/webp'].includes(match[1]) :
        !['application/octet-stream', 'application/gltf-buffer'].includes(match[1]))) {
        throw new Error(image ? '模型内嵌贴图格式不支持' : '模型内嵌缓冲区格式不支持');
    }
    if (match[2].length > Math.ceil(MAX_MODEL_BYTES / 3) * 4) throw new Error('模型内嵌资源过大');
};
const readGLTFJSON = (format, bytes) => {
    if (format === 'gltf') return JSON.parse(decoder().decode(bytes));
    if (bytes.length < 20) throw new Error('GLB 文件不完整');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 ||
        view.getUint32(8, true) !== bytes.length) throw new Error('仅支持完整的 glTF 2.0 GLB 文件');
    let json = null;
    for (let offset = 12; offset < bytes.length;) {
        if (offset + 8 > bytes.length) throw new Error('GLB 数据块不完整');
        const length = view.getUint32(offset, true);
        const type = view.getUint32(offset + 4, true);
        if (length % 4 || offset + 8 + length > bytes.length) throw new Error('GLB 数据块长度无效');
        if (type === 0x4e4f534a) {
            if (json) throw new Error('GLB JSON 数据块重复');
            json = JSON.parse(decoder().decode(bytes.subarray(offset + 8, offset + 8 + length)));
        }
        offset += 8 + length;
    }
    if (!json) throw new Error('GLB 缺少 JSON 数据块');
    return json;
};
const preflightGLTF = json => {
    if (!json || !json.asset || String(json.asset.version).split('.')[0] !== '2') {
        throw new Error('仅支持 glTF 2.0 模型');
    }
    const unsupported = ['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_texture_basisu'];
    if ((json.extensionsRequired || []).some(extension => unsupported.includes(extension))) {
        throw new Error('此模型使用 Draco、Meshopt 或 KTX 压缩，请导出为未压缩 GLB/glTF');
    }
    if ((json.nodes || []).length > 4096 || (json.meshes || []).reduce((sum, mesh) =>
        sum + (mesh.primitives || []).length, 0) > MAX_MODEL_MESHES) throw new Error('模型节点或网格过多');
    const nodes = json.nodes || [];
    const state = new Uint8Array(nodes.length);
    for (let index = 0; index < nodes.length; index++) {
        if (state[index] === 2) continue;
        const pending = [[index, false]];
        while (pending.length) {
            const [node, leaving] = pending.pop();
            if (!Number.isInteger(node) || node < 0 || node >= nodes.length) throw new Error('模型节点引用无效');
            if (leaving) {
                state[node] = 2; continue;
            }
            if (state[node] === 1) throw new Error('模型节点存在循环引用');
            if (state[node] === 2) continue;
            state[node] = 1;
            pending.push([node, true]);
            for (const child of nodes[node].children || []) pending.push([child, false]);
        }
    }
    for (const accessor of json.accessors || []) {
        if (!Number.isInteger(accessor.count) || accessor.count < 0 || accessor.count > MAX_MODEL_VERTICES * 3) {
            throw new Error('模型顶点或索引数量无效');
        }
    }
    for (const buffer of json.buffers || []) {
        if (!Number.isInteger(buffer.byteLength) || buffer.byteLength < 0 || buffer.byteLength > MAX_MODEL_BYTES) {
            throw new Error('模型缓冲区大小无效');
        }
    }
};
const gltfResourceManager = (json, files, filename) => {
    const mapping = new Map();
    const entries = Object.entries(files).map(([path, value]) => [normalizedPath(path), bytesOf(value)]);
    const root = normalizedPath(filename || 'model.gltf').split('/')
        .slice(0, -1)
        .join('/');
    for (const [items, isImage] of [[json.buffers || [], false], [json.images || [], true]]) {
        for (const item of items) {
            if (!item.uri) continue;
            const uri = String(item.uri);
            if (uri.startsWith('data:')) {
                validateInlineURI(uri, isImage);
                continue;
            }
            // Reject a scheme before joining, so remote URLs cannot become filenames.
            if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(uri)) throw new Error('模型依赖只能引用模型包内的文件');
            const path = normalizedPath(`${root ? `${root}/` : ''}${uri.split(/[?#]/)[0]}`);
            let selected = entries.find(([key]) => key === path);
            if (!selected) {
                const basename = path.split('/').pop();
                const candidates = entries.filter(([key]) => key.split('/').pop() === basename);
                if (candidates.length === 1) selected = candidates[0];
            }
            if (!selected) throw new Error(`模型缺少依赖文件「${uri}」，请连同模型一起选择`);
            const mime = isImage ? imageMime(uri, selected[1], item.mimeType) : 'application/octet-stream';
            mapping.set(uri, `data:${mime};base64,${base64(selected[1])}`);
        }
    }
    const manager = new LoadingManager();
    manager.setURLModifier(url => {
        if (mapping.has(url)) return mapping.get(url);
        // Embedded image bufferViews generate their own short-lived blob URLs.
        if (url.startsWith('blob:') || url.startsWith('data:')) return url;
        throw new Error('模型解析不允许加载模型包以外的资源');
    });
    manager.onError = () => {
        manager.planet3dResourceError = new Error('模型依赖文件无法解析，请检查缓冲区和贴图');
    };
    return manager;
};
const preflightOBJ = text => {
    let positions = 0;
    let expanded = 0;
    let groups = 0;
    for (const line of text.split('\n')) {
        if (/^\s*v\s/.test(line)) positions++;
        if (/^\s*(?:o|g)\s/.test(line)) groups++;
        if (/^\s*f\s/.test(line)) expanded += Math.max(0, line.trim().split(/\s+/).length - 3) * 3;
        if (positions > MAX_MODEL_VERTICES || expanded > MAX_MODEL_VERTICES || groups > MAX_MODEL_MESHES) {
            throw new Error('OBJ 模型顶点或网格过多');
        }
    }
};
const unquote = value => String(value).replace(/^(['"])(.*)\1$/, '$2');
const findBundleFile = (reference, filename, entries) => {
    const uri = unquote(reference);
    if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(uri)) throw new Error('模型依赖只能引用模型包内的文件');
    const root = normalizedPath(filename || 'model.obj').split('/')
        .slice(0, -1)
        .join('/');
    const path = normalizedPath(`${root ? `${root}/` : ''}${uri}`);
    const selected = entries.find(([key]) => key === path);
    if (selected) return selected;
    const basename = path.split('/').pop();
    const matching = entries.filter(([key]) => key.split('/').pop() === basename);
    return matching.length === 1 ? matching[0] : null;
};
const materialResourceOwner = materials => {
    const owner = new Group();
    for (const material of materials) {
        const holder = new Object3D();
        holder.material = material;
        owner.add(holder);
    }
    return owner;
};
const parseOBJ = async (text, files, filename, signal) => {
    preflightOBJ(text);
    const references = text.split('\n').map(line => /^\s*mtllib\s+(.+?)\s*$/i.exec(line))
        .filter(Boolean)
        .map(match => match[1].split(/\s+#/)[0].trim());
    if (!references.length) return new OBJLoader().parse(text);
    const entries = Object.entries(files).map(([path, data]) => [normalizedPath(path), bytesOf(data)]);
    const libraries = new Map();
    for (const reference of references) {
        const whole = findBundleFile(reference, filename, entries);
        const names = whole ? [reference] : reference.match(/"[^"]+"|'[^']+'|\S+/g) || [];
        for (const name of names) {
            const entry = whole || findBundleFile(name, filename, entries);
            if (!entry) throw new Error(`模型缺少材质文件「${name}」，请连同 OBJ 一起选择`);
            libraries.set(entry[0], entry[1]);
        }
    }
    const manager = new LoadingManager();
    const urls = new Map();
    const resources = new Map();
    const imageTasks = new Map();
    const textureTasks = [];
    const textures = new Set();
    const creators = [];
    let object;
    manager.setURLModifier(url => {
        if (!urls.has(url)) throw new Error('OBJ 材质不允许加载模型包以外的贴图');
        return urls.get(url);
    });
    manager.addHandler(/.*/, {
        load (url, onLoad, onProgress, onError) {
            const resolved = manager.resolveURL(url);
            const resource = resources.get(resolved);
            if (!resource) throw new Error('OBJ 材质贴图不存在');
            const texture = new Texture();
            textures.add(texture);
            if (!imageTasks.has(resolved)) {
                const task = parseTexture({data: resource.data, mime: resource.mime, signal});
                task.catch(() => {});
                imageTasks.set(resolved, task);
            }
            manager.itemStart(url);
            const task = imageTasks.get(resolved).then(parsed => {
                cancelled(signal);
                // Preserve MTL UV repeat/offset/wrap and per-slot color space.
                // The temporary decoded Texture transfers its image owner here.
                texture.source = parsed.source;
                texture.flipY = parsed.flipY;
                texture.userData = {...parsed.userData};
                texture.needsUpdate = true;
                if (onLoad) onLoad(texture);
            })
                .catch(error => {
                    manager.itemError(url);
                    if (onError) onError(error);
                    throw error;
                })
                .finally(() => manager.itemEnd(url));
            task.catch(() => {});
            textureTasks.push(task);
            return texture;
        }
    });
    try {
        for (const [path, data] of libraries) {
            const source = decoder().decode(data);
            if (/^\s*newmtl\s+(?:__proto__|constructor|prototype)\s*$/im.test(source)) {
                throw new Error('OBJ 材质名称无效');
            }
            const base = path.split('/').slice(0, -1)
                .join('/');
            const prefix = base ? `${base}/` : '';
            const creator = new MTLLoader(manager).parse(source, prefix);
            if (Object.keys(creator.materialsInfo).length > MAX_MODEL_MESHES) throw new Error('OBJ 材质数量过多');
            for (const material of Object.values(creator.materialsInfo)) {
                for (const [key, value] of Object.entries(material)) {
                    const maps = ['map_kd', 'map_ks', 'map_ke', 'norm', 'map_bump', 'bump', 'disp', 'map_d'];
                    if (!maps.includes(key)) continue;
                    const reference = creator.getTextureParams(value, {}).url;
                    const entry = findBundleFile(reference, path, entries);
                    if (!entry) throw new Error(`模型缺少贴图文件「${reference}」，请连同 OBJ 一起选择`);
                    const info = textureImageInfo(entry[1]);
                    const uri = `data:${info.mime};base64,${base64(entry[1])}`;
                    urls.set(prefix + reference, uri);
                    resources.set(uri, {data: entry[1], mime: info.mime});
                }
            }
            creators.push(creator);
        }
        const registry = {create (name) {
            const creator = [...creators].reverse().find(item =>
                Object.prototype.hasOwnProperty.call(item.materialsInfo, name));
            if (!creator) throw new Error(`OBJ 引用的材质「${name}」不存在`);
            return creator.create(name);
        }};
        object = new OBJLoader().setMaterials(registry)
            .parse(text);
        await Promise.all(textureTasks);
        cancelled(signal);
        const attached = new Set();
        object.traverse(node => {
            for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
                if (material) attached.add(material);
            }
        });
        const extra = creators.flatMap(creator => Object.values(creator.materials))
            .filter(material => !attached.has(material));
        if (extra.length) registerModelResources(object, [materialResourceOwner(extra)]);
        for (const task of imageTasks.values()) (await task).dispose();
        return object;
    } catch (error) {
        const results = await Promise.allSettled(imageTasks.values());
        await Promise.allSettled(textureTasks);
        const materials = creators.flatMap(creator => Object.values(creator.materials));
        for (const texture of textures) materials.push(new MeshStandardMaterial({map: texture}));
        for (const result of results) {
            if (result.status === 'fulfilled') materials.push(new MeshStandardMaterial({map: result.value}));
        }
        const owner = materialResourceOwner(materials);
        if (object) owner.add(object);
        disposeModel(owner);
        throw error;
    }
};
const preflightSTL = bytes => {
    if (bytes.length >= 84) {
        const faces = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true);
        if (84 + (faces * 50) === bytes.length) {
            if (faces * 3 > MAX_MODEL_VERTICES) throw new Error('STL 模型顶点过多');
            return;
        }
    }
    const text = decoder().decode(bytes);
    if (!/^\s*solid(?:\s|$)/i.test(text) || !/endsolid/i.test(text)) throw new Error('STL 文件格式无效或不完整');
    if ((text.match(/\bvertex\s/gi) || []).length > MAX_MODEL_VERTICES) throw new Error('STL 模型顶点过多');
};

// All external dependencies are supplied as bytes by the importer. The parser
// never performs remote requests, asks for credentials, or loads remote decoders.
export const parseModel = async ({format, data, files = {}, filename = '', signal} = {}) => {
    cancelled(signal);
    const kind = String(format || '').toLowerCase()
        .replace(/^\./, '');
    if (!['glb', 'gltf', 'obj', 'stl'].includes(kind)) throw new Error('模型格式仅支持 GLB、glTF、OBJ、STL');
    const bytes = bytesOf(data);
    const totalBytes = Object.values(files).reduce((total, value) => total + bytesOf(value).length, bytes.length);
    if (!bytes.length || totalBytes > MAX_MODEL_BYTES) throw new Error('模型文件为空或总大小超过 16 MB');
    let object;
    let animations = [];
    try {
        if (kind === 'glb' || kind === 'gltf') {
            const json = readGLTFJSON(kind, bytes);
            preflightGLTF(json);
            const manager = gltfResourceManager(json, files, filename);
            const loader = new GLTFLoader(manager);
            const result = await loader.parseAsync(kind === 'gltf' ? decoder().decode(bytes) : toBuffer(bytes), '');
            object = result.scene;
            animations = result.animations || [];
            registerModelResources(object, result.scenes || []);
            if (manager.planet3dResourceError) throw manager.planet3dResourceError;
        } else if (kind === 'obj') {
            const text = decoder().decode(bytes);
            object = await parseOBJ(text, files, filename, signal);
        } else {
            preflightSTL(bytes);
            const geometry = new STLLoader().parse(toBuffer(bytes));
            geometry.computeVertexNormals();
            object = new Mesh(geometry, new MeshStandardMaterial({color: 0x93b8cd,
                roughness: 0.65,
                side: DoubleSide,
                vertexColors: Boolean(geometry.hasColors)}));
        }
        cancelled(signal);
        const metadata = modelMetadata(object, kind, animations);
        object.userData.planet3dModel = metadata;
        object.animations = animations;
        return {object, metadata};
    } catch (error) {
        disposeModel(object);
        if (error.name === 'AbortError') throw error;
        throw new Error(`模型解析失败：${error.message || '文件格式无效'}`);
    }
};
