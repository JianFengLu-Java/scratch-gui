import {
    Color, CubeCamera, HalfFloatType, LinearFilter, LinearSRGBColorSpace, MathUtils,
    NoToneMapping, PMREMGenerator, Scene, Vector3, WebGLCubeRenderTarget
} from 'three';
import {Sky} from 'three/examples/jsm/objects/Sky.js';

const finite = (value, label) => {
    const number = Number(value);
    if (!Number.isFinite(number)) throw new Error(`${label}必须是有效数字`);
    return number;
};
const wrapAngle = value => ((value % 360) + 360) % 360;
const captureSky = (renderer, scene, size) => {
    const target = new WebGLCubeRenderTarget(size, {
        type: HalfFloatType,
        colorSpace: LinearSRGBColorSpace,
        minFilter: LinearFilter,
        magFilter: LinearFilter,
        generateMipmaps: false
    });
    const toneMapping = renderer.toneMapping;
    try {
        renderer.toneMapping = NoToneMapping;
        new CubeCamera(0.1, 20000, target).update(renderer, scene);
        return target;
    } catch (error) {
        target.dispose();
        throw error;
    } finally {
        renderer.toneMapping = toneMapping;
    }
};

// The visible sky is a captured CubeUV background rather than a giant mesh in
// the live stage. It therefore follows camera direction without near/far-plane
// clipping, including the lower hemisphere when a camera looks toward ground.
export default class Planet3DEnvironment {
    constructor (scene, renderer, options = {}) {
        this.scene = scene;
        this.renderer = renderer;
        this.invalidate = options.invalidate || (() => {});
        this.createPMREM = options.createPMREM || (value => new PMREMGenerator(value));
        this.createSky = options.createSky || (() => new Sky());
        this.createSkyCapture = options.createSkyCapture || captureSky;
        const requestedSize = finite(options.size || 128, '环境分辨率');
        this.size = 2 ** Math.floor(Math.log2(MathUtils.clamp(requestedSize, 16, 256)));
        this.solidColor = new Color(options.backgroundColor === null ||
            typeof options.backgroundColor === 'undefined' ? 0xedf2f7 : options.backgroundColor);
        this.targets = new Set();
        this.inputs = new Set();
        this.pmrem = null;
        this.sky = null;
        this.skyScene = null;
        this.disposed = false;
        this.mode = 'off';
        this.backgroundMode = 'solid';
        this.intensity = 1;
        this.rotation = 0;
        this.previous = {
            background: scene.background,
            environment: scene.environment,
            environmentIntensity: scene.environmentIntensity,
            backgroundIntensity: scene.backgroundIntensity,
            environmentRotation: scene.environmentRotation.clone(),
            backgroundRotation: scene.backgroundRotation.clone()
        };
        try {
            this.setSky(typeof options.elevation === 'undefined' ? 35 : options.elevation,
                typeof options.azimuth === 'undefined' ? 135 : options.azimuth);
        } catch (error) {
            this.dispose();
            throw error;
        }
    }

    active () {
        if (this.disposed) throw new Error('场景环境已关闭');
    }

    prepareSky () {
        if (this.sky) return;
        this.sky = this.createSky();
        this.sky.scale.setScalar(10000);
        this.sky.frustumCulled = false;
        // Sky's atmospheric scattering already handles the horizon. Add a soft
        // ground hemisphere rather than a flat dark/white area below it.
        this.sky.material.fragmentShader = this.sky.material.fragmentShader.replace(
            'gl_FragColor = vec4( retColor, 1.0 );',
            `vec3 groundColor = mix(vec3(0.08, 0.11, 0.14), vec3(0.36, 0.46, 0.55),
                smoothstep(-1.0, 0.0, direction.y));
            retColor = mix(groundColor, retColor, smoothstep(-0.8, 0.02, direction.y));
            gl_FragColor = vec4( retColor, 1.0 );`
        );
        this.sky.material.needsUpdate = true;
        this.skyScene = new Scene();
        this.skyScene.add(this.sky);
    }

    generate (operation) {
        if (!this.pmrem) this.pmrem = this.createPMREM(this.renderer);
        const renderer = this.renderer;
        const target = renderer.getRenderTarget ? renderer.getRenderTarget() : null;
        const face = renderer.getActiveCubeFace ? renderer.getActiveCubeFace() : 0;
        const mip = renderer.getActiveMipmapLevel ? renderer.getActiveMipmapLevel() : 0;
        const toneMapping = renderer.toneMapping;
        const autoClear = renderer.autoClear;
        const xr = renderer.xr && renderer.xr.enabled;
        let result;
        try {
            result = operation(this.pmrem);
            if (!result || !result.texture || !result.texture.isTexture || typeof result.dispose !== 'function') {
                throw new Error('无法生成场景环境反射');
            }
            return result;
        } catch (error) {
            if (result && result.dispose) result.dispose();
            throw error;
        } finally {
            // PMREM normally restores these itself; also restore on shader or
            // allocation failure so the stage keeps its own framebuffer.
            if (renderer.setRenderTarget) renderer.setRenderTarget(target, face, mip);
            renderer.toneMapping = toneMapping;
            renderer.autoClear = autoClear;
            if (renderer.xr) renderer.xr.enabled = xr;
        }
    }

    sweep () {
        const used = new Set([this.scene.background, this.scene.environment]);
        for (const target of this.targets) {
            if (!used.has(target.texture)) {
                this.targets.delete(target);
                target.dispose();
            }
        }
        for (const texture of this.inputs) {
            if (!used.has(texture)) {
                this.inputs.delete(texture);
                texture.dispose();
            }
        }
    }

    setSky (elevation = 35, azimuth = 135) {
        this.active();
        const height = MathUtils.clamp(finite(elevation, '太阳高度'), -90, 90);
        const direction = wrapAngle(finite(azimuth, '太阳方位'));
        this.prepareSky();
        const sun = new Vector3().setFromSphericalCoords(1, MathUtils.degToRad(90 - height),
            MathUtils.degToRad(direction));
        this.sky.material.uniforms.sunPosition.value.copy(sun);
        const target = this.generate(pmrem => {
            // Three r180's fromScene captures each face without the border
            // reprojection required by CubeUV sampling, exposing face-shaped
            // seams in a smooth sky. Native cubemap capture followed by
            // fromCubemap builds those borders before PMREM filtering.
            const capture = this.createSkyCapture(this.renderer, this.skyScene, this.size);
            try {
                return pmrem.fromCubemap(capture.texture);
            } finally {
                capture.dispose();
            }
        });
        this.targets.add(target);
        this.scene.environment = target.texture;
        this.scene.background = target.texture;
        this.scene.environmentIntensity = this.intensity;
        this.scene.backgroundIntensity = 1;
        this.mode = 'sky';
        this.backgroundMode = 'sky';
        this.elevation = height;
        this.azimuth = direction;
        this.sweep();
        this.invalidate();
    }

    setBackground (color) {
        this.active();
        const next = color && color.isColor ? color.clone() : new Color(color);
        if (![next.r, next.g, next.b].every(Number.isFinite)) throw new Error('背景颜色无效');
        this.solidColor = next;
        this.scene.background = next;
        this.backgroundMode = 'solid';
        this.sweep();
        this.invalidate();
    }

    // Successful calls consume the independent HDR input. If PMREM creation
    // fails, the caller still owns the input and can safely dispose or retry it.
    setHDR (texture, asBackground = true) {
        this.active();
        if (!texture || !texture.isTexture) throw new Error('请选择有效的 HDR 环境贴图');
        const target = this.generate(pmrem => pmrem.fromEquirectangular(texture));
        this.targets.add(target);
        this.inputs.add(texture);
        this.scene.environment = target.texture;
        this.scene.environmentIntensity = this.intensity;
        if (asBackground) {
            this.scene.background = texture;
            this.scene.backgroundIntensity = 1;
            this.backgroundMode = 'hdr';
        } else if (this.backgroundMode === 'hdr') {
            this.scene.background = this.solidColor;
            this.backgroundMode = 'solid';
        }
        this.mode = 'hdr';
        this.sweep();
        this.invalidate();
    }

    setIntensity (value) {
        this.active();
        this.intensity = MathUtils.clamp(finite(value, '环境强度'), 0, 20);
        this.scene.environmentIntensity = this.intensity;
        this.invalidate();
    }

    setRotation (degrees) {
        this.active();
        this.rotation = wrapAngle(finite(degrees, '环境旋转角'));
        const radians = MathUtils.degToRad(this.rotation);
        this.scene.environmentRotation.set(0, radians, 0);
        this.scene.backgroundRotation.set(0, radians, 0);
        this.invalidate();
    }

    clearEnvironment () {
        this.active();
        this.scene.environment = null;
        this.scene.background = this.solidColor;
        this.mode = 'off';
        this.backgroundMode = 'solid';
        this.sweep();
        this.releaseGenerators();
        this.invalidate();
    }

    releaseGenerators () {
        if (this.sky) {
            this.sky.geometry.dispose();
            this.sky.material.dispose();
            if (this.skyScene) this.skyScene.remove(this.sky);
            this.sky = null;
            this.skyScene = null;
        }
        if (this.pmrem) {
            this.pmrem.dispose();
            this.pmrem = null;
        }
    }

    dispose () {
        if (this.disposed) return;
        this.disposed = true;
        this.scene.background = this.previous.background;
        this.scene.environment = this.previous.environment;
        this.scene.environmentIntensity = this.previous.environmentIntensity;
        this.scene.backgroundIntensity = this.previous.backgroundIntensity;
        this.scene.environmentRotation.copy(this.previous.environmentRotation);
        this.scene.backgroundRotation.copy(this.previous.backgroundRotation);
        for (const target of this.targets) target.dispose();
        for (const texture of this.inputs) texture.dispose();
        this.targets.clear();
        this.inputs.clear();
        this.releaseGenerators();
    }
}
