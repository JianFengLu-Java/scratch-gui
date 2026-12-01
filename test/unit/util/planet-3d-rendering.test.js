import {Scene, Mesh, BoxGeometry, PlaneGeometry, MeshStandardMaterial, DirectionalLight, PointLight,
    ACESFilmicToneMapping, NeutralToneMapping, PCFShadowMap, PCFSoftShadowMap, DoubleSide, BackSide} from 'three';
import Planet3DRendering, {MAX_SHADOW_LIGHTS} from '../../../src/lib/planet-3d-rendering';

const setup = () => {
    const scene = new Scene();
    const mesh = new Mesh(new BoxGeometry(100, 100, 100), new MeshStandardMaterial());
    mesh.position.set(100, 20, -50);
    const light = new DirectionalLight();
    light.position.set(200, 400, 300);
    scene.add(mesh, light, light.target);
    const renderer = {shadowMap: {}, capabilities: {maxTextureSize: 4096}};
    const pipeline = new Planet3DRendering(scene, renderer);
    return {scene, mesh, light, renderer, pipeline};
};

test('WebGL quality controls supersampling, tone mapping and exposure without changing scene entities', () => {
    const {scene, mesh, renderer, pipeline} = setup();
    const children = scene.children.slice();
    expect(renderer.toneMapping).toBe(ACESFilmicToneMapping);
    expect(pipeline.resolutionScale).toBe(1);
    pipeline.apply({quality: 'high', resolutionScale: 2, exposure: 1.8, toneMapping: 'neutral'});
    expect(pipeline.resolutionScale).toBe(3);
    expect(renderer.toneMapping).toBe(NeutralToneMapping);
    expect(renderer.toneMappingExposure).toBe(1.8);
    expect(scene.children).toEqual(children);
    expect(mesh.castShadow).toBe(false);
    pipeline.dispose();
});

test('constructor settings initialize the actual renderer directly without a transient default exposure', () => {
    const scene = new Scene();
    const exposures = [];
    const renderer = {shadowMap: {}, capabilities: {maxTextureSize: 4096}};
    Object.defineProperty(renderer, 'toneMappingExposure', {set: value => {
        exposures.push(value);
    }});
    const settings = {quality: 'high', resolutionScale: 1.4, exposure: 1.7, shadows: true, toneMapping: 'neutral'};
    const pipeline = new Planet3DRendering(scene, renderer, settings);
    expect(pipeline.settings).toEqual(settings);
    expect(pipeline.resolutionScale).toBeCloseTo(2.1);
    expect(renderer.toneMapping).toBe(NeutralToneMapping);
    expect(renderer.shadowMap.enabled).toBe(true);
    expect(renderer.shadowMap.type).toBe(PCFSoftShadowMap);
    expect(exposures).toEqual([1.7]);
    pipeline.dispose();
});

test('shadow settings enable mesh casting and receiving, fit the directional frustum, and restore original flags',
    () => {
        const {mesh, light, renderer, pipeline} = setup();
        mesh.receiveShadow = true;
        pipeline.apply({shadows: true});
        expect(renderer.shadowMap.enabled).toBe(true);
        expect(renderer.shadowMap.type).toBe(PCFSoftShadowMap);
        expect(mesh.castShadow).toBe(true);
        expect(light.castShadow).toBe(true);
        expect(light.shadow.mapSize.toArray()).toEqual([1024, 1024]);
        expect(light.shadow.camera.right).toBeGreaterThan(light.shadow.camera.left);
        expect(light.shadow.camera.top).toBeGreaterThan(light.shadow.camera.bottom);
        expect(light.shadow.camera.far).toBeGreaterThan(light.shadow.camera.near);
        const map = {dispose: jest.fn()};
        light.shadow.map = map;
        pipeline.apply({shadows: false});
        expect(map.dispose).toHaveBeenCalledTimes(1);
        expect(light.shadow.map).toBeNull();
        expect(mesh.castShadow).toBe(false);
        expect(mesh.receiveShadow).toBe(true);
        expect(light.castShadow).toBe(false);
        pipeline.dispose();
    });

test('light budgets bound cube shadow allocations and resize disposes old targets once', () => {
    const {scene, light, renderer, pipeline} = setup();
    const points = Array.from({length: 8}, () => new PointLight());
    scene.add(...points);
    pipeline.apply({quality: 'high', shadows: true});
    expect([light, ...points].filter(item => item.castShadow)).toHaveLength(MAX_SHADOW_LIGHTS);
    expect(points[0].shadow.mapSize.toArray()).toEqual([1024, 1024]);
    const previous = {dispose: jest.fn()};
    light.shadow.map = previous;
    pipeline.apply({quality: 'fast'});
    expect(previous.dispose).toHaveBeenCalledTimes(1);
    expect(renderer.shadowMap.type).toBe(PCFShadowMap);
    expect(light.shadow.mapSize.toArray()).toEqual([512, 512]);
    pipeline.dispose();
    pipeline.dispose();
    expect(previous.dispose).toHaveBeenCalledTimes(1);
});

test('new meshes and lights participate on the next dirty frame, with no scene traversal when shadows stay disabled',
    () => {
        const {scene, pipeline} = setup();
        const traverse = jest.spyOn(scene, 'traverse');
        pipeline.sync();
        expect(traverse).not.toHaveBeenCalled();
        pipeline.apply({shadows: true});
        const extra = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
        scene.add(extra);
        pipeline.sync();
        expect(extra.castShadow && extra.receiveShadow).toBe(true);
        pipeline.dispose();
        expect(extra.castShadow || extra.receiveShadow).toBe(false);
    });

test('invalid rendering inputs fail before modifying a running renderer', () => {
    const {renderer, pipeline} = setup();
    expect(() => pipeline.apply({exposure: NaN})).toThrow();
    expect(renderer.toneMappingExposure).toBe(1);
    expect(() => pipeline.apply({quality: 'ultra'})).toThrow();
    pipeline.dispose();
});

test('disabled and zero-intensity lights do not consume the shadow budget', () => {
    const {scene, light, pipeline} = setup();
    light.intensity = 0;
    const disabled = new PointLight();
    disabled.visible = false;
    const active = Array.from({length: 5}, () => new PointLight());
    scene.add(disabled, ...active);
    pipeline.apply({shadows: true});
    expect(light.castShadow || disabled.castShadow).toBe(false);
    expect(active.filter(item => item.castShadow)).toHaveLength(MAX_SHADOW_LIGHTS);
    pipeline.dispose();
});

test('ground receives shadows and closed double-sided primitives cast back faces without changing appearance', () => {
    const {scene, mesh, pipeline} = setup();
    mesh.material.side = DoubleSide;
    const color = mesh.material.color.getHex();
    const floor = new Mesh(new PlaneGeometry(600, 600), new MeshStandardMaterial({side: DoubleSide}));
    floor.geometry.rotateX(-Math.PI / 2);
    floor.position.y = -60;
    scene.add(floor);
    pipeline.apply({shadows: true});
    expect(floor.castShadow).toBe(false);
    expect(floor.receiveShadow).toBe(true);
    expect(mesh.castShadow).toBe(true);
    expect(mesh.material.shadowSide).toBe(BackSide);
    expect(mesh.material.side).toBe(DoubleSide);
    expect(mesh.material.color.getHex()).toBe(color);
    pipeline.apply({shadows: false});
    expect(mesh.material.shadowSide).toBeNull();
    expect(mesh.material.side).toBe(DoubleSide);
    expect(floor.receiveShadow).toBe(false);
    pipeline.dispose();
});
