import {
    Bone, Box3, BoxGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial,
    PlaneGeometry, Skeleton, SkinnedMesh, Texture, Uint16BufferAttribute, Vector3
} from 'three';
import {
    cloneModel, setObjectDimensions, centerPivot, listParts, findPart, setPartVisible
} from '../../../src/lib/planet-3d-object-edit';
import {disposeModel} from '../../../src/lib/planet-3d-model-utils';

const originalBitmap = global.createImageBitmap;
afterEach(() => {
    global.createImageBitmap = originalBitmap;
    jest.restoreAllMocks();
});
const expectSameBounds = (first, second) => {
    for (const vector of ['min', 'max']) for (const axis of ['x', 'y', 'z']) {
        expect(first[vector][axis]).toBeCloseTo(second[vector][axis], 7);
    }
};

test('deep clone owns geometry, materials, Texture Sources and copied ImageBitmaps', async () => {
    const image = {width: 2, height: 2, close: jest.fn()};
    const copiedImage = {width: 2, height: 2, close: jest.fn()};
    global.createImageBitmap = jest.fn(async () => copiedImage);
    const map = new Texture(image), normalMap = new Texture(image);
    const material = new MeshStandardMaterial({map, normalMap});
    const geometry = new BoxGeometry();
    const root = new Group(); root.add(new Mesh(geometry, material), new Mesh(geometry, material));
    const cloned = await cloneModel(root);
    const first = cloned.children[0], second = cloned.children[1];
    expect(first.geometry).not.toBe(geometry);
    expect(first.geometry).toBe(second.geometry);
    expect(first.material).not.toBe(material);
    expect(first.material).toBe(second.material);
    expect(first.material.map).not.toBe(map);
    expect(first.material.map.source).not.toBe(map.source);
    expect(first.material.map.source.data).toBe(copiedImage);
    expect(first.material.normalMap.source.data).toBe(copiedImage);
    expect(global.createImageBitmap).toHaveBeenCalledTimes(1);
    first.material.color.setHex(0xff0000);
    expect(material.color.getHex()).not.toBe(0xff0000);
    first.geometry.getAttribute('position').setX(0, 123);
    expect(geometry.getAttribute('position').getX(0)).not.toBe(123);
    disposeModel(cloned);
    expect(copiedImage.close).toHaveBeenCalledTimes(1);
    expect(image.close).not.toHaveBeenCalled();
    disposeModel(root);
    expect(image.close).toHaveBeenCalledTimes(1);
});

test('cloning a real SkinnedMesh creates independent skeleton bones and geometry', async () => {
    const geometry = new BoxGeometry();
    const count = geometry.getAttribute('position').count;
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute(new Uint16Array(count * 4), 4));
    const weights = new Float32Array(count * 4);
    for (let index = 0; index < count; index++) weights[index * 4] = 1;
    geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
    const bone = new Bone(), tip = new Bone(); bone.add(tip); tip.position.y = 1;
    const mesh = new SkinnedMesh(geometry, new MeshStandardMaterial());
    mesh.add(bone); mesh.bind(new Skeleton([bone, tip]));
    const root = new Group(); root.add(mesh);
    const cloned = await cloneModel(root), copy = cloned.children[0];
    expect(copy.isSkinnedMesh).toBe(true);
    expect(copy.skeleton).not.toBe(mesh.skeleton);
    expect(copy.skeleton.bones[0]).not.toBe(bone);
    copy.skeleton.bones[1].position.y = 20;
    expect(tip.position.y).toBe(1);
    expect(copy.geometry).not.toBe(geometry);
    disposeModel(cloned); disposeModel(root);
});

test('target dimensions use model-local axes despite rotation, parent scale and zero current scale', () => {
    const root = new Group(), parent = new Group();
    root.add(new Mesh(new BoxGeometry(2, 4, 6), new MeshStandardMaterial()));
    root.rotation.y = Math.PI / 2; root.scale.set(2, 3, 4);
    parent.scale.set(7, 7, 7); parent.add(root);
    expect(setObjectDimensions(root, 20, 40, 0)).toEqual([20, 40, 24]);
    expect(root.scale.toArray()).toEqual([10, 10, 4]);
    root.scale.x = 0;
    expect(setObjectDimensions(root, 8, 0, 0)).toEqual([8, 40, 24]);
    expect(root.scale.x).toBe(4);
    disposeModel(root);
});

test('dimension validation is atomic and flat geometry can preserve its zero axis', () => {
    const plane = new Mesh(new PlaneGeometry(2, 4), new MeshStandardMaterial());
    expect(() => setObjectDimensions(plane, 4, 8, 5)).toThrow('平面');
    expect(plane.scale.toArray()).toEqual([1, 1, 1]);
    expect(setObjectDimensions(plane, 4, 8, 0)).toEqual([4, 8, 0]);
    expect(() => setObjectDimensions(plane, -1, 4, 0)).toThrow('尺寸');
    disposeModel(plane);
});

test('centering a Group pivot keeps world-space bounds and moves its origin to the geometry center', () => {
    const parent = new Group(), root = new Group();
    const child = new Mesh(new BoxGeometry(2, 4, 6), new MeshStandardMaterial());
    child.position.set(10, 5, -2); root.add(child);
    root.position.set(40, 10, 30); root.rotation.set(0.2, 0.4, -0.1); root.scale.set(2, 3, 4);
    parent.rotation.set(0.1, 0.3, 0.2); parent.scale.set(3, 2, 1); parent.add(root);
    parent.updateMatrixWorld(true);
    const before = new Box3().setFromObject(root), oldPosition = root.position.clone();
    centerPivot(root);
    expectSameBounds(before, new Box3().setFromObject(root));
    expect(root.position.equals(oldPosition)).toBe(false);
    expect(child.position.toArray()).toEqual([0, 0, 0]);
    const current = root.position.clone(); centerPivot(root);
    expect(root.position.equals(current)).toBe(true);
    disposeModel(root);
});

test('centering an offset primitive keeps its rendered world geometry unchanged', () => {
    const geometry = new BoxGeometry(2, 4, 6); geometry.translate(3, 4, 5);
    const mesh = new Mesh(geometry, new MeshStandardMaterial());
    mesh.position.set(10, 20, 30); mesh.rotation.y = 0.5; mesh.scale.set(2, 3, 4);
    const before = new Box3().setFromObject(mesh);
    centerPivot(mesh);
    expectSameBounds(before, new Box3().setFromObject(mesh));
    geometry.computeBoundingBox();
    expect(geometry.boundingBox.getCenter(new Vector3()).length()).toBeCloseTo(0);
    disposeModel(mesh);
});

test('parts expose stable numeric IDs and reject ambiguous names without hiding unrelated parts', () => {
    const root = new Group();
    const first = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
    const second = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
    first.name = second.name = '面板'; root.add(first, second);
    const list = listParts(root);
    expect(list.map(part => part.id)).toEqual(['part:0', 'part:1']);
    expect(JSON.parse(JSON.stringify(list))[0]).toMatchObject({name: '面板', type: 'mesh', visible: true});
    expect(() => findPart(root, '面板')).toThrow('同名');
    expect(findPart(root, 'part:1')).toBe(second);
    setPartVisible(root, 'part:1', false);
    expect(first.visible).toBe(true); expect(second.visible).toBe(false);
    expect(() => findPart(root, 'part:999')).toThrow('找不到');
    disposeModel(root);
});

test('a bitmap copy failure never disposes the source model or closes its image', async () => {
    const image = {width: 2, height: 2, close: jest.fn()};
    global.createImageBitmap = jest.fn(async () => { throw new Error('copy failed'); });
    const geometry = new BoxGeometry(), texture = new Texture(image);
    const material = new MeshStandardMaterial({map: texture});
    const mesh = new Mesh(geometry, material);
    const geometryDispose = jest.spyOn(geometry, 'dispose'), textureDispose = jest.spyOn(texture, 'dispose');
    await expect(cloneModel(mesh)).rejects.toThrow('copy failed');
    expect(geometryDispose).not.toHaveBeenCalled(); expect(textureDispose).not.toHaveBeenCalled();
    expect(image.close).not.toHaveBeenCalled();
    disposeModel(mesh);
});
