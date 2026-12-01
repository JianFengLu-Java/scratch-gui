import {Box3, Matrix4, Source, Vector3} from 'three';
import {clone as cloneSkeleton} from 'three/examples/jsm/utils/SkeletonUtils.js';

const geometryBounds = object => {
    object.updateWorldMatrix(true, true);
    const result = new Box3();
    const pending = [[object, new Matrix4()]];
    while (pending.length) {
        const [node, matrix] = pending.pop();
        if (node.geometry) {
            let bounds;
            if ((node.isInstancedMesh || node.isSkinnedMesh) && node.computeBoundingBox) {
                node.computeBoundingBox();
                bounds = node.boundingBox;
            } else {
                if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
                bounds = node.geometry.boundingBox;
            }
            if (bounds) result.union(bounds.clone().applyMatrix4(matrix));
        }
        for (const child of node.children) pending.push([child, new Matrix4().multiplyMatrices(matrix, child.matrix)]);
    }
    if (result.isEmpty()) throw new Error('物体中没有可编辑的几何体');
    return result;
};

const copyImage = async image => {
    if (!image) return image;
    if (Array.isArray(image)) return Promise.all(image.map(copyImage));
    if (ArrayBuffer.isView(image.data)) return {...image, data: image.data.slice()};
    if (typeof image.close === 'function') {
        if (typeof createImageBitmap === 'function') {
            const bitmap = await createImageBitmap(image);
            return bitmap;
        }
        if (typeof document !== 'undefined') {
            const canvas = document.createElement('canvas');
            canvas.width = image.width; canvas.height = image.height;
            const context = canvas.getContext('2d');
            if (!context) throw new Error('当前环境无法复制模型贴图');
            context.drawImage(image, 0, 0);
            return canvas;
        }
        throw new Error('当前环境无法复制模型贴图');
    }
    // Image/Canvas sources have no close() ownership. Copy canvas pixels where
    // available; ordinary immutable Image sources may safely be shared.
    if (typeof HTMLCanvasElement !== 'undefined' && image instanceof HTMLCanvasElement) {
        const canvas = document.createElement('canvas');
        canvas.width = image.width; canvas.height = image.height;
        canvas.getContext('2d').drawImage(image, 0, 0);
        return canvas;
    }
    return image;
};

// Textures need their own Source as Texture.clone() normally shares it. Bitmap
// copying is asynchronous so deleting either instance cannot close the other.
export const cloneModel = async object => {
    const cloned = cloneSkeleton(object);
    const geometries = new Map();
    const materials = new Map();
    const textures = new Map();
    const images = new Map();
    const createdBitmaps = new Set();
    const cloneTexture = texture => {
        if (textures.has(texture)) return textures.get(texture);
        const pending = (async () => {
            const copy = texture.clone();
            const image = texture.source && texture.source.data;
            if (!images.has(image)) {
                images.set(image, copyImage(image).then(value => {
                    if (value && typeof value.close === 'function') createdBitmaps.add(value);
                    return value;
                }));
            }
            copy.source = new Source(await images.get(image));
            copy.mipmaps = texture.mipmaps.map(mipmap => ({...mipmap,
                ...(mipmap.data && ArrayBuffer.isView(mipmap.data) ? {data: mipmap.data.slice()} : {})}));
            copy.needsUpdate = true;
            return copy;
        })();
        textures.set(texture, pending);
        return pending;
    };
    const cloneMaterial = material => {
        if (materials.has(material)) return materials.get(material);
        const pending = (async () => {
            const copy = material.clone();
            for (const [key, value] of Object.entries(material)) {
                if (value && value.isTexture) copy[key] = await cloneTexture(value);
            }
            return copy;
        })();
        materials.set(material, pending);
        return pending;
    };
    try {
        const nodes = [];
        cloned.traverse(node => nodes.push(node));
        for (const node of nodes) {
            if (node.geometry) {
                if (!geometries.has(node.geometry)) geometries.set(node.geometry, node.geometry.clone());
                node.geometry = geometries.get(node.geometry);
            }
            if (node.material) {
                node.material = Array.isArray(node.material) ?
                    await Promise.all(node.material.map(cloneMaterial)) : await cloneMaterial(node.material);
            }
            node.animations = (node.animations || []).map(clip => clip.clone());
        }
        return cloned;
    } catch (error) {
        // The initial Object3D clone borrows source materials until replacement.
        // Dispose only resources created here, never the source model's maps.
        for (const geometry of geometries.values()) geometry.dispose();
        for (const pending of textures.values()) {
            const texture = await pending.catch(() => null);
            if (texture) texture.dispose();
        }
        for (const pending of materials.values()) {
            const material = await pending.catch(() => null);
            if (material) material.dispose();
        }
        for (const bitmap of createdBitmaps) bitmap.close();
        throw error;
    }
};

// Dimensions refer to the object's own XYZ axes, ignoring its rotation and any
// parent transform. A zero input keeps that axis; flat geometry cannot thicken.
export const setObjectDimensions = (object, x, y, z) => {
    const desired = [x, y, z].map(Number);
    if (desired.some(value => !Number.isFinite(value) || value < 0 || value > 1000000)) {
        throw new Error('物体尺寸必须在 0 到 1000000 之间，0 表示保持原尺寸');
    }
    const size = geometryBounds(object).getSize(new Vector3());
    const axes = ['x', 'y', 'z'];
    axes.forEach((axis, index) => {
        if (desired[index] && size[axis] < 1e-10) throw new Error(`物体的 ${axis} 轴是平面，无法用缩放增加厚度`);
    });
    axes.forEach((axis, index) => {
        if (desired[index]) object.scale[axis] = desired[index] / size[axis] * (Math.sign(object.scale[axis]) || 1);
    });
    object.updateMatrix();
    object.updateMatrixWorld(true);
    return axes.map(axis => size[axis] * Math.abs(object.scale[axis]));
};

// Move the pivot to the geometry center while compensating the root position,
// so its current appearance in world space does not jump.
export const centerPivot = object => {
    if (object.isSkinnedMesh) throw new Error('请先将骨骼模型放入组，再调整组的中心');
    const center = geometryBounds(object).getCenter(new Vector3());
    if (center.lengthSq() < 1e-20) return object;
    if (object.geometry) object.geometry.translate(-center.x, -center.y, -center.z);
    for (const child of object.children) {
        child.position.sub(center);
        child.updateMatrix();
    }
    object.position.add(center.clone().multiply(object.scale)
        .applyQuaternion(object.quaternion));
    object.updateMatrix();
    object.updateMatrixWorld(true);
    return object;
};

const parts = object => {
    const result = [];
    object.traverse(node => {
        if (node.geometry) result.push(node);
    });
    return result;
};
export const listParts = object => parts(object).map((part, index) => ({
    id: `part:${index}`,
    name: part.name || `部件 ${index + 1}`,
    type: part.isMesh ? 'mesh' : part.isLine ? 'line' : 'points',
    visible: part.visible,
    vertices: part.geometry.getAttribute('position') ? part.geometry.getAttribute('position').count : 0,
    materials: (Array.isArray(part.material) ? part.material : [part.material]).filter(Boolean).length
}));
export const findPart = (object, key) => {
    const items = parts(object);
    const value = String(key);
    const id = /^part:(\d+)$/.exec(value);
    if (id && items[Number(id[1])]) return items[Number(id[1])];
    const named = items.filter(item => item.name === value);
    if (named.length > 1) throw new Error('模型有同名部件，请使用部件列表中的 part 编号');
    if (named.length === 1) return named[0];
    throw new Error(`找不到模型部件「${value}」`);
};
export const setPartVisible = (object, key, visible) => {
    findPart(object, key).visible = Boolean(visible);
};
