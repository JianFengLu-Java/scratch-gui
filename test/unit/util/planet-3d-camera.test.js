import {Box3, BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Vector3} from 'three';
import Planet3DCamera from '../../../src/lib/planet-3d-camera';

const node = () => {
    const listeners = new Map();
    const captures = new Set();
    const attributes = new Map();
    return {
        style: {cursor: 'crosshair', touchAction: 'auto'},
        listeners,
        addEventListener: (type, listener) => listeners.set(type, listener),
        removeEventListener: (type, listener) => {
            if (listeners.get(type) === listener) listeners.delete(type);
        },
        setAttribute: (key, value) => attributes.set(key, String(value)),
        getAttribute: key => attributes.has(key) ? attributes.get(key) : null,
        removeAttribute: key => attributes.delete(key),
        getBoundingClientRect: () => ({width: 800, height: 400}),
        setPointerCapture: id => captures.add(id),
        hasPointerCapture: id => captures.has(id),
        releasePointerCapture: id => captures.delete(id),
        dispatch: (type, values = {}) => {
            const event = {button: 0, pointerId: 1, isPrimary: true, clientX: 0, clientY: 0,
                deltaY: 0, deltaMode: 0, preventDefault: jest.fn(), stopImmediatePropagation: jest.fn(),
                ...values};
            if (listeners.has(type)) listeners.get(type)(event);
            return event;
        }
    };
};

const setup = () => {
    const camera = new PerspectiveCamera(45, 2, 0.1, 100000);
    camera.position.set(0, 0, 100);
    camera.lookAt(0, 0, 0);
    const element = node();
    const view = node();
    element.ownerDocument = {defaultView: view};
    const invalidate = jest.fn();
    const controls = new Planet3DCamera(camera, {getElement: () => element, invalidate});
    return {camera, controls, invalidate, element, view};
};

const closeVector = (vector, expected) => {
    vector.toArray().forEach((value, index) => expect(value).toBeCloseTo(expected[index], 6));
};

test('camera movement follows the current view basis and preserves the focus distance', () => {
    const {camera, controls} = setup();
    controls.move('forward', 10);
    closeVector(camera.position, [0, 0, 90]);
    closeVector(controls.target, [0, 0, -10]);
    controls.move('backward', 10);
    controls.move('right', 25);
    controls.move('up', 10);
    closeVector(camera.position, [25, 10, 100]);
    controls.move('left', 25);
    controls.move('down', 10);
    closeVector(camera.position, [0, 0, 100]);
    controls.rotate(90, 0);
    controls.move('forward', 10);
    closeVector(camera.position, [10, 0, 100]);
    expect(camera.position.distanceTo(controls.target)).toBeCloseTo(100);
    expect(() => controls.move('unknown', 10)).toThrow('请选择');
    controls.dispose();
});

test('look rotation uses degrees, preserves position and cannot turn upside down', () => {
    const {camera, controls} = setup();
    controls.rotate(90, 30);
    closeVector(camera.position, [0, 0, 100]);
    const direction = camera.getWorldDirection(new Vector3());
    expect(direction.x).toBeCloseTo(Math.cos(Math.PI / 6));
    expect(direction.y).toBeCloseTo(0.5);
    controls.rotate(0, 1000);
    expect(camera.getWorldDirection(new Vector3()).y).toBeCloseTo(Math.sin(89 * Math.PI / 180));
    controls.rotate(0, -1000);
    expect(camera.getWorldDirection(new Vector3()).y).toBeCloseTo(-Math.sin(89 * Math.PI / 180));
    controls.rotate(Infinity, NaN);
    expect(camera.quaternion.toArray().every(Number.isFinite)).toBe(true);
    controls.dispose();
});

test('orbit keeps its center and radius while clamping poles and handling a coincident target', () => {
    const {camera, controls} = setup();
    controls.orbit(90, 0);
    closeVector(camera.position, [100, 0, 0]);
    closeVector(controls.target, [0, 0, 0]);
    closeVector(camera.getWorldDirection(new Vector3()), [-1, 0, 0]);
    controls.orbit(0, 1000);
    expect(camera.position.distanceTo(controls.target)).toBeCloseTo(100);
    expect(camera.position.y).toBeGreaterThan(99);
    expect(camera.position.x).toBeGreaterThan(0);
    controls.setTarget(camera.position.x, camera.position.y, camera.position.z);
    expect(camera.position.distanceTo(controls.target)).toBeCloseTo(1);
    controls.orbit(30, -10);
    expect(camera.position.toArray().every(Number.isFinite)).toBe(true);
    controls.setPosition(30, 40, 50);
    closeVector(camera.position, [30, 40, 50]);
    controls.lookAt(0, 0, 0);
    closeVector(controls.target, [0, 0, 0]);
    closeVector(camera.getWorldDirection(new Vector3()), new Vector3(-30, -40, -50).normalize().toArray());
    controls.dispose();
});

test('mouse gestures are opt in, captured on the stage canvas and ignore additional pointers', () => {
    const {camera, controls, element} = setup();
    expect(element.listeners.size).toBe(0);
    const disabled = element.dispatch('pointerdown');
    expect(disabled.preventDefault).not.toHaveBeenCalled();
    controls.setMouseControl('orbit');
    expect(element.getAttribute('data-planet-3d-camera-mode')).toBe('orbit');
    expect(element.style.touchAction).toBe('none');
    expect(element.dispatch('mousedown').stopImmediatePropagation).toHaveBeenCalled();
    expect(element.dispatch('touchstart').stopImmediatePropagation).toHaveBeenCalled();
    const start = element.dispatch('pointerdown', {clientX: 100, clientY: 100});
    expect(start.preventDefault).toHaveBeenCalled();
    expect(element.hasPointerCapture(1)).toBe(true);
    expect(element.style.cursor).toBe('grabbing');
    element.dispatch('pointerdown', {pointerId: 2, isPrimary: false, clientX: 800});
    element.dispatch('pointermove', {pointerId: 2, clientX: 1000});
    closeVector(camera.position, [0, 0, 100]);
    element.dispatch('pointermove', {clientX: 200, clientY: 100});
    expect(camera.position.x).toBeLessThan(-1);
    expect(camera.position.distanceTo(controls.target)).toBeCloseTo(100);
    element.dispatch('pointerup');
    expect(element.hasPointerCapture(1)).toBe(false);
    expect(element.style.cursor).toBe('grab');
    controls.dispose();
});

test('right drag looks around, Shift drag pans, and wheel dollies around the selected center', () => {
    const {camera, controls, element} = setup();
    controls.setMouseControl('orbit');
    element.dispatch('pointerdown', {button: 2});
    element.dispatch('pointermove', {clientX: 100});
    element.dispatch('pointercancel');
    closeVector(camera.position, [0, 0, 100]);
    expect(camera.getWorldDirection(new Vector3()).x).toBeGreaterThan(0.5);
    const position = camera.position.clone();
    const target = controls.target.clone();
    element.dispatch('pointerdown', {shiftKey: true});
    element.dispatch('pointermove', {clientX: 50, clientY: 30});
    element.dispatch('pointerup');
    const delta = camera.position.clone().sub(position);
    expect(delta.length()).toBeGreaterThan(0);
    closeVector(controls.target.clone().sub(target), delta.toArray());
    const center = controls.target.clone();
    const before = camera.position.distanceTo(center);
    const wheel = element.dispatch('wheel', {deltaY: -100});
    expect(wheel.preventDefault).toHaveBeenCalled();
    expect(camera.position.distanceTo(center)).toBeLessThan(before);
    closeVector(controls.target, center.toArray());
    expect(element.dispatch('contextmenu').preventDefault).toHaveBeenCalled();
    controls.dispose();
});

test('look mode wheel moves along view direction, and mode changes cancel active gestures', () => {
    const {camera, controls, element} = setup();
    controls.setMouseControl('look');
    element.dispatch('pointerdown');
    element.dispatch('pointermove', {clientX: 50, clientY: 10});
    const direction = camera.getWorldDirection(new Vector3());
    const old = camera.position.clone();
    const oldTarget = controls.target.clone();
    element.dispatch('wheel', {deltaY: -3, deltaMode: 1});
    const delta = camera.position.clone().sub(old);
    expect(delta.clone().normalize().dot(direction)).toBeCloseTo(1);
    closeVector(controls.target.clone().sub(oldTarget), delta.toArray());
    controls.setMouseControl('off');
    expect(element.hasPointerCapture(1)).toBe(false);
    expect(element.listeners.size).toBe(0);
    expect(element.style.cursor).toBe('crosshair');
    expect(element.style.touchAction).toBe('auto');
    expect(element.getAttribute('title')).toBeNull();
    controls.dispose();
});

test('canvas replacement and disposal restore all event handlers, attributes and capture state', () => {
    const {controls, element, view} = setup();
    element.setAttribute('title', 'Original stage title');
    controls.setMouseControl('orbit');
    element.dispatch('pointerdown');
    view.dispatch('blur');
    expect(element.hasPointerCapture(1)).toBe(false);
    const replacement = node();
    replacement.ownerDocument = {defaultView: view};
    controls.getElement = () => replacement;
    controls.syncElement();
    expect(element.listeners.size).toBe(0);
    expect(element.style.cursor).toBe('crosshair');
    expect(element.getAttribute('title')).toBe('Original stage title');
    expect(replacement.listeners.size).toBe(9);
    replacement.dispatch('pointerdown');
    controls.dispose(); controls.dispose();
    expect(replacement.hasPointerCapture(1)).toBe(false);
    expect(replacement.listeners.size).toBe(0);
    expect(view.listeners.size).toBe(0);
    expect(replacement.getAttribute('data-planet-3d-camera-mode')).toBeNull();
    controls.setMouseControl('look'); controls.syncElement();
    expect(replacement.listeners.size).toBe(0);
});

test('absolute yaw, pitch and roll round trip and preserve the target distance during subsequent turns', () => {
    const {camera, controls} = setup();
    controls.setAngles(35, -20, 12);
    const angles = controls.getAngles();
    expect(angles.yaw).toBeCloseTo(35);
    expect(angles.pitch).toBeCloseTo(-20);
    expect(angles.roll).toBeCloseTo(12);
    closeVector(camera.position, [0, 0, 100]);
    expect(camera.position.distanceTo(controls.target)).toBeCloseTo(100);
    closeVector(controls.target.clone().sub(camera.position).normalize(),
        camera.getWorldDirection(new Vector3()).toArray());
    controls.rotate(10, 5);
    expect(controls.getAngles().yaw).toBeCloseTo(45);
    expect(controls.getAngles().pitch).toBeCloseTo(-15);
    expect(controls.getAngles().roll).toBeCloseTo(12);
    controls.setAngles(0, 900, 0);
    expect(controls.getAngles().pitch).toBeCloseTo(89);
    controls.dispose();
});

test('projection changes update the real projection matrix and reject invalid ranges atomically', () => {
    const {camera, controls, invalidate} = setup();
    const original = camera.projectionMatrix.clone();
    controls.setProjection(65, 0.5, 1000);
    expect(camera.fov).toBe(65);
    expect(camera.near).toBe(0.5);
    expect(camera.far).toBe(1000);
    expect(camera.projectionMatrix.equals(original)).toBe(false);
    expect(invalidate).toHaveBeenCalledTimes(1);
    for (const values of [[0, 0.5, 1000], [180, 0.5, 1000], [45, 0, 1000],
        [45, 2, 1], [45, 1, 1], [45, 1, 1e10], [NaN, 1, 1000]]) {
        expect(() => controls.setProjection(...values)).toThrow('相机视角');
        expect([camera.fov, camera.near, camera.far]).toEqual([65, 0.5, 1000]);
    }
    controls.dispose();
});

test('reset restores the initial view and projection while retaining the selected mouse mode', () => {
    const {camera, controls, element} = setup();
    controls.setMouseControl('look');
    element.dispatch('pointerdown');
    controls.setAngles(35, -20, 12);
    controls.setProjection(65, 0.5, 1000);
    camera.zoom = 2;
    controls.reset();
    closeVector(camera.position, [300, 220, 420]);
    closeVector(controls.target, [0, 0, 0]);
    closeVector(camera.getWorldDirection(new Vector3()), new Vector3(-300, -220, -420).normalize().toArray());
    expect([camera.fov, camera.near, camera.far, camera.zoom, camera.aspect]).toEqual([45, 0.1, 100000, 1, 2]);
    expect(controls.mode).toBe('look');
    expect(element.listeners.size).toBe(9);
    expect(element.hasPointerCapture(1)).toBe(false);
    controls.dispose();
});

test.each([0.5, 2])('focus frames transformed nested meshes in both axes (aspect %s)', aspect => {
    const {camera, controls} = setup();
    camera.aspect = aspect;
    controls.setProjection(45, 1000, 1001);
    controls.setAngles(38, -18, 14);
    const orientation = camera.quaternion.clone();
    const parent = new Group();
    parent.position.set(80, 10, -40);
    parent.rotation.y = 0.7;
    const object = new Group();
    object.scale.set(3, 2, 4);
    object.position.set(10, 20, 30);
    const mesh = new Mesh(new BoxGeometry(20, 40, 60), new MeshBasicMaterial());
    object.add(mesh);
    parent.add(object);
    const info = controls.focusObject(object, 1.3);
    const bounds = new Box3().setFromObject(object, true);
    closeVector(controls.target, bounds.getCenter(new Vector3()).toArray());
    expect(camera.quaternion.angleTo(orientation)).toBeCloseTo(0);
    expect(camera.position.distanceTo(controls.target)).toBeCloseTo(info.distance);
    expect(camera.near).toBeLessThan(1000);
    camera.updateMatrixWorld(true);
    for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) {
        for (const z of [bounds.min.z, bounds.max.z]) {
            const projected = new Vector3(x, y, z).project(camera);
            expect(Math.abs(projected.x)).toBeLessThan(1);
            expect(Math.abs(projected.y)).toBeLessThan(1);
            expect(projected.z).toBeGreaterThan(-1);
            expect(projected.z).toBeLessThan(1);
        }
    }
    mesh.geometry.dispose(); mesh.material.dispose();
    controls.dispose();
});

test('focus widens far clipping as needed and rejects empty, invalid or oversized objects', () => {
    const {camera, controls} = setup();
    controls.setProjection(45, 0.1, 100);
    const mesh = new Mesh(new BoxGeometry(2000, 3000, 4000), new MeshBasicMaterial());
    const info = controls.focusObject(mesh);
    expect(camera.far).toBeGreaterThan(100);
    expect(camera.far).toBeGreaterThan(info.distance + info.radius);
    expect(() => controls.focusObject(new Group())).toThrow('有效几何体');
    expect(() => controls.focusObject({})).toThrow('已经创建');
    expect(() => controls.focusObject(mesh, 0)).toThrow('留白');
    mesh.scale.setScalar(1e10);
    expect(() => controls.focusObject(mesh)).toThrow('取景范围');
    mesh.scale.x = NaN;
    expect(() => controls.focusObject(mesh)).toThrow('有效几何体');
    mesh.geometry.dispose(); mesh.material.dispose();
    controls.dispose();
});
