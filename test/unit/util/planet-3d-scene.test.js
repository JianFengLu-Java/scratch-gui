import EventEmitter from 'events';
import {ACESFilmicToneMapping, NeutralToneMapping} from 'three';
import Planet3DScene, {MAX_OBJECTS} from '../../../src/lib/planet-3d-scene';

const setup = (options = {}) => {
    const runtime = new EventEmitter();
    runtime.stageWidth = 480;
    runtime.stageHeight = 360;
    runtime.requestRedraw = jest.fn();
    runtime.renderer = {
        createBitmapSkin: jest.fn(() => 7),
        updateBitmapSkin: jest.fn(),
        destroySkin: jest.fn(),
        createDrawable: jest.fn(() => 9),
        destroyDrawable: jest.fn(),
        updateDrawableSkinId: jest.fn(),
        markDrawableAsNoninteractive: jest.fn()
    };
    const canvas = {width: 480, height: 360};
    const frames = [];
    const uploads = [];
    const renderer = {
        shadowMap: {},
        setPixelRatio: jest.fn(),
        setSize: jest.fn((width, height) => {
            canvas.width = width; canvas.height = height;
        }),
        render: jest.fn(() => frames.push({width: canvas.width,
            height: canvas.height,
            exposure: renderer.toneMappingExposure,
            toneMapping: renderer.toneMapping,
            shadows: renderer.shadowMap.enabled})),
        dispose: jest.fn(),
        forceContextLoss: jest.fn()
    };
    runtime.renderer.createBitmapSkin.mockImplementation((image, resolution) => {
        uploads.push({width: image.width,
            height: image.height,
            resolution,
            exposure: renderer.toneMappingExposure,
            toneMapping: renderer.toneMapping,
            shadows: renderer.shadowMap.enabled});
        return 7;
    });
    const scene = new Planet3DScene(runtime, {canvas,
        createRenderer: () => renderer,
        createEnvironment: () => ({setBackground: jest.fn(), dispose: jest.fn()}),
        ...options});
    return {runtime, canvas, renderer, scene, frames, uploads};
};

test('Three scenes use a noninteractive Scratch video drawable and upload once per dirty frame', () => {
    const {runtime, renderer, canvas, scene} = setup();
    expect(canvas.reusable).toBe(false);
    expect(runtime.renderer.createBitmapSkin).toHaveBeenCalledWith(canvas, 1);
    expect(runtime.renderer.createDrawable).toHaveBeenCalledWith('video');
    expect(runtime.renderer.markDrawableAsNoninteractive).toHaveBeenCalledWith(9);
    scene.createObject('cube', 'box', 0x379bd6);
    scene.setPosition('cube', 10, 20, 30);
    scene.setRotation('cube', 0, 90, 0);
    scene.turn('cube', 'y', 90);
    scene.setScale('cube', 2, 3, 4);
    scene.setColor('cube', 0xff0000);
    expect(scene.objects.get('cube').position.toArray()).toEqual([10, 20, 30]);
    expect(scene.objects.get('cube').rotation.y).toBeCloseTo(Math.PI);
    expect(scene.objects.get('cube').scale.toArray()).toEqual([2, 3, 4]);
    expect(scene.objects.get('cube').material.color.getHex()).toBe(0xff0000);
    expect(renderer.render).toHaveBeenCalledTimes(1);
    runtime.emit('AFTER_EXECUTE');
    expect(renderer.render).toHaveBeenCalledTimes(2);
    expect(runtime.renderer.updateBitmapSkin).toHaveBeenCalledWith(7, canvas, 1);
    runtime.emit('AFTER_EXECUTE');
    expect(renderer.render).toHaveBeenCalledTimes(2);
    scene.dispose();
});

test('native stage resize updates projection and bounds texture allocation without changing stage coordinates', () => {
    const {runtime, renderer, scene, canvas} = setup();
    runtime.stageWidth = 4096;
    runtime.stageHeight = 2048;
    runtime.emit('STAGE_SIZE_CHANGED', 4096, 2048);
    expect(renderer.setSize).toHaveBeenLastCalledWith(2048, 1024, false);
    expect(scene.camera.aspect).toBe(2);
    runtime.emit('AFTER_EXECUTE');
    expect(runtime.renderer.updateBitmapSkin).toHaveBeenLastCalledWith(7, canvas, 0.5);
    scene.dispose();
});

test('replacement, deletion and disposal release geometry, materials, GPU context and Scratch resources once', () => {
    const {runtime, renderer, scene} = setup();
    scene.createObject('same', 'sphere', 0xffffff);
    const original = scene.objects.get('same');
    const geometry = jest.spyOn(original.geometry, 'dispose');
    const material = jest.spyOn(original.material, 'dispose');
    scene.createObject('same', 'plane', 0xffffff);
    expect(geometry).toHaveBeenCalledTimes(1);
    expect(material).toHaveBeenCalledTimes(1);
    expect(scene.objects.size).toBe(1);
    scene.dispose();
    scene.dispose();
    expect(scene.objects.size).toBe(0);
    expect(runtime.listenerCount('AFTER_EXECUTE')).toBe(0);
    expect(runtime.listenerCount('STAGE_SIZE_CHANGED')).toBe(0);
    expect(runtime.renderer.destroyDrawable).toHaveBeenCalledTimes(1);
    expect(runtime.renderer.destroyDrawable).toHaveBeenCalledWith(9, 'video');
    expect(runtime.renderer.destroySkin).toHaveBeenCalledTimes(1);
    expect(renderer.dispose).toHaveBeenCalledTimes(1);
    expect(renderer.forceContextLoss).toHaveBeenCalledTimes(1);
});

test('scene rejects unknown objects and bounds mesh count while allowing replacement at the limit', () => {
    const {scene} = setup();
    expect(() => scene.setPosition('missing', 0, 0, 0)).toThrow('请先创建');
    for (let index = 0; index < MAX_OBJECTS; index++) scene.createObject(String(index), 'box', 0xffffff);
    expect(() => scene.createObject('extra', 'box', 0xffffff)).toThrow('最多创建');
    expect(() => scene.createObject('0', 'sphere', 0xffffff)).not.toThrow();
    scene.dispose();
});

test('rendering failures tear down the scene instead of throwing inside the runtime frame loop', () => {
    const {runtime, renderer, scene} = setup();
    scene.onError = jest.fn();
    renderer.render.mockImplementationOnce(() => {
        throw new Error('context lost');
    });
    scene.invalidate();
    expect(() => runtime.emit('AFTER_EXECUTE')).not.toThrow();
    expect(scene.disposed).toBe(true);
    expect(scene.onError).toHaveBeenCalledWith(expect.objectContaining({message: 'context lost'}));
});

test('saved quality, exposure and shadows apply before the first resize, render and Scratch bitmap upload', () => {
    const renderSettings = {quality: 'high',
        resolutionScale: 1.4,
        exposure: 1.7,
        shadows: true,
        toneMapping: 'neutral'};
    const {renderer, scene, frames, uploads} = setup({renderSettings});
    expect(scene.renderSettings).toEqual(renderSettings);
    expect(renderer.setSize.mock.calls[0]).toEqual([1008, 756, false]);
    expect(frames).toEqual([{width: 1008,
        height: 756,
        exposure: 1.7,
        toneMapping: NeutralToneMapping,
        shadows: true}]);
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toEqual({width: 1008,
        height: 756,
        resolution: 2.1,
        exposure: 1.7,
        toneMapping: NeutralToneMapping,
        shadows: true});
    scene.dispose();
});

test('a scene with no configured render settings uploads its first frame at the legacy defaults', () => {
    const {scene, frames, uploads} = setup();
    expect(frames[0]).toEqual({width: 480,
        height: 360,
        exposure: 1,
        toneMapping: ACESFilmicToneMapping,
        shadows: false});
    expect(uploads[0].resolution).toBe(1);
    scene.dispose();
});
