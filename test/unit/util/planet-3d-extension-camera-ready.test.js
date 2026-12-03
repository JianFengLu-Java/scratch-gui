import EventEmitter from 'events';
import {PerspectiveCamera} from 'three';
import {Planet3DExtension} from '../../../src/lib/planet-3d-extension';
import Planet3DCamera from '../../../src/lib/planet-3d-camera';

class CameraScene {
    constructor () {
        this.camera = new PerspectiveCamera(45, 4 / 3, 0.1, 100000);
        this.camera.position.set(0, 0, 100);
        this.camera.lookAt(0, 0, 0);
        this.cameraControl = new Planet3DCamera(this.camera, {invalidate: jest.fn()});
        this.dispose = jest.fn(() => {
            this.disposed = true;
            this.cameraControl.dispose();
        });
    }
    moveCamera (direction, distance) {
        return this.cameraControl.move(direction, distance);
    }
    rotateCamera (yaw, pitch) {
        return this.cameraControl.rotate(yaw, pitch);
    }
    orbitCamera (yaw, pitch) {
        return this.cameraControl.orbit(yaw, pitch);
    }
    setCamera (x, y, z) {
        return this.cameraControl.setPosition(x, y, z);
    }
}
const deferred = () => {
    let resolve;
    const promise = new Promise(done => {
        resolve = done;
    });
    return {promise, resolve};
};
const commands = [
    ['moveCamera', {DIRECTION: 'forward', DISTANCE: '5'}, scene => {
        expect(scene.camera.position.toArray()).toEqual([0, 0, 95]);
        expect(scene.cameraControl.target.toArray()).toEqual([0, 0, -5]);
    }],
    ['rotateCamera', {YAW: '15', PITCH: '10'}, scene => {
        expect(scene.camera.position.toArray()).toEqual([0, 0, 100]);
        expect(scene.cameraControl.getAngles().yaw).toBeCloseTo(15);
        expect(scene.cameraControl.getAngles().pitch).toBeCloseTo(10);
        expect(scene.cameraControl.target.x).not.toBe(0);
    }],
    ['orbitCamera', {YAW: '20', PITCH: '10'}, scene => {
        expect(scene.camera.position.x).toBeCloseTo(33.6824089);
        expect(scene.camera.position.y).toBeCloseTo(17.3648178);
        expect(scene.camera.position.distanceTo(scene.cameraControl.target)).toBeCloseTo(100);
        expect(scene.cameraControl.target.toArray()).toEqual([0, 0, 0]);
    }]
];
const extensions = [];
const setup = () => {
    const loadScene = jest.fn(() => Promise.resolve({default: CameraScene}));
    const extension = new Planet3DExtension(new EventEmitter(), {loadScene});
    extensions.push(extension);
    return {extension, loadScene};
};
const expectSynchronous = value => expect(value && typeof value.then).not.toBe('function');
afterEach(() => {
    for (const extension of extensions.splice(0)) extension.reset();
});

test.each(commands)('%s on a ready scene returns no thenable and changes the real camera immediately',
    async (method, args, verify) => {
        const {extension, loadScene} = setup();
        await extension.createScene();
        const scene = extension.scene;
        const result = extension[method](args);
        expectSynchronous(result);
        verify(scene);
        expect(extension.result()).toBe('成功');
        expect(loadScene).toHaveBeenCalledTimes(1);
        expect(extension.scene).toBe(scene);
    });

test.each(commands)('%s still awaits lazy initialization when no ready scene exists', async (method, args, verify) => {
    const {extension, loadScene} = setup();
    const loading = deferred();
    loadScene.mockReturnValueOnce(loading.promise);
    const result = extension[method](args);
    expect(typeof result.then).toBe('function');
    expect(extension.scene).toBeNull();
    expect(loadScene).toHaveBeenCalledTimes(1);
    loading.resolve({default: CameraScene});
    await result;
    verify(extension.scene);
    expect(extension.result()).toBe('成功');
    expect(loadScene).toHaveBeenCalledTimes(1);
});

test.each(commands)('%s swallows synchronous camera errors and recovers the command result on the next operation',
    async (method, args, verify) => {
        const {extension, loadScene} = setup();
        await extension.createScene();
        const scene = extension.scene;
        const operation = jest.spyOn(scene, method).mockImplementationOnce(() => {
            throw new Error('camera operation rejected');
        });
        let result;
        expect(() => {
            result = extension[method](args);
        }).not.toThrow();
        expectSynchronous(result);
        expect(extension.result()).toBe('camera operation rejected');
        expect(scene.camera.position.toArray()).toEqual([0, 0, 100]);
        expectSynchronous(extension[method](args));
        verify(scene);
        expect(extension.result()).toBe('成功');
        expect(operation).toHaveBeenCalledTimes(2);
        expect(loadScene).toHaveBeenCalledTimes(1);
    });

test.each(commands)('%s after reset initializes a new scene and never operates on the disposed camera',
    async (method, args, verify) => {
        const {extension, loadScene} = setup();
        await extension.createScene();
        const previous = extension.scene;
        const previousOperation = jest.spyOn(previous, method);
        extension.reset();
        const loading = deferred();
        loadScene.mockReturnValueOnce(loading.promise);
        const result = extension[method](args);
        expect(typeof result.then).toBe('function');
        expect(previous.dispose).toHaveBeenCalledTimes(1);
        expect(previousOperation).not.toHaveBeenCalled();
        loading.resolve({default: CameraScene});
        await result;
        expect(extension.scene).not.toBe(previous);
        verify(extension.scene);
        expect(previousOperation).not.toHaveBeenCalled();
        expect(previous.camera.position.toArray()).toEqual([0, 0, 100]);
        expect(loadScene).toHaveBeenCalledTimes(2);
    });

test('consecutive WASD-style camera commands all finish in the same JavaScript turn without another scene load',
    async () => {
        const {extension, loadScene} = setup();
        await extension.createScene();
        for (const direction of ['forward', 'right', 'forward', 'left']) {
            expectSynchronous(extension.moveCamera({DIRECTION: direction, DISTANCE: 5}));
        }
        expect(extension.scene.camera.position.toArray()).toEqual([0, 0, 90]);
        expect(extension.scene.cameraControl.target.toArray()).toEqual([0, 0, -10]);
        expect(loadScene).toHaveBeenCalledTimes(1);
    });

test('ready-scene camera fast paths do not change the asynchronous contract of the other scene APIs', async () => {
    const {extension, loadScene} = setup();
    await extension.createScene();
    const pending = extension.setCamera({X: 10, Y: 20, Z: 30});
    expect(typeof pending.then).toBe('function');
    expect(extension.scene.camera.position.toArray()).toEqual([0, 0, 100]);
    await pending;
    expect(extension.scene.camera.position.toArray()).toEqual([10, 20, 30]);
    expect(loadScene).toHaveBeenCalledTimes(1);
});

test.each([false, true])('reset during a camera command preserves the cleanup result (throw=%s)', async shouldThrow => {
    const {extension} = setup();
    await extension.createScene();
    extension.scene.moveCamera = () => {
        extension.reset();
        if (shouldThrow) throw new Error('old camera error');
    };
    expectSynchronous(extension.moveCamera({DIRECTION: 'forward', DISTANCE: 5}));
    expect(extension.scene).toBeNull();
    expect(extension.result()).toBe('3D 场景已清理');
});
