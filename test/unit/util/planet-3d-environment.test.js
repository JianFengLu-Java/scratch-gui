import {Color, CubeTexture, CubeUVReflectionMapping, Scene, Texture} from 'three';
import {Sky} from 'three/examples/jsm/objects/Sky.js';
import Planet3DEnvironment from '../../../src/lib/planet-3d-environment';

const texture = () => {
    const value = new Texture();
    jest.spyOn(value, 'dispose');
    return value;
};
const setup = (options = {}) => {
    const scene = new Scene();
    scene.background = new Color(0x334455);
    const previous = {background: scene.background, environment: texture()};
    scene.environment = previous.environment;
    const framebuffer = {};
    const renderer = {toneMapping: 1,
        autoClear: true,
        xr: {enabled: true},
        getRenderTarget: jest.fn(() => framebuffer),
        getActiveCubeFace: jest.fn(() => 2),
        getActiveMipmapLevel: jest.fn(() => 3),
        setRenderTarget: jest.fn()};
    const targets = []; const generators = []; const skies = []; const captures = [];
    const createSkyCapture = jest.fn(() => {
        const capture = {texture: new CubeTexture(), dispose: jest.fn()};
        captures.push(capture);
        return capture;
    });
    const makeTarget = () => {
        const target = {texture: texture(), dispose: jest.fn()};
        target.texture.mapping = CubeUVReflectionMapping;
        targets.push(target);
        return target;
    };
    const createPMREM = jest.fn(() => {
        const generator = {
            fromCubemap: jest.fn(makeTarget),
            fromEquirectangular: jest.fn(makeTarget),
            dispose: jest.fn()
        };
        generators.push(generator);
        return generator;
    });
    const createSky = jest.fn(() => {
        const sky = new Sky();
        jest.spyOn(sky.geometry, 'dispose'); jest.spyOn(sky.material, 'dispose');
        skies.push(sky);
        return sky;
    });
    const invalidate = jest.fn();
    const environment = new Planet3DEnvironment(scene, renderer,
        {createPMREM, createSky, createSkyCapture, invalidate, ...options});
    return {environment,
        scene,
        renderer,
        framebuffer,
        previous,
        targets,
        generators,
        skies,
        captures,
        createSkyCapture,
        createPMREM,
        invalidate};
};

test('default physical Sky creates PMREM reflection and a lower-hemisphere CubeUV background', () => {
    const {environment, scene, renderer, targets, generators, skies, captures, createSkyCapture} = setup();
    expect(environment.mode).toBe('sky');
    expect(environment.backgroundMode).toBe('sky');
    expect(environment.elevation).toBe(35);
    expect(scene.environment).toBe(targets[0].texture);
    expect(scene.background).toBe(targets[0].texture);
    expect(scene.background.mapping).toBe(CubeUVReflectionMapping);
    expect(createSkyCapture).toHaveBeenCalledWith(renderer, environment.skyScene, 128);
    expect(generators[0].fromCubemap).toHaveBeenCalledWith(captures[0].texture);
    expect(captures[0].dispose).toHaveBeenCalledTimes(1);
    expect(skies[0].material.fragmentShader).toContain('vec3 groundColor');
    expect(skies[0].material.fragmentShader).toContain('smoothstep(-0.8, 0.02, direction.y)');
    expect(skies[0].scale.x).toBe(10000);
    environment.dispose();
});

test('changing sun orientation regenerates the sky and releases the previous capture', () => {
    const {environment, targets, skies} = setup();
    environment.setSky(90, 0);
    expect(skies[0].material.uniforms.sunPosition.value.y).toBeCloseTo(1);
    environment.setSky(0, 90);
    expect(skies[0].material.uniforms.sunPosition.value.x).toBeCloseTo(1);
    expect(skies[0].material.uniforms.sunPosition.value.y).toBeCloseTo(0);
    expect(targets[0].dispose).toHaveBeenCalledTimes(1);
    expect(targets[1].dispose).toHaveBeenCalledTimes(1);
    expect(targets[2].dispose).not.toHaveBeenCalled();
    environment.dispose();
    expect(targets[2].dispose).toHaveBeenCalledTimes(1);
});

test('solid background preserves current reflection while HDR false preserves a visible sky', () => {
    const {environment, scene, targets} = setup();
    const hdr = texture();
    environment.setHDR(hdr, false);
    expect(scene.background).toBe(targets[0].texture);
    expect(scene.environment).toBe(targets[1].texture);
    expect(targets[0].dispose).not.toHaveBeenCalled();
    expect(hdr.dispose).toHaveBeenCalledTimes(1);
    environment.setBackground(0xff0000);
    expect(scene.background.getHex()).toBe(0xff0000);
    expect(scene.environment).toBe(targets[1].texture);
    expect(targets[0].dispose).toHaveBeenCalledTimes(1);
    expect(targets[1].dispose).not.toHaveBeenCalled();
    environment.dispose();
});

test('HDR background inputs and superseded PMREM targets have independent, exact ownership', () => {
    const {environment, scene, targets} = setup();
    const first = texture(); const second = texture();
    environment.setHDR(first, true);
    expect(scene.background).toBe(first);
    expect(first.dispose).not.toHaveBeenCalled();
    expect(targets[0].dispose).toHaveBeenCalledTimes(1);
    environment.setHDR(second, false);
    expect(environment.backgroundMode).toBe('solid');
    expect(scene.background.isColor).toBe(true);
    expect(first.dispose).toHaveBeenCalledTimes(1);
    expect(second.dispose).toHaveBeenCalledTimes(1);
    expect(targets[1].dispose).toHaveBeenCalledTimes(1);
    environment.dispose(); environment.dispose();
    expect(first.dispose).toHaveBeenCalledTimes(1);
    expect(second.dispose).toHaveBeenCalledTimes(1);
    expect(targets[2].dispose).toHaveBeenCalledTimes(1);
});

test('intensity and rotation change Scene controls without rebaking any textures', () => {
    const {environment, scene, generators} = setup();
    environment.setIntensity(3.5);
    environment.setRotation(450);
    expect(scene.environmentIntensity).toBe(3.5);
    expect(scene.backgroundIntensity).toBe(1);
    expect(scene.environmentRotation.y).toBeCloseTo(Math.PI / 2);
    expect(scene.backgroundRotation.y).toBeCloseTo(Math.PI / 2);
    expect(environment.rotation).toBe(90);
    expect(generators[0].fromCubemap).toHaveBeenCalledTimes(1);
    environment.setIntensity(100);
    expect(scene.environmentIntensity).toBe(20);
    expect(() => environment.setRotation(NaN)).toThrow('有效数字');
    environment.dispose();
});

test('clear releases all environment generators and supports creating a fresh default sky afterward', () => {
    const {environment, scene, targets, generators, skies, createPMREM} = setup();
    environment.clearEnvironment();
    expect(scene.environment).toBeNull();
    expect(scene.background.isColor).toBe(true);
    expect(environment.mode).toBe('off');
    expect(targets[0].dispose).toHaveBeenCalledTimes(1);
    expect(skies[0].geometry.dispose).toHaveBeenCalledTimes(1);
    expect(skies[0].material.dispose).toHaveBeenCalledTimes(1);
    expect(generators[0].dispose).toHaveBeenCalledTimes(1);
    environment.setSky();
    expect(createPMREM).toHaveBeenCalledTimes(2);
    expect(environment.mode).toBe('sky');
    environment.dispose();
});

test('a PMREM failure keeps the active scene and caller HDR input intact and restores renderer state', () => {
    const {environment, scene, renderer, framebuffer, targets, generators} = setup();
    const input = texture();
    generators[0].fromEquirectangular.mockImplementation(() => {
        renderer.toneMapping = 99; renderer.autoClear = false; renderer.xr.enabled = false;
        throw new Error('capture failed');
    });
    expect(() => environment.setHDR(input)).toThrow('capture failed');
    expect(scene.background).toBe(targets[0].texture);
    expect(scene.environment).toBe(targets[0].texture);
    expect(input.dispose).not.toHaveBeenCalled();
    expect(renderer.toneMapping).toBe(1);
    expect(renderer.autoClear).toBe(true);
    expect(renderer.xr.enabled).toBe(true);
    expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(framebuffer, 2, 3);
    environment.dispose(); input.dispose();
});

test('failed initial sky capture cleans Sky and PMREM allocations and restores preexisting state', () => {
    const scene = new Scene();
    const original = scene.background = new Color(0x556677);
    const sky = new Sky();
    const geometry = jest.spyOn(sky.geometry, 'dispose'); const material = jest.spyOn(sky.material, 'dispose');
    const pmrem = {fromCubemap: jest.fn(() => {
        throw new Error('allocation failed');
    }),
    dispose: jest.fn()};
    const capture = {texture: new CubeTexture(), dispose: jest.fn()};
    expect(() => new Planet3DEnvironment(scene, {}, {createSky: () => sky,
        createPMREM: () => pmrem,
        createSkyCapture: () => capture}))
        .toThrow('allocation failed');
    expect(scene.background).toBe(original);
    expect(geometry).toHaveBeenCalledTimes(1);
    expect(material).toHaveBeenCalledTimes(1);
    expect(pmrem.dispose).toHaveBeenCalledTimes(1);
    expect(capture.dispose).toHaveBeenCalledTimes(1);
});

test('a failed sky conversion releases its temporary cubemap and preserves the active environment', () => {
    const {environment, scene, targets, generators, captures} = setup();
    generators[0].fromCubemap.mockImplementationOnce(() => {
        throw new Error('sky filtering failed');
    });
    expect(() => environment.setSky(15, 60)).toThrow('sky filtering failed');
    expect(scene.background).toBe(targets[0].texture);
    expect(scene.environment).toBe(targets[0].texture);
    expect(environment.elevation).toBe(35);
    expect(captures).toHaveLength(2);
    expect(captures.every(capture => capture.dispose.mock.calls.length === 1)).toBe(true);
    expect(targets[0].dispose).not.toHaveBeenCalled();
    environment.dispose();
});

test('dispose restores previous Scene settings and never disposes external textures', () => {
    const {environment, scene, targets, previous} = setup();
    environment.setIntensity(4); environment.setRotation(45);
    environment.dispose(); environment.dispose();
    expect(scene.background).toBe(previous.background);
    expect(scene.environment).toBe(previous.environment);
    expect(previous.environment.dispose).not.toHaveBeenCalled();
    expect(targets[0].dispose).toHaveBeenCalledTimes(1);
    expect(() => environment.setSky()).toThrow('已关闭');
});
