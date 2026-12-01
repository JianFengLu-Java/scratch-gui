import {
    Scene, PerspectiveCamera, WebGLRenderer,
    BoxGeometry, SphereGeometry, PlaneGeometry, MeshStandardMaterial, Mesh, DoubleSide, MathUtils
} from 'three';
import Planet3DCamera from './planet-3d-camera';
import {disposeModel} from './planet-3d-model-utils';
import Planet3DEnvironment from './planet-3d-environment';
import Planet3DLights from './planet-3d-lights';
import Planet3DSnapshots from './planet-3d-snapshots';
import Planet3DRendering from './planet-3d-rendering';

const LAYER = 'video';
export const MAX_OBJECTS = 256;
const MAX_RENDER_SIZE = 2048;

// A real Scratch drawable keeps 3D in stage screenshots, fullscreen, and project previews.
// Its video layer is above the backdrop and below the pen and ordinary Scratch sprites.
export default class Planet3DScene {
    constructor (runtime, options = {}) {
        if (!runtime.renderer) throw new Error('当前环境没有舞台渲染器');
        this.runtime = runtime;
        this.stageRenderer = runtime.renderer;
        this.objects = new Map();
        this.skin = null;
        this.drawable = null;
        this.disposed = false;
        this.dirty = true;
        this.onError = options.onError || (() => {});
        this.onInvalidate = options.onInvalidate || (() => {});
        this.canvas = options.canvas || document.createElement('canvas');
        // TW must upload the WebGL canvas directly; a WebGL canvas has no 2D context.
        this.canvas.reusable = false;
        this.scene = new Scene();
        this.camera = new PerspectiveCamera(45, 4 / 3, 0.1, 100000);
        this.camera.position.set(300, 220, 420);
        this.camera.lookAt(0, 0, 0);
        this.cameraControl = new Planet3DCamera(this.camera, {
            getElement: () => this.stageRenderer.canvas,
            invalidate: () => this.invalidate('camera')
        });
        this.lights = new Planet3DLights(this.scene, () => this.invalidate('lighting'));
        this.ambient = this.lights.ambient;
        this.light = this.lights.light;
        this.tick = () => {
            try {
                this.cameraControl.syncElement();
                this.render();
            } catch (error) {
                this.dispose();
                this.onError(error);
            }
        };
        this.resize = () => this.resizeStage();
        try {
            const createRenderer = options.createRenderer || (canvas => new WebGLRenderer({
                canvas, antialias: true, alpha: false, preserveDrawingBuffer: true
            }));
            this.renderer = createRenderer(this.canvas);
            this.renderer.setPixelRatio(1);
            this.rendering = new Planet3DRendering(this.scene, this.renderer, options.renderSettings);
            this.renderSettings = {...this.rendering.settings};
            this.resizeStage();
            const createEnvironment = options.createEnvironment ||
                ((scene, renderer, settings) => new Planet3DEnvironment(scene, renderer, settings));
            this.environment = createEnvironment(this.scene, this.renderer, {
                invalidate: () => this.invalidate('environment')
            });
            const createSnapshots = options.createSnapshots || (scene => new Planet3DSnapshots(scene));
            this.snapshots = createSnapshots(this);
            this.drawable = this.stageRenderer.createDrawable(LAYER);
            this.render();
            this.stageRenderer.updateDrawableSkinId(this.drawable, this.skin);
            if (this.stageRenderer.markDrawableAsNoninteractive) {
                this.stageRenderer.markDrawableAsNoninteractive(this.drawable);
            }
            runtime.on('AFTER_EXECUTE', this.tick);
            runtime.on('STAGE_SIZE_CHANGED', this.resize);
        } catch (error) {
            this.dispose();
            throw new Error('无法启动 3D，请使用支持 WebGL 2 的浏览器并开启硬件加速');
        }
    }

    resizeStage () {
        const width = this.runtime.stageWidth || 480;
        const height = this.runtime.stageHeight || 360;
        const desired = this.rendering ? this.rendering.resolutionScale : 1;
        const ratio = Math.min(desired, MAX_RENDER_SIZE / width, MAX_RENDER_SIZE / height);
        this.renderer.setSize(Math.max(1, Math.round(width * ratio)), Math.max(1, Math.round(height * ratio)), false);
        this.resolution = this.canvas.width / width;
        this.camera.aspect = width / height;
        this.camera.updateProjectionMatrix();
        this.invalidate('camera');
    }

    invalidate (kind = 'all', name) {
        this.dirty = true;
        this.runtime.requestRedraw();
        if (!this.disposed) this.onInvalidate(kind, name);
    }

    createObject (name, shape, color) {
        if (!this.objects.has(name) && this.objects.size >= MAX_OBJECTS) {
            throw new Error(`一个场景最多创建 ${MAX_OBJECTS} 个物体`);
        }
        let geometry;
        if (shape === 'sphere') geometry = new SphereGeometry(50, 32, 20);
        else if (shape === 'plane') {
            geometry = new PlaneGeometry(200, 200);
            geometry.rotateX(-Math.PI / 2);
        } else geometry = new BoxGeometry(100, 100, 100);
        const material = new MeshStandardMaterial({color, roughness: 0.65, side: DoubleSide});
        const mesh = new Mesh(geometry, material);
        mesh.userData.planet3dSource = {type: 'primitive',
            shape: ['sphere', 'plane'].includes(shape) ? shape : 'box',
            color: `#${material.color.getHexString()}`};
        this.addModel(name, mesh);
    }

    addModel (name, object, metadata) {
        if (this.disposed) throw new Error('3D 场景已关闭');
        if (!this.objects.has(name) && this.objects.size >= MAX_OBJECTS) {
            throw new Error(`一个场景最多创建 ${MAX_OBJECTS} 个物体`);
        }
        object.name = name;
        if (metadata) object.userData.planet3dModel = metadata;
        this.deleteObject(name);
        this.objects.set(name, object);
        this.scene.add(object);
        this.invalidate('model', name);
    }

    object (name) {
        const object = this.objects.get(name);
        if (!object) throw new Error(`找不到物体「${name}」，请先创建`);
        return object;
    }

    setPosition (name, x, y, z) {
        this.object(name).position.set(x, y, z);
        this.invalidate('model', name);
    }

    move (name, x, y, z) {
        const {position} = this.object(name);
        position.set(position.x + x, position.y + y, position.z + z);
        this.invalidate('model', name);
    }

    setRotation (name, x, y, z) {
        this.object(name).rotation.set(MathUtils.degToRad(x), MathUtils.degToRad(y), MathUtils.degToRad(z));
        this.invalidate('model', name);
    }

    turn (name, axis, degrees) {
        this.object(name).rotation[axis] += MathUtils.degToRad(degrees);
        this.invalidate('model', name);
    }

    setScale (name, x, y, z) {
        this.object(name).scale.set(x, y, z);
        this.invalidate('model', name);
    }

    setColor (name, color) {
        this.object(name).traverse(object => {
            const materials = Array.isArray(object.material) ? object.material : [object.material];
            for (const material of materials) {
                if (material && material.color) material.color.setHex(color);
            }
        });
        this.invalidate('model', name);
    }

    setVisible (name, visible) {
        this.object(name).visible = visible;
        this.invalidate('model', name);
    }

    deleteObject (name) {
        const mesh = this.objects.get(name);
        if (!mesh) return;
        this.scene.remove(mesh);
        disposeModel(mesh);
        this.objects.delete(name);
        this.invalidate('model', name);
    }

    clear () {
        for (const name of this.objects.keys()) this.deleteObject(name);
    }

    setCamera (x, y, z) {
        this.cameraControl.setPosition(x, y, z);
    }

    lookAt (x, y, z) {
        this.cameraControl.lookAt(x, y, z);
    }

    moveCamera (direction, distance) {
        this.cameraControl.move(direction, distance);
    }

    rotateCamera (yaw, pitch) {
        this.cameraControl.rotate(yaw, pitch);
    }

    setOrbitTarget (x, y, z) {
        this.cameraControl.setTarget(x, y, z);
    }

    orbitCamera (yaw, pitch) {
        this.cameraControl.orbit(yaw, pitch);
    }

    setMouseControl (mode) {
        this.cameraControl.setMouseControl(mode);
    }

    setBackground (color) {
        this.environment.setBackground(color);
    }

    setLighting (ambient, directional) {
        this.ambient.intensity = ambient;
        this.light.intensity = directional;
        this.invalidate('lighting');
    }

    setLightPosition (x, y, z) {
        this.light.position.set(x, y, z);
        this.invalidate('lighting');
    }

    setRenderSettings (patch) {
        this.renderSettings = this.rendering.apply(patch);
        this.resizeStage();
        this.invalidate('rendering');
        return this.renderSettings;
    }

    render () {
        if (this.disposed || !this.dirty) return;
        this.rendering.sync();
        this.renderer.render(this.scene, this.camera);
        if (this.skin === null) this.skin = this.stageRenderer.createBitmapSkin(this.canvas, this.resolution);
        else this.stageRenderer.updateBitmapSkin(this.skin, this.canvas, this.resolution);
        this.dirty = false;
        this.runtime.requestRedraw();
    }

    dispose () {
        if (this.disposed) return;
        this.disposed = true;
        this.runtime.removeListener('AFTER_EXECUTE', this.tick);
        this.runtime.removeListener('STAGE_SIZE_CHANGED', this.resize);
        if (this.rendering) this.rendering.dispose();
        if (this.snapshots) this.snapshots.dispose();
        this.cameraControl.dispose();
        this.clear();
        this.lights.dispose();
        if (this.environment) this.environment.dispose();
        if (this.drawable !== null) this.stageRenderer.destroyDrawable(this.drawable, LAYER);
        if (this.skin !== null) this.stageRenderer.destroySkin(this.skin);
        this.drawable = null;
        this.skin = null;
        if (this.renderer) {
            this.renderer.dispose();
            this.renderer.forceContextLoss();
        }
        this.canvas.width = 1;
        this.canvas.height = 1;
        this.runtime.requestRedraw();
    }
}
