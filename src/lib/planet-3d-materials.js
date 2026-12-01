import {Color, MeshStandardMaterial, FrontSide, BackSide, DoubleSide, RepeatWrapping} from 'three';
import {modelResourceRoots} from './planet-3d-model-utils';

const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const slotsOf = object => {
    if (!object || !object.traverse) throw new Error('请先选择一个 3D 物体');
    const slots = [];
    let meshIndex = 0;
    object.traverse(mesh => {
        if (!mesh.isMesh) return;
        const index = meshIndex++;
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        materials.forEach((material, materialIndex) => {
            if (material) {
                slots.push({slotId: `${index}:${materialIndex}`,
                    mesh,
                    material,
                    meshIndex: index,
                    materialIndex});
            }
        });
    });
    return slots;
};
const selectSlots = (object, part) => {
    const slots = slotsOf(object);
    const selected = part === '' || part === null || typeof part === 'undefined' ? slots :
        slots.filter(slot => slot.slotId === String(part));
    if (!selected.length) throw new Error('找不到指定的材质部件');
    return selected;
};
const texturesOf = material => Object.values(material).filter(value => value && value.isTexture);
const sideName = side => (side === DoubleSide ? 'double' : side === BackSide ? 'back' : 'front');
const stateOf = material => ({
    color: material.color ? `#${material.color.getHexString()}` : '#ffffff',
    opacity: typeof material.opacity === 'number' ? material.opacity : 1,
    transparent: Boolean(material.transparent),
    roughness: typeof material.roughness === 'number' ? material.roughness : 0.65,
    metalness: typeof material.metalness === 'number' ? material.metalness : 0,
    wireframe: Boolean(material.wireframe),
    side: sideName(material.side),
    texture: material.map ? (material.userData.planet3dTextureName || '__original__') : '',
    repeatX: material.map ? material.map.repeat.x : 1,
    repeatY: material.map ? material.map.repeat.y : 1,
    offsetX: material.map ? material.map.offset.x : 0,
    offsetY: material.map ? material.map.offset.y : 0
});

export const listMaterialParts = object => slotsOf(object).map(slot => ({
    slotId: slot.slotId,
    name: `${slot.mesh.name || `网格 ${slot.meshIndex + 1}`} · ${slot.material.name || `材质 ${slot.materialIndex + 1}`}`,
    meshIndex: slot.meshIndex,
    materialIndex: slot.materialIndex,
    type: slot.material.type
}));

export const readMaterial = (object, part = '') => {
    const slots = selectSlots(object, part);
    const first = stateOf(slots[0].material);
    const serialized = JSON.stringify(first);
    return {...first, mixed: slots.some(slot => JSON.stringify(stateOf(slot.material)) !== serialized)};
};

const numeric = (value, min, max, label) => {
    const number = Number(value);
    if (!Number.isFinite(number)) throw new Error(`${label}必须为有限数值`);
    return Math.max(min, Math.min(max, number));
};
const patchFor = state => {
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('材质参数无效');
    const patch = {};
    if (own(state, 'color')) {
        const value = state.color;
        if (!(typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffff) &&
            !(typeof value === 'string' && /^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(value))) {
            throw new Error('材质颜色应为十六进制颜色');
        }
        patch.color = new Color(value);
    }
    for (const key of ['opacity', 'roughness', 'metalness']) {
        if (own(state, key)) patch[key] = numeric(state[key], 0, 1, key);
    }
    for (const key of ['transparent', 'wireframe']) {
        if (own(state, key)) {
            if (typeof state[key] !== 'boolean') throw new Error(`${key}必须为开关值`);
            patch[key] = state[key];
        }
    }
    if (own(state, 'opacity') && !own(state, 'transparent') && patch.opacity < 1) patch.transparent = true;
    if (own(state, 'side')) {
        const sides = {front: FrontSide, back: BackSide, double: DoubleSide};
        if (!own(sides, state.side)) throw new Error('请选择正面、背面或双面材质');
        patch.side = sides[state.side];
    }
    if (own(state, 'texture')) {
        if (typeof state.texture !== 'string' || state.texture.length > 128) throw new Error('贴图名称无效');
        patch.texture = state.texture;
    }
    for (const key of ['repeatX', 'repeatY', 'offsetX', 'offsetY']) {
        if (own(state, key)) patch[key] = numeric(state[key], -1000, 1000, key);
    }
    return patch;
};

const cloneAsStandard = source => {
    const material = new MeshStandardMaterial();
    // Keep shared values within this Object. Textures are only copied when their
    // UV transform changes; changing color/roughness never strips an imported map.
    const fields = ['name', 'color', 'emissive', 'emissiveIntensity', 'opacity', 'transparent', 'side',
        'alphaTest', 'depthTest', 'depthWrite', 'vertexColors', 'flatShading', 'wireframe',
        'wireframeLinewidth', 'toneMapped', 'visible', 'map', 'alphaMap', 'aoMap', 'aoMapIntensity',
        'lightMap', 'lightMapIntensity', 'emissiveMap', 'bumpMap', 'bumpScale', 'normalMap', 'normalMapType',
        'normalScale', 'displacementMap', 'displacementScale', 'displacementBias', 'envMap', 'envMapIntensity'];
    for (const key of fields) {
        const value = source[key];
        if (typeof value === 'undefined') continue;
        material[key] = value && value.clone && !value.isTexture ? value.clone() : value;
    }
    material.userData = {...source.userData};
    return material;
};
const materialClone = (material, patch) => (
    ((own(patch, 'roughness') || own(patch, 'metalness')) && !material.isMeshStandardMaterial) ?
        cloneAsStandard(material) : material.clone()
);
const needsUVChange = (map, patch) => map && (
    (own(patch, 'repeatX') && patch.repeatX !== map.repeat.x) ||
    (own(patch, 'repeatY') && patch.repeatY !== map.repeat.y) ||
    (own(patch, 'offsetX') && patch.offsetX !== map.offset.x) ||
    (own(patch, 'offsetY') && patch.offsetY !== map.offset.y)
);

// The caller owns each Object's images independently (cloneModel does this for
// imported models and material previews). Supplying a Texture transfers its image
// to this Object on success. Do not close that input image after this call.
export const applyMaterial = (object, part = '', state = {}, texture) => {
    const selected = selectSlots(object, part);
    const patch = patchFor(state);
    if (texture && !texture.isTexture) throw new Error('贴图尚未完成解析');
    if (texture && (patch.texture === '' || patch.texture === '__original__')) {
        throw new Error('应用新贴图时请指定贴图名称');
    }
    if (typeof texture === 'undefined' && patch.texture && patch.texture !== '__original__' &&
        selected.some(slot => !slot.material.map || slot.material.userData.planet3dTextureName !== patch.texture)) {
        throw new Error(`请先载入贴图「${patch.texture}」`);
    }
    const previousMaterials = new Set(selected.map(slot => slot.material));
    const previousTextures = new Set();
    for (const material of previousMaterials) {
        for (const oldTexture of texturesOf(material)) previousTextures.add(oldTexture);
    }
    const replacements = [];
    for (const slot of selected) {
        const material = materialClone(slot.material, patch);
        for (const key of ['opacity', 'transparent', 'roughness', 'metalness', 'wireframe', 'side']) {
            if (own(patch, key)) material[key] = patch[key];
        }
        if (patch.color && material.color) material.color.copy(patch.color);
        if (texture) {
            material.map = texture.clone();
            material.map.needsUpdate = true;
            material.userData.planet3dTextureName = patch.texture || texture.name || '贴图';
        } else if (texture === null || patch.texture === '') {
            material.map = null;
            delete material.userData.planet3dTextureName;
        }
        if (needsUVChange(material.map, patch)) {
            if (!texture) material.map = material.map.clone();
            if (own(patch, 'repeatX')) material.map.repeat.x = patch.repeatX;
            if (own(patch, 'repeatY')) material.map.repeat.y = patch.repeatY;
            if (own(patch, 'offsetX')) material.map.offset.x = patch.offsetX;
            if (own(patch, 'offsetY')) material.map.offset.y = patch.offsetY;
            material.map.wrapS = RepeatWrapping;
            material.map.wrapT = RepeatWrapping;
            material.map.matrixAutoUpdate = true;
            material.map.needsUpdate = true;
        }
        material.needsUpdate = true;
        replacements.push({slot, material});
    }
    for (const {slot, material} of replacements) {
        if (Array.isArray(slot.mesh.material)) {
            const materials = slot.mesh.material.slice();
            materials[slot.materialIndex] = material;
            slot.mesh.material = materials;
        } else slot.mesh.material = material;
    }
    const usedMaterials = new Set();
    for (const root of modelResourceRoots(object)) {
        root.traverse(node => {
            const materials = Array.isArray(node.material) ? node.material : [node.material];
            for (const material of materials) if (material) usedMaterials.add(material);
        });
    }
    const usedTextures = new Set();
    const usedImages = new Set();
    for (const material of usedMaterials) {
        for (const current of texturesOf(material)) {
            usedTextures.add(current);
            if (current.source && current.source.data) usedImages.add(current.source.data);
        }
    }
    for (const material of previousMaterials) if (!usedMaterials.has(material)) material.dispose();
    const closed = new Set();
    for (const oldTexture of previousTextures) {
        if (usedTextures.has(oldTexture)) continue;
        oldTexture.dispose();
        const image = oldTexture.source && oldTexture.source.data;
        if (image && typeof image.close === 'function' && !usedImages.has(image) && !closed.has(image)) {
            closed.add(image);
            image.close();
        }
    }
    if (texture && !previousTextures.has(texture)) texture.dispose();
    return replacements.length;
};
