import {
    Group, Mesh, BoxGeometry, MeshBasicMaterial, MeshPhongMaterial, MeshStandardMaterial,
    MeshPhysicalMaterial, Texture, DoubleSide, BackSide, RepeatWrapping
} from 'three';
import {applyMaterial, readMaterial, listMaterialParts} from '../../../src/lib/planet-3d-materials';
import {disposeModel, registerModelResources} from '../../../src/lib/planet-3d-model-utils';

const image = () => ({width: 2, height: 2, close: jest.fn()});
const meshFor = material => new Mesh(new BoxGeometry(), material);

test('parts identify each mesh/material slot and mixed reads stay JSON serializable', () => {
    const root = new Group();
    const first = new MeshStandardMaterial({color: 0xff0000, roughness: 0.2, side: DoubleSide});
    first.name = '红色';
    const second = new MeshBasicMaterial({color: 0x00ff00});
    const mesh = meshFor([first, second]);
    mesh.name = '面板';
    root.add(mesh, meshFor(first));
    expect(listMaterialParts(root).map(part => part.slotId)).toEqual(['0:0', '0:1', '1:0']);
    expect(listMaterialParts(root)[0].name).toBe('面板 · 红色');
    expect(readMaterial(root).mixed).toBe(true);
    expect(readMaterial(root, '0:0')).toMatchObject({color: '#ff0000',
        roughness: 0.2,
        side: 'double',
        texture: '',
        mixed: false});
    expect(() => JSON.stringify(readMaterial(root))).not.toThrow();
    disposeModel(root);
});

test('editing one shared slot clones its material while preserving other slots and imported maps', () => {
    const root = new Group();
    const pixels = image();
    const map = new Texture(pixels);
    const material = new MeshPhongMaterial({color: 0xffffff, map});
    const dispose = jest.spyOn(material, 'dispose');
    const mapDispose = jest.spyOn(map, 'dispose');
    const first = meshFor(material);
    const second = meshFor(material);
    root.add(first, second);
    expect(readMaterial(root, '0:0').texture).toBe('__original__');
    expect(applyMaterial(root, '0:0', {color: '#ff0000', roughness: 0.3, metalness: 0.8})).toBe(1);
    expect(first.material.isMeshStandardMaterial).toBe(true);
    expect(first.material.map).toBe(map);
    expect(first.material.color.getHex()).toBe(0xff0000);
    expect(second.material).toBe(material);
    expect(second.material.color.getHex()).toBe(0xffffff);
    expect(dispose).not.toHaveBeenCalled();
    expect(mapDispose).not.toHaveBeenCalled();
    expect(pixels.close).not.toHaveBeenCalled();
    disposeModel(root);
    expect(pixels.close).toHaveBeenCalledTimes(1);
});

test('ordinary color changes keep Basic/Physical capabilities and do not strip original textures', () => {
    const pixels = image();
    const basic = meshFor(new MeshBasicMaterial({map: new Texture(pixels)}));
    const original = basic.material;
    const dispose = jest.spyOn(original, 'dispose');
    applyMaterial(basic, '', {color: '#123456',
        opacity: 0.5,
        wireframe: true,
        side: 'back',
        texture: '__original__'});
    expect(basic.material.isMeshBasicMaterial).toBe(true);
    expect(basic.material.map).toBe(original.map);
    expect(basic.material.opacity).toBe(0.5);
    expect(basic.material.transparent).toBe(true);
    expect(basic.material.side).toBe(BackSide);
    expect(basic.material.wireframe).toBe(true);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(pixels.close).not.toHaveBeenCalled();
    const physical = meshFor(new MeshPhysicalMaterial({clearcoat: 0.9, roughness: 0.7}));
    applyMaterial(physical, '', {roughness: 0.1, metalness: 0.4});
    expect(physical.material.isMeshPhysicalMaterial).toBe(true);
    expect(physical.material.clearcoat).toBe(0.9);
    disposeModel(basic);
    disposeModel(physical);
});

test('new input textures transfer image ownership to independent slot maps and release previous images once', () => {
    const root = new Group();
    const oldPixels = image();
    const oldMap = new Texture(oldPixels);
    const shared = new MeshStandardMaterial({map: oldMap});
    const first = meshFor(shared);
    const second = meshFor(shared);
    root.add(first, second);
    const oldDispose = jest.spyOn(oldMap, 'dispose');
    const pixels = image();
    const incoming = new Texture(pixels);
    const incomingDispose = jest.spyOn(incoming, 'dispose');
    expect(applyMaterial(root, '', {texture: '木纹', repeatX: 2, offsetY: 0.3}, incoming)).toBe(2);
    expect(first.material.map).not.toBe(second.material.map);
    expect(first.material.map.source.data).toBe(pixels);
    expect(second.material.map.source.data).toBe(pixels);
    expect(first.material.map.repeat.x).toBe(2);
    expect(first.material.map.wrapS).toBe(RepeatWrapping);
    expect(readMaterial(root, '0:0').texture).toBe('木纹');
    expect(oldDispose).toHaveBeenCalledTimes(1);
    expect(oldPixels.close).toHaveBeenCalledTimes(1);
    expect(incomingDispose).toHaveBeenCalledTimes(1);
    expect(pixels.close).not.toHaveBeenCalled();
    applyMaterial(root, '0:0', {roughness: 0.2, texture: '木纹'});
    expect(readMaterial(root, '0:0').texture).toBe('木纹');
    disposeModel(root);
    expect(pixels.close).toHaveBeenCalledTimes(1);
});

test('UV editing isolates selected slot transforms without closing a shared image', () => {
    const root = new Group();
    const pixels = image();
    const map = new Texture(pixels);
    const shared = new MeshStandardMaterial({map});
    const first = meshFor(shared);
    const second = meshFor(shared);
    root.add(first, second);
    applyMaterial(root, '0:0', {repeatX: 3, offsetY: 0.25});
    expect(first.material.map).not.toBe(map);
    expect(first.material.map.repeat.x).toBe(3);
    expect(second.material.map.repeat.x).toBe(1);
    const previous = first.material.map;
    const dispose = jest.spyOn(previous, 'dispose');
    applyMaterial(root, '0:0', {repeatY: 2});
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(pixels.close).not.toHaveBeenCalled();
    applyMaterial(root, '0:0', {texture: ''});
    expect(first.material.map).toBeNull();
    expect(second.material.map).toBe(map);
    expect(pixels.close).not.toHaveBeenCalled();
    applyMaterial(root, '1:0', {texture: ''});
    expect(pixels.close).toHaveBeenCalledTimes(1);
    disposeModel(root);
    expect(pixels.close).toHaveBeenCalledTimes(1);
});

test('hidden glTF resource scenes keep shared maps alive until the complete model is disposed', () => {
    const pixels = image();
    const map = new Texture(pixels);
    const original = new MeshStandardMaterial({map});
    const root = meshFor(original);
    const extra = meshFor(original);
    registerModelResources(root, [extra]);
    const materialDispose = jest.spyOn(original, 'dispose');
    const textureDispose = jest.spyOn(map, 'dispose');
    applyMaterial(root, '', {texture: ''});
    expect(materialDispose).not.toHaveBeenCalled();
    expect(textureDispose).not.toHaveBeenCalled();
    expect(pixels.close).not.toHaveBeenCalled();
    disposeModel(root);
    expect(pixels.close).toHaveBeenCalledTimes(1);
});

test('invalid edits are atomic and do not consume caller-owned textures', () => {
    const mesh = meshFor(new MeshStandardMaterial());
    const original = mesh.material;
    const pixels = image();
    const texture = new Texture(pixels);
    const dispose = jest.spyOn(texture, 'dispose');
    expect(() => applyMaterial(mesh, '99:0', {texture: '图'}, texture)).toThrow('材质部件');
    expect(() => applyMaterial(mesh, '', {roughness: Infinity})).toThrow('有限数值');
    expect(() => applyMaterial(mesh, '', {color: 'oops'})).toThrow('颜色');
    expect(() => applyMaterial(mesh, '', {texture: 'missing'})).toThrow('载入');
    expect(mesh.material).toBe(original);
    expect(dispose).not.toHaveBeenCalled();
    expect(pixels.close).not.toHaveBeenCalled();
    disposeModel(mesh);
    texture.dispose();
    pixels.close();
});
