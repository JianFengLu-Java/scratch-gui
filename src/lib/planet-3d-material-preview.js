import {Scene, Color, PerspectiveCamera, HemisphereLight, DirectionalLight, WebGLRenderer} from 'three';
import Planet3DCamera from './planet-3d-camera';
import {cloneModel} from './planet-3d-object-edit';
import {fitModel, disposeModel} from './planet-3d-model-utils';

// The preview owns independent geometry/material/texture resources. Neither
// draft edits nor cancellation change the program's live stage.
export default class Planet3DMaterialPreview {
    static async create (object, canvas, options) {
        const base = await cloneModel(object);
        let preview;
        try {
            preview = new Planet3DMaterialPreview(base, canvas, options);
            return await preview.initialize();
        } catch (error) {
            if (preview) preview.dispose();
            else disposeModel(base);
            throw error;
        }
    }

    constructor (base, canvas, {materials, textures, getTexture}) {
        this.base = base;
        this.canvas = canvas;
        this.materials = materials;
        this.textures = textures;
        this.getTexture = getTexture;
        this.scene = new Scene();
        this.scene.background = new Color(0xeaf0f4);
        this.camera = new PerspectiveCamera(40, 1, 0.01, 1000);
        this.camera.position.set(3, 2, 4);
        this.camera.lookAt(0, 0, 0);
        this.scene.add(new HemisphereLight(0xffffff, 0x64748b, 2));
        const key = new DirectionalLight(0xffffff, 3);
        key.position.set(3, 4, 5);
        this.scene.add(key);
        this.disposed = false;
        this.version = 0;
        this.frame = null;
        this.part = null;
        this.object = null;
    }

    async initialize () {
        this.renderer = new WebGLRenderer({canvas: this.canvas, antialias: true});
        this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
        this.controls = new Planet3DCamera(this.camera, {element: this.canvas, invalidate: () => this.schedule()});
        this.controls.setMouseControl('orbit');
        this.resize = () => {
            if (this.disposed) return;
            const box = this.canvas.getBoundingClientRect();
            const width = Math.max(1, box.width || 320);
            const height = Math.max(1, box.height || 320);
            this.renderer.setSize(width, height, false);
            this.camera.aspect = width / height;
            this.camera.updateProjectionMatrix();
            this.schedule();
        };
        if (typeof ResizeObserver !== 'undefined') {
            this.observer = new ResizeObserver(this.resize);
            this.observer.observe(this.canvas);
        }
        this.resize();
        await this.resetObject(this.version);
        return this;
    }

    async resetObject (version) {
        const raw = await cloneModel(this.base);
        let next;
        try {
            next = fitModel(raw, 2);
        } catch (error) {
            disposeModel(raw);
            throw error;
        }
        if (this.disposed || version !== this.version) {
            disposeModel(next);
            return;
        }
        if (this.object) {
            this.scene.remove(this.object);
            disposeModel(this.object);
        }
        this.object = next;
        this.scene.add(next);
        this.schedule();
    }

    async update (part, state) {
        if (this.disposed) return;
        const version = ++this.version;
        const restoring = typeof this.lastTexture === 'string' &&
            state.texture === '__original__' && this.lastTexture !== '__original__';
        if ((this.part !== null && this.part !== part) || restoring) await this.resetObject(version);
        if (this.disposed || version !== this.version) return;
        this.part = part;
        const current = this.materials.readMaterial(this.object, part);
        let texture;
        if (state.texture && state.texture !== '__original__' && current.texture !== state.texture) {
            texture = await this.textures.parseTexture(this.getTexture(state.texture));
            if (this.disposed || version !== this.version) {
                this.textures.disposeTexture(texture);
                return;
            }
        }
        try {
            this.materials.applyMaterial(this.object, part, state, texture);
        } catch (error) {
            if (texture) this.textures.disposeTexture(texture);
            throw error;
        }
        this.lastTexture = state.texture;
        this.schedule();
    }

    schedule () {
        if (this.disposed || this.frame !== null) return;
        this.frame = requestAnimationFrame(() => {
            this.frame = null;
            if (!this.disposed) this.renderer.render(this.scene, this.camera);
        });
    }

    dispose () {
        if (this.disposed) return;
        this.disposed = true;
        this.version++;
        if (this.frame !== null) cancelAnimationFrame(this.frame);
        if (this.observer) this.observer.disconnect();
        if (this.controls) this.controls.dispose();
        disposeModel(this.object);
        disposeModel(this.base);
        if (this.renderer) {
            this.renderer.dispose();
            this.renderer.forceContextLoss();
        }
    }
}
