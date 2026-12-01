import {
    AmbientLight, Box3, Color, DirectionalLight, DirectionalLightHelper, HalfFloatType,
    HemisphereLightHelper, LinearFilter, LinearSRGBColorSpace, Matrix4,
    Mesh, MeshStandardMaterial, PerspectiveCamera, PointLightHelper, RGBAFormat, Scene,
    SphereGeometry, SpotLightHelper, SRGBColorSpace, UnsignedByteType, Vector3, Vector4, WebGLRenderTarget
} from 'three';
import {clone as cloneSkeleton} from 'three/examples/jsm/utils/SkeletonUtils.js';
import {OutputPass} from 'three/examples/jsm/postprocessing/OutputPass.js';

export const MAX_SNAPSHOT_SIZE = 256;
export const MAX_SNAPSHOT_BYTES = 256 * 1024;
const kinds = ['scene', 'camera', 'model', 'light'];
const abortError = () => Object.assign(new Error('3D 角色快照已取消'), {name: 'AbortError'});

// Read transforms without updating matrices on any live stage object.
const worldMatrix = object => {
    const ancestors = [];
    for (let node = object; node; node = node.parent) ancestors.push(node);
    const matrix = new Matrix4();
    for (const node of ancestors.reverse()) {
        matrix.multiply(node.matrixAutoUpdate ?
            new Matrix4().compose(node.position, node.quaternion, node.scale) : node.matrix);
    }
    return matrix;
};
const atWorldTransform = (copy, source) => {
    copy.matrix.copy(worldMatrix(source));
    copy.matrixAutoUpdate = false;
    copy.matrixWorldAutoUpdate = true;
    copy.updateMatrixWorld(true);
    return copy;
};

// Geometry, materials, textures and bitmap images are borrowed synchronously.
// Only clone-owned skeleton/instance/shadow resources may be released here.
const borrowTree = (source, release) => {
    const copy = cloneSkeleton(source);
    const lookup = new Map();
    const pair = (original, cloned) => {
        lookup.set(original, cloned);
        original.children.forEach((child, index) => pair(child, cloned.children[index]));
    };
    pair(source, copy);
    const skeletons = new Set();
    for (const [original, cloned] of lookup) {
        if (original.isScene) {
            for (const key of ['background', 'environment', 'overrideMaterial']) {
                if (cloned[key] && cloned[key] !== original[key] && cloned[key].dispose) cloned[key].dispose();
                cloned[key] = original[key];
            }
        }
        if (cloned.isSkinnedMesh && !skeletons.has(cloned.skeleton)) {
            skeletons.add(cloned.skeleton);
            release.push(() => cloned.skeleton.dispose());
        }
        if (cloned.isInstancedMesh) release.push(() => cloned.dispose());
        if (cloned.isLight && cloned.dispose) {
            if (cloned.shadow) {
                cloned.shadow.mapSize.set(
                    Math.min(256, cloned.shadow.mapSize.x), Math.min(256, cloned.shadow.mapSize.y)
                );
            }
            release.push(() => cloned.dispose());
        }
        if (original.isLight && original.target) {
            cloned.target = lookup.get(original.target) || atWorldTransform(original.target.clone(), original.target);
        }
    }
    return atWorldTransform(copy, source);
};

const copyEnvironment = (source, destination) => {
    destination.environment = source.environment;
    destination.environmentIntensity = source.environmentIntensity;
    destination.environmentRotation.copy(source.environmentRotation);
};
const fitCamera = (object, aspect = 1) => {
    object.updateMatrixWorld(true);
    const bounds = new Box3().setFromObject(object, true);
    const center = bounds.getCenter(new Vector3());
    const radius = bounds.getSize(new Vector3()).length() / 2;
    if (bounds.isEmpty() || ![...center.toArray(), radius].every(Number.isFinite)) {
        throw new Error('物体中没有可渲染的几何体');
    }
    const extent = Math.max(radius, 0.001);
    const camera = new PerspectiveCamera(35, aspect, 0.001, 10000000);
    const direction = new Vector3(1, 0.7, 1.5).normalize();
    const right = new Vector3().crossVectors(camera.up, direction)
        .normalize();
    const up = new Vector3().crossVectors(direction, right)
        .normalize();
    const tangent = Math.tan(camera.fov * Math.PI / 360);
    let distance = extent * 0.01;
    for (const x of [bounds.min.x, bounds.max.x]) {
        for (const y of [bounds.min.y, bounds.max.y]) {
            for (const z of [bounds.min.z, bounds.max.z]) {
                const offset = new Vector3(x, y, z).sub(center);
                const depth = offset.dot(direction);
                distance = Math.max(distance, (Math.abs(offset.dot(right)) / (tangent * aspect)) + depth,
                    (Math.abs(offset.dot(up)) / tangent) + depth);
            }
        }
    }
    distance *= 1.15;
    camera.position.copy(center).addScaledVector(direction, distance);
    camera.near = Math.max(0.001, distance - (extent * 1.5));
    camera.far = distance + (extent * 3);
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    return camera;
};
const ownedMeshResources = (object, release) => {
    const geometries = new Set();
    const materials = new Set();
    object.traverse(node => {
        if (node.geometry) geometries.add(node.geometry);
        const entries = Array.isArray(node.material) ? node.material : [node.material];
        entries.filter(Boolean).forEach(material => materials.add(material));
    });
    release.push(() => {
        for (const geometry of geometries) geometry.dispose();
        for (const material of materials) material.dispose();
    });
};

const encodePNG = async (canvas, pixels, width, height) => {
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('当前环境无法生成角色快照');
    const image = context.createImageData(width, height);
    const stride = width * 4;
    for (let row = 0; row < height; row++) {
        image.data.set(pixels.subarray((height - row - 1) * stride, (height - row) * stride), row * stride);
    }
    context.putImageData(image, 0, 0);
    const blob = typeof canvas.convertToBlob === 'function' ?
        await canvas.convertToBlob({type: 'image/png'}) : await new Promise((resolve, reject) => {
            canvas.toBlob(value => (value ? resolve(value) : reject(new Error('角色快照 PNG 编码失败'))), 'image/png');
        });
    const data = new Uint8Array(await blob.arrayBuffer());
    if (!data.length || data.length > MAX_SNAPSHOT_BYTES) throw new Error('角色快照不能超过 256 KB');
    return {data, width, height};
};

export class Planet3DSnapshots {
    constructor (wrapper, options = {}) {
        const size = typeof options.size === 'undefined' ? 160 : Number(options.size);
        if (!Number.isFinite(size)) throw new Error('快照尺寸必须为有效数字');
        this.size = Math.round(Math.max(32, Math.min(MAX_SNAPSHOT_SIZE, size)));
        this.wrapper = wrapper;
        this.canvasFactory = options.canvasFactory || (() => document.createElement('canvas'));
        this.createTarget = options.createTarget || ((width, height, settings) =>
            new WebGLRenderTarget(width, height, settings));
        this.createOutputPass = options.createOutputPass || (() => new OutputPass());
        this.output = null;
        this.queue = Promise.resolve();
        this.cancellations = new Set();
        this.disposed = false;
        this.generation = 0;
    }

    active (generation, signal) {
        if (this.disposed || this.wrapper.disposed || generation !== this.generation || (signal && signal.aborted)) {
            throw abortError();
        }
    }

    capture (kind, name, {signal} = {}) {
        const generation = this.generation;
        const pending = this.queue.catch(() => {}).then(() => this.perform(kind, name, generation, signal));
        this.queue = pending.catch(() => {});
        return pending;
    }

    prepare (kind, name, release) {
        const live = this.wrapper.scene;
        if (kind === 'scene' || kind === 'camera') {
            const scene = borrowTree(live, release);
            const camera = atWorldTransform(this.wrapper.camera.clone(), this.wrapper.camera);
            return {scene, camera};
        }
        const scene = new Scene();
        scene.background = new Color(0xeaf0f4);
        if (kind === 'model') {
            const source = this.wrapper.objects.get(name);
            if (!source) throw new Error(`找不到物体「${name}」`);
            const object = borrowTree(source, release);
            object.visible = true;
            scene.add(object);
            copyEnvironment(live, scene);
            const embedded = new Set();
            source.traverse(node => embedded.add(node));
            live.traverse(node => {
                if (!node.isLight || embedded.has(node)) return;
                const light = borrowTree(node, release);
                for (let ancestor = node; ancestor; ancestor = ancestor.parent) {
                    if (!ancestor.visible) light.visible = false;
                }
                scene.add(light);
            });
            return {scene, camera: fitCamera(object)};
        }
        const source = this.wrapper.lights.get(name);
        const light = borrowTree(source, release);
        scene.add(light);
        light.updateMatrixWorld(true);
        const position = new Vector3().setFromMatrixPosition(light.matrixWorld);
        const center = light.target ? new Vector3().setFromMatrixPosition(light.target.matrixWorld) :
            light.isPointLight ? position.clone().add(new Vector3(-80, -120, -100)) : new Vector3();
        const sample = new Mesh(new SphereGeometry(50, 24, 16),
            new MeshStandardMaterial({color: 0xc8cdd2, roughness: 0.48}));
        sample.position.copy(center);
        scene.add(sample);
        ownedMeshResources(sample, release);
        scene.add(new AmbientLight(0xffffff, 0.12));
        let helper;
        if (light.isSpotLight) {
            helper = new SpotLightHelper(light);
            const tangent = Math.tan(light.angle);
            const length = Math.min(160, light.distance || position.distanceTo(center) || 160,
                120 / Math.max(0.001, tangent));
            helper.cone.scale.set(length * tangent, length * tangent, length);
        } else if (light.isDirectionalLight) helper = new DirectionalLightHelper(light, 35);
        else if (light.isPointLight) helper = new PointLightHelper(light, 25);
        else if (light.isHemisphereLight) helper = new HemisphereLightHelper(light, 35);
        if (helper) {
            scene.add(helper);
            ownedMeshResources(helper, release);
        } else {
            const fill = new DirectionalLight(0xffffff, 0.4);
            fill.position.copy(center).add(new Vector3(100, 150, 200));
            fill.target.position.copy(center);
            scene.add(fill, fill.target);
            release.push(() => fill.dispose());
        }
        return {scene, camera: fitCamera(scene)};
    }

    renderPixels (scene, camera, width, height, release) {
        const renderer = this.wrapper.renderer;
        const previous = {
            target: renderer.getRenderTarget(),
            face: renderer.getActiveCubeFace(),
            mip: renderer.getActiveMipmapLevel(),
            viewport: renderer.getViewport(new Vector4()),
            scissor: renderer.getScissor(new Vector4()),
            scissorTest: renderer.getScissorTest(),
            color: renderer.getClearColor(new Color()),
            alpha: renderer.getClearAlpha(),
            autoClear: renderer.autoClear,
            autoClearColor: renderer.autoClearColor,
            autoClearDepth: renderer.autoClearDepth,
            autoClearStencil: renderer.autoClearStencil,
            toneMapping: renderer.toneMapping,
            exposure: renderer.toneMappingExposure,
            outputColorSpace: renderer.outputColorSpace,
            xr: renderer.xr.enabled,
            shadowAutoUpdate: renderer.shadowMap.autoUpdate,
            shadowNeedsUpdate: renderer.shadowMap.needsUpdate
        };
        try {
            const linear = this.createTarget(width, height, {type: HalfFloatType,
                format: RGBAFormat,
                colorSpace: LinearSRGBColorSpace,
                minFilter: LinearFilter,
                magFilter: LinearFilter,
                generateMipmaps: false,
                samples: 2});
            release.push(() => linear.dispose());
            const display = this.createTarget(width, height, {type: UnsignedByteType,
                format: RGBAFormat,
                minFilter: LinearFilter,
                magFilter: LinearFilter,
                generateMipmaps: false,
                depthBuffer: false});
            release.push(() => display.dispose());
            if (!this.output) this.output = this.createOutputPass();
            renderer.xr.enabled = false;
            renderer.autoClear = true;
            renderer.autoClearColor = renderer.autoClearDepth = renderer.autoClearStencil = true;
            renderer.shadowMap.autoUpdate = true;
            renderer.outputColorSpace = SRGBColorSpace;
            renderer.setScissorTest(false);
            renderer.setClearColor(0xeaf0f4, 1);
            renderer.setRenderTarget(linear);
            renderer.clear(true, true, true);
            renderer.render(scene, camera);
            // Offscreen rendering is linear in r180. OutputPass applies the
            // stage's tone mapping/exposure and sRGB conversion exactly once.
            this.output.render(renderer, display, linear);
            const pixels = new Uint8Array(width * height * 4);
            renderer.readRenderTargetPixels(display, 0, 0, width, height, pixels);
            return pixels;
        } finally {
            if (this.output && this.output.uniforms) this.output.uniforms.tDiffuse.value = null;
            renderer.setRenderTarget(previous.target, previous.face, previous.mip);
            renderer.setViewport(previous.viewport);
            renderer.setScissor(previous.scissor);
            renderer.setScissorTest(previous.scissorTest);
            renderer.setClearColor(previous.color, previous.alpha);
            renderer.autoClear = previous.autoClear;
            renderer.autoClearColor = previous.autoClearColor;
            renderer.autoClearDepth = previous.autoClearDepth;
            renderer.autoClearStencil = previous.autoClearStencil;
            renderer.toneMapping = previous.toneMapping;
            renderer.toneMappingExposure = previous.exposure;
            renderer.outputColorSpace = previous.outputColorSpace;
            renderer.xr.enabled = previous.xr;
            renderer.shadowMap.autoUpdate = previous.shadowAutoUpdate;
            renderer.shadowMap.needsUpdate = previous.shadowNeedsUpdate;
        }
    }

    async perform (kind, name, generation, signal) {
        this.active(generation, signal);
        if (!kinds.includes(kind)) throw new Error('快照类型应为场景、相机、模型或光源');
        const release = [];
        let pixels;
        let width = this.size;
        let height = this.size;
        try {
            const {scene, camera} = this.prepare(kind, name, release);
            if (kind === 'scene' || kind === 'camera') {
                const aspect = camera.isPerspectiveCamera ? camera.aspect :
                    (camera.right - camera.left) / (camera.top - camera.bottom);
                if (!Number.isFinite(aspect) || aspect <= 0) throw new Error('相机宽高比无效');
                if (aspect >= 1) height = Math.max(1, Math.round(this.size / aspect));
                else width = Math.max(1, Math.round(this.size * aspect));
            }
            pixels = this.renderPixels(scene, camera, width, height, release);
        } finally {
            for (const cleanup of release.reverse()) cleanup();
        }
        this.active(generation, signal);
        const canvas = this.canvasFactory();
        let cancel;
        const cancelled = new Promise((resolve, reject) => {
            cancel = () => reject(abortError());
            this.cancellations.add(cancel);
            if (signal) signal.addEventListener('abort', cancel, {once: true});
        });
        try {
            this.active(generation, signal);
            const result = await Promise.race([encodePNG(canvas, pixels, width, height), cancelled]);
            this.active(generation, signal);
            return result;
        } finally {
            this.cancellations.delete(cancel);
            if (signal) signal.removeEventListener('abort', cancel);
            canvas.width = canvas.height = 1;
        }
    }

    dispose () {
        if (this.disposed) return;
        this.disposed = true;
        this.generation++;
        for (const cancel of this.cancellations) cancel();
        this.cancellations.clear();
        if (this.output) this.output.dispose();
        this.output = null;
    }
}

export default Planet3DSnapshots;
