import {Box3, Group, Vector3} from 'three';

export const MAX_MODEL_VERTICES = 1000000;
export const MAX_MODEL_MESHES = 1000;
export const MAX_MODEL_TEXTURE_PIXELS = 16 * 1024 * 1024;

const materialsOf = node => (Array.isArray(node.material) ? node.material : [node.material]).filter(Boolean);
const disposedModels = new WeakSet();
const extraResourceRoots = new WeakMap();

// GLTFLoader also constructs non-default scenes. Keep ownership without adding
// those scenes to the visible model or serializing Object3D references in userData.
export const registerModelResources = (object, roots) => {
    extraResourceRoots.set(object, roots.filter(root => root && root !== object));
};

export const modelResourceRoots = object => {
    if (!object || !object.traverse) return [];
    const roots = [object];
    const seen = new Set(roots);
    for (let index = 0; index < roots.length; index++) {
        roots[index].traverse(node => {
            for (const extra of extraResourceRoots.get(node) || []) {
                if (!seen.has(extra)) {
                    seen.add(extra); roots.push(extra);
                }
            }
        });
    }
    return roots;
};

export const modelMetadata = (object, format = '', animations = []) => {
    let meshes = 0;
    let vertices = 0;
    let triangles = 0;
    const materials = new Set();
    const textures = new Set();
    const images = new Set();
    let texturePixels = 0;
    object.updateMatrixWorld(true);
    object.traverse(node => {
        const positions = node.geometry && node.geometry.getAttribute('position');
        if (positions) {
            meshes++;
            const instances = node.isInstancedMesh ? node.count : 1;
            vertices += positions.count * instances;
            if (node.isMesh) {
                triangles += Math.floor((node.geometry.index ?
                    node.geometry.index.count : positions.count) / 3) * instances;
            }
            for (let index = 0; index < positions.count; index++) {
                if (!Number.isFinite(positions.getX(index)) || !Number.isFinite(positions.getY(index)) ||
                    !Number.isFinite(positions.getZ(index))) throw new Error('模型含有无效顶点坐标');
            }
        }
        for (const material of materialsOf(node)) {
            materials.add(material);
            for (const value of Object.values(material)) {
                if (!value || !value.isTexture) continue;
                textures.add(value);
                const image = value.source && value.source.data;
                if (!image || images.has(image)) continue;
                images.add(image);
                texturePixels += (image.width || image.videoWidth || 0) * (image.height || image.videoHeight || 0);
            }
        }
    });
    if (!meshes || !vertices) throw new Error('模型中没有可显示的网格或顶点');
    if (meshes > MAX_MODEL_MESHES || vertices > MAX_MODEL_VERTICES) {
        throw new Error(`模型超过 ${MAX_MODEL_MESHES} 个网格或 ${MAX_MODEL_VERTICES} 个顶点的限制`);
    }
    if (texturePixels > MAX_MODEL_TEXTURE_PIXELS) throw new Error('模型贴图总像素超过 1600 万的限制');
    const box = new Box3().setFromObject(object);
    const size = box.getSize(new Vector3());
    const center = box.getCenter(new Vector3());
    if ([...box.min.toArray(), ...box.max.toArray()].some(value => !Number.isFinite(value))) {
        throw new Error('模型包围盒无效');
    }
    return {format,
        meshes,
        vertices,
        triangles,
        materials: materials.size,
        textures: textures.size,
        animations: animations.length,
        bounds: {min: box.min.toArray(), max: box.max.toArray(), size: size.toArray(), center: center.toArray()}};
};

// glTF meshes often share geometry, material, texture and image objects.
// Release each resource once, including ImageBitmap objects kept outside WebGL.
export const disposeModel = object => {
    if (!object || !object.traverse || disposedModels.has(object)) return;
    disposedModels.add(object);
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();
    const images = new Set();
    const skeletons = new Set();
    const visited = new Set();
    const roots = modelResourceRoots(object);
    for (let index = 0; index < roots.length; index++) {
        roots[index].traverse(node => {
            if (visited.has(node)) return;
            visited.add(node);
            if (node.geometry) geometries.add(node.geometry);
            if (node.skeleton) skeletons.add(node.skeleton);
            for (const material of materialsOf(node)) {
                materials.add(material);
                for (const value of Object.values(material)) if (value && value.isTexture) textures.add(value);
            }
        });
    }
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    for (const texture of textures) {
        const image = texture.source && texture.source.data;
        if (image && typeof image.close === 'function') images.add(image);
        texture.dispose();
    }
    for (const image of images) image.close();
    for (const skeleton of skeletons) if (skeleton.dispose) skeleton.dispose();
};

// Keep normalization inside an identity wrapper. Subsequent ordinary object
// scale/position blocks then operate in the same units as primitive shapes.
export const fitModel = (object, size = 100) => {
    const length = Number(size);
    if (!Number.isFinite(length) || length <= 0) throw new Error('模型尺寸必须大于 0');
    object.updateMatrixWorld(true);
    const box = new Box3().setFromObject(object);
    const dimensions = box.getSize(new Vector3());
    const extent = Math.max(dimensions.x, dimensions.y, dimensions.z);
    if (!Number.isFinite(extent) || extent <= 0) throw new Error('无法调整空模型的尺寸');
    const scale = Math.min(1000000, length) / extent;
    const normalized = new Group();
    normalized.name = '模型归一化';
    normalized.add(object);
    normalized.scale.setScalar(scale);
    normalized.position.copy(box.getCenter(new Vector3())).multiplyScalar(-scale);
    const wrapper = new Group();
    wrapper.add(normalized);
    return wrapper;
};
