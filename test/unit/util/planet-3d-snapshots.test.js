import {
    ACESFilmicToneMapping, AmbientLight, Bone, BoxGeometry, Color, DirectionalLight, Float32BufferAttribute, Group,
    HemisphereLight, Mesh, MeshStandardMaterial, PerspectiveCamera, PointLight, Scene, Skeleton,
    SkinnedMesh, SpotLight, Texture, Uint16BufferAttribute, Vector4
} from 'three';
import Planet3DSnapshots from '../../../src/lib/planet-3d-snapshots';

const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
const blob = () => ({arrayBuffer: () => Promise.resolve(png.slice().buffer)});
const flush = async () => {
    for (let index = 0; index < 12; index++) await Promise.resolve();
};
const setup = (options = {}) => {
    const originalTarget = {old: true};
    const renderer = {
        target: originalTarget,
        face: 2,
        mip: 3,
        viewport: new Vector4(2, 3, 480, 360),
        scissor: new Vector4(4, 5, 200, 100),
        scissorTest: true,
        color: new Color(0x334455),
        alpha: 0.7,
        autoClear: false,
        autoClearColor: false,
        autoClearDepth: false,
        autoClearStencil: false,
        toneMapping: ACESFilmicToneMapping,
        toneMappingExposure: 1.3,
        outputColorSpace: 'test-space',
        xr: {enabled: true},
        shadowMap: {autoUpdate: false, needsUpdate: true},
        getRenderTarget () {
            return this.target;
        },
        getActiveCubeFace () {
            return this.face;
        },
        getActiveMipmapLevel () {
            return this.mip;
        },
        getViewport (vector) {
            return vector.copy(this.viewport);
        },
        getScissor (vector) {
            return vector.copy(this.scissor);
        },
        getScissorTest () {
            return this.scissorTest;
        },
        getClearColor (color) {
            return color.copy(this.color);
        },
        getClearAlpha () {
            return this.alpha;
        },
        setRenderTarget (target, face = 0, mip = 0) {
            this.target = target; this.face = face; this.mip = mip;
        },
        setViewport (x, y, width, height) {
            this.viewport = x && x.isVector4 ? x.clone() : new Vector4(x, y, width, height);
        },
        setScissor (vector) {
            this.scissor.copy(vector);
        },
        setScissorTest (value) {
            this.scissorTest = value;
        },
        setClearColor (color, alpha) {
            this.color.set(color); this.alpha = alpha;
        },
        clear: jest.fn(),
        render: jest.fn((scene, camera) => {
            scene.updateMatrixWorld(true); camera.updateMatrixWorld(true);
        }),
        readRenderTargetPixels: jest.fn((target, x, y, width, height, pixels) => {
            for (let row = 0; row < height; row++) pixels.fill(10 + row, row * width * 4, (row + 1) * width * 4);
        })
    };
    const scene = new Scene();
    scene.background = new Color(0x8899aa);
    scene.environment = new Texture();
    const source = new Group();
    source.name = '模型';
    source.add(new Mesh(new BoxGeometry(100, 50, 80), new MeshStandardMaterial({color: 0x3388cc})));
    const mesh = source.children[0];
    mesh.material.map = new Texture();
    scene.add(source, new HemisphereLight(0xffffff, 0x777777, 1.5));
    const camera = new PerspectiveCamera(45, 4 / 3, 0.1, 100000);
    camera.position.set(300, 220, 420);
    camera.lookAt(0, 0, 0);
    const light = new PointLight(0xff8844, 100000);
    light.position.set(0, 200, 200);
    const wrapper = {scene,
        camera,
        renderer,
        objects: new Map([['模型', source]]),
        lights: {get: jest.fn(() => light)},
        disposed: false};
    const targets = [];
    const createTarget = jest.fn((width, height, settings) => {
        const target = {width, height, settings, texture: new Texture(), dispose: jest.fn()};
        targets.push(target);
        return target;
    });
    const output = {render: jest.fn((active, display) => active.setRenderTarget(display)), dispose: jest.fn()};
    const canvases = [];
    const canvasFactory = jest.fn(() => {
        const context = {createImageData: (width, height) => ({data: new Uint8ClampedArray(width * height * 4)}),
            putImageData: jest.fn()};
        const canvas = {width: 0,
            height: 0,
            getContext: jest.fn(() => context),
            toBlob: jest.fn(callback => callback(blob())),
            context};
        canvases.push(canvas);
        return canvas;
    });
    const snapshots = new Planet3DSnapshots(wrapper,
        {createTarget, createOutputPass: () => output, canvasFactory, ...options});
    return {
        snapshots, wrapper, renderer, source, mesh, light, output, targets, canvases, canvasFactory, originalTarget
    };
};
const expectRestored = ({renderer, originalTarget}) => {
    expect(renderer.target).toBe(originalTarget);
    expect(renderer.face).toBe(2);
    expect(renderer.mip).toBe(3);
    expect(renderer.viewport.toArray()).toEqual([2, 3, 480, 360]);
    expect(renderer.scissor.toArray()).toEqual([4, 5, 200, 100]);
    expect(renderer.scissorTest).toBe(true);
    expect(renderer.color.getHex()).toBe(0x334455);
    expect(renderer.alpha).toBe(0.7);
    expect(renderer.autoClear).toBe(false);
    expect(renderer.autoClearColor).toBe(false);
    expect(renderer.autoClearDepth).toBe(false);
    expect(renderer.autoClearStencil).toBe(false);
    expect(renderer.toneMapping).toBe(ACESFilmicToneMapping);
    expect(renderer.toneMappingExposure).toBe(1.3);
    expect(renderer.outputColorSpace).toBe('test-space');
    expect(renderer.xr.enabled).toBe(true);
    expect(renderer.shadowMap).toEqual({autoUpdate: false, needsUpdate: true});
};

test('model snapshots fit an isolated visible copy while borrowing original mesh resources safely', async () => {
    const state = setup();
    const {source, mesh, wrapper, renderer, snapshots, targets, canvases, output} = state;
    source.visible = false;
    source.position.set(30, 20, 10);
    source.rotation.set(0.3, 0.5, 0.8);
    source.scale.set(2, 3, 1);
    const matrix = source.matrix.clone();
    const geometryDispose = jest.spyOn(mesh.geometry, 'dispose');
    const materialDispose = jest.spyOn(mesh.material, 'dispose');
    const textureDispose = jest.spyOn(mesh.material.map, 'dispose');
    const environmentDispose = jest.spyOn(wrapper.scene.environment, 'dispose');
    const result = await snapshots.capture('model', '模型');
    expect(result).toEqual({data: png, width: 160, height: 160});
    const [scene, camera] = renderer.render.mock.calls[0];
    const cloned = scene.children.find(child => child.name === '模型');
    expect(cloned).not.toBe(source);
    expect(cloned.visible).toBe(true);
    expect(cloned.children[0].geometry).toBe(mesh.geometry);
    expect(cloned.children[0].material).toBe(mesh.material);
    expect(scene.environment).toBe(wrapper.scene.environment);
    expect(camera.aspect).toBe(1);
    expect(camera.near).toBeGreaterThan(0);
    expect(camera.far).toBeGreaterThan(camera.near);
    expect(source.visible).toBe(false);
    expect(source.parent).toBe(wrapper.scene);
    expect(source.matrix.equals(matrix)).toBe(true);
    expect(source.position.toArray()).toEqual([30, 20, 10]);
    expect(targets.every(target => target.dispose.mock.calls.length === 1)).toBe(true);
    expect(output.render).toHaveBeenCalledWith(renderer, targets[1], targets[0]);
    expect(canvases[0].context.putImageData.mock.calls[0][0].data[0]).toBe(169);
    expect(canvases[0].width).toBe(1);
    expectRestored(state);
    snapshots.dispose();
    expect(geometryDispose).not.toHaveBeenCalled();
    expect(materialDispose).not.toHaveBeenCalled();
    expect(textureDispose).not.toHaveBeenCalled();
    expect(environmentDispose).not.toHaveBeenCalled();
    expect(output.dispose).toHaveBeenCalledTimes(1);
});

test.each(['scene', 'camera'])('%s snapshots preserve stage aspect, camera view, and all visible objects',
    async kind => {
        const state = setup();
        const {wrapper, renderer, snapshots} = state;
        const originalMatrix = wrapper.camera.matrix.clone();
        const result = await snapshots.capture(kind, '主视图');
        expect(result.width).toBe(160);
        expect(result.height).toBe(120);
        const [scene, camera] = renderer.render.mock.calls[0];
        expect(scene).not.toBe(wrapper.scene);
        expect(scene.children).toHaveLength(wrapper.scene.children.length);
        expect(scene.environment).toBe(wrapper.scene.environment);
        expect(camera).not.toBe(wrapper.camera);
        expect(camera.aspect).toBe(wrapper.camera.aspect);
        expect(camera.projectionMatrix.equals(wrapper.camera.projectionMatrix)).toBe(true);
        expect(wrapper.camera.matrix.equals(originalMatrix)).toBe(true);
        expectRestored(state);
        snapshots.dispose();
    });

test.each([
    [new PointLight(0xff8844, 100000), 'PointLightHelper'],
    [new DirectionalLight(0xff8844, 3), 'DirectionalLightHelper'],
    [new SpotLight(0xff8844, 100000), 'SpotLightHelper'],
    [new HemisphereLight(0xff8844, 0x334455, 1), 'HemisphereLightHelper'],
    [new AmbientLight(0xff8844, 1), null]
])('light snapshots use a real helper and lit sample without modifying the light', async (light, helperType) => {
    const state = setup();
    light.position.set(0, 200, 200);
    if (light.target) light.target.position.set(0, 0, 0);
    state.wrapper.lights.get.mockReturnValue(light);
    const originalMatrix = light.matrix.clone();
    const sourceDispose = light.dispose && jest.spyOn(light, 'dispose');
    await state.snapshots.capture('light', '灯');
    const scene = state.renderer.render.mock.calls[0][0];
    expect(scene.children.some(child => child.isMesh && child.material.isMeshStandardMaterial)).toBe(true);
    if (helperType) expect(scene.children.some(child => child.type === helperType)).toBe(true);
    expect(light.position.toArray()).toEqual([0, 200, 200]);
    expect(light.matrix.equals(originalMatrix)).toBe(true);
    if (sourceDispose) expect(sourceDispose).not.toHaveBeenCalled();
    expect(state.targets.every(target => target.dispose.mock.calls.length === 1)).toBe(true);
    expectRestored(state);
    state.snapshots.dispose();
});

test('render failures restore renderer state, release temporary targets, and allow the next queued capture',
    async () => {
        const state = setup();
        state.renderer.render.mockImplementationOnce(() => {
            throw new Error('render failed');
        });
        await expect(state.snapshots.capture('model', '模型')).rejects.toThrow('render failed');
        expectRestored(state);
        expect(state.targets.every(target => target.dispose.mock.calls.length === 1)).toBe(true);
        await expect(state.snapshots.capture('model', '模型')).resolves.toMatchObject({width: 160, height: 160});
        state.snapshots.dispose();
    });

test('queued captures are serialized through PNG encoding and a disposed manager drops late results', async () => {
    const state = setup();
    const callbacks = [];
    state.snapshots.canvasFactory = () => {
        const canvas = state.canvasFactory();
        canvas.toBlob = callback => callbacks.push(callback);
        return canvas;
    };
    const first = state.snapshots.capture('model', '模型');
    const second = state.snapshots.capture('camera', '主相机');
    await flush();
    expect(state.renderer.render).toHaveBeenCalledTimes(1);
    state.snapshots.dispose();
    await expect(first).rejects.toMatchObject({name: 'AbortError'});
    await expect(second).rejects.toMatchObject({name: 'AbortError'});
    callbacks[0](blob());
    expect(state.renderer.render).toHaveBeenCalledTimes(1);
    expect(state.targets.every(target => target.dispose.mock.calls.length === 1)).toBe(true);
});

test('aborted, missing, or invalid entities do not allocate GPU targets', async () => {
    const state = setup();
    const controller = new AbortController();
    controller.abort();
    await expect(state.snapshots.capture('model', '模型', {signal: controller.signal}))
        .rejects.toMatchObject({name: 'AbortError'});
    await expect(state.snapshots.capture('model', 'missing')).rejects.toThrow('找不到物体');
    await expect(state.snapshots.capture('invalid', '模型')).rejects.toThrow('快照类型');
    expect(state.targets).toHaveLength(0);
    state.snapshots.dispose();
});

test('AbortSignal cancels an in-flight PNG encoder promptly and does not poison the next capture', async () => {
    const state = setup();
    const controller = new AbortController();
    let finish;
    state.snapshots.canvasFactory = () => {
        const canvas = state.canvasFactory();
        canvas.toBlob = callback => {
            finish = callback;
        };
        return canvas;
    };
    const pending = state.snapshots.capture('model', '模型', {signal: controller.signal});
    await flush();
    controller.abort();
    await expect(pending).rejects.toMatchObject({name: 'AbortError'});
    expect(state.snapshots.cancellations.size).toBe(0);
    finish(blob());
    state.snapshots.canvasFactory = state.canvasFactory;
    await expect(state.snapshots.capture('model', '模型')).resolves.toMatchObject({width: 160, height: 160});
    state.snapshots.dispose();
});

test('PNG encoder failure leaves the renderer restored and no temporary render targets allocated', async () => {
    const state = setup();
    state.snapshots.canvasFactory = () => {
        const canvas = state.canvasFactory();
        canvas.toBlob = callback => callback(null);
        return canvas;
    };
    await expect(state.snapshots.capture('model', '模型')).rejects.toThrow('PNG 编码失败');
    expectRestored(state);
    expect(state.targets.every(target => target.dispose.mock.calls.length === 1)).toBe(true);
    expect(state.canvases[0].width).toBe(1);
    expect(state.snapshots.cancellations.size).toBe(0);
    state.snapshots.dispose();
});

test('skinned snapshot clones release their bone texture while preserving the original skeleton', async () => {
    const state = setup();
    const bone = new Bone();
    const mesh = new SkinnedMesh(new BoxGeometry(20, 20, 20), new MeshStandardMaterial());
    const count = mesh.geometry.attributes.position.count;
    mesh.geometry.setAttribute('skinIndex', new Uint16BufferAttribute(new Uint16Array(count * 4), 4));
    mesh.geometry.setAttribute('skinWeight', new Float32BufferAttribute(
        Float32Array.from({length: count * 4}, (value, index) => (index % 4 ? 0 : 1)), 4));
    mesh.add(bone);
    mesh.bind(new Skeleton([bone]));
    const root = new Group();
    root.add(mesh);
    state.wrapper.objects.set('骨架', root);
    const originalDispose = jest.spyOn(mesh.skeleton, 'dispose');
    let clonedDispose;
    state.renderer.render.mockImplementation(scene => {
        scene.traverse(node => {
            if (!node.isSkinnedMesh) return;
            node.skeleton.computeBoneTexture();
            clonedDispose = jest.spyOn(node.skeleton, 'dispose');
        });
    });
    await state.snapshots.capture('model', '骨架');
    expect(clonedDispose).toHaveBeenCalledTimes(1);
    expect(originalDispose).not.toHaveBeenCalled();
    state.snapshots.dispose();
});
