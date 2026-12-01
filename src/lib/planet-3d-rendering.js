import {ACESFilmicToneMapping, NeutralToneMapping, NoToneMapping, PCFShadowMap, PCFSoftShadowMap,
    Box3, Vector3, BackSide, DoubleSide} from 'three';
import {normalizeState} from './planet-3d-project-state';

export const MAX_SHADOW_LIGHTS = 4;
const profiles = {fast: {scale: 0.75, shadowSize: 512},
    balanced: {scale: 1, shadowSize: 1024},
    high: {scale: 1.5, shadowSize: 2048}};
const mapping = {aces: ACESFilmicToneMapping, neutral: NeutralToneMapping, none: NoToneMapping};
const visible = object => {
    for (let node = object; node; node = node.parent) if (!node.visible) return false;
    return true;
};

// The stage keeps its existing WebGL2/MSAA context. Quality adds bounded
// supersampling, HDR output controls, and a small budget of shadow-casting lights.
export default class Planet3DRendering {
    constructor (scene, renderer, settings = {}) {
        this.scene = scene;
        this.renderer = renderer;
        this.meshes = new Map();
        this.lights = new Map();
        this.materials = new Map();
        this.disposed = false;
        this.activeShadows = false;
        this.apply(settings);
    }

    apply (patch) {
        this.settings = normalizeState({scene: {rendering: {...this.settings, ...patch}}}).scene.rendering;
        this.renderer.toneMapping = mapping[this.settings.toneMapping];
        this.renderer.toneMappingExposure = this.settings.exposure;
        if (this.renderer.shadowMap) {
            this.renderer.shadowMap.enabled = this.settings.shadows;
            this.renderer.shadowMap.type = this.settings.quality === 'fast' ? PCFShadowMap : PCFSoftShadowMap;
            this.renderer.shadowMap.needsUpdate = true;
        }
        this.sync();
        return {...this.settings};
    }

    get resolutionScale () {
        return profiles[this.settings.quality].scale * this.settings.resolutionScale;
    }

    releaseShadow (light) {
        if (!light.shadow) return;
        for (const key of ['map', 'mapPass']) {
            if (light.shadow[key]) light.shadow[key].dispose();
            light.shadow[key] = null;
        }
    }

    fitDirectional (light, bounds) {
        if (!light.isDirectionalLight || bounds.isEmpty()) return;
        const camera = light.shadow.camera;
        light.updateWorldMatrix(true, false);
        light.target.updateWorldMatrix(true, false);
        camera.position.setFromMatrixPosition(light.matrixWorld);
        camera.lookAt(new Vector3().setFromMatrixPosition(light.target.matrixWorld));
        camera.updateMatrixWorld(true);
        const lightBounds = new Box3();
        for (const x of [bounds.min.x, bounds.max.x]) {
            for (const y of [bounds.min.y, bounds.max.y]) {
                for (const z of [bounds.min.z, bounds.max.z]) {
                    lightBounds.expandByPoint(new Vector3(x, y, z).applyMatrix4(camera.matrixWorldInverse));
                }
            }
        }
        const size = bounds.getSize(new Vector3()).length();
        const margin = Math.max(5, size * 0.08);
        camera.left = lightBounds.min.x - margin;
        camera.right = lightBounds.max.x + margin;
        camera.bottom = lightBounds.min.y - margin;
        camera.top = lightBounds.max.y + margin;
        camera.near = Math.max(0.1, -lightBounds.max.z - margin);
        camera.far = Math.max(camera.near + 1, -lightBounds.min.z + margin);
        camera.updateProjectionMatrix();
    }

    sync () {
        if (this.disposed) return;
        const enabled = this.settings.shadows;
        if (!enabled) {
            if (this.activeShadows) this.restoreFlags();
            this.activeShadows = false;
            return;
        }
        this.activeShadows = true;
        const currentMeshes = new Set();
        const currentLights = new Set();
        const shadowMaterials = new Set();
        const bounds = new Box3();
        this.scene.updateMatrixWorld(true);
        this.scene.traverse(object => {
            if (object.isMesh) {
                currentMeshes.add(object);
                if (!this.meshes.has(object)) {
                    this.meshes.set(object,
                        {cast: object.castShadow, receive: object.receiveShadow});
                }
                // Builtin planes are ground receivers. Having a zero-thickness
                // double-sided floor cast onto itself causes depth banding.
                const type = object.geometry && object.geometry.type;
                object.castShadow = type !== 'PlaneGeometry' || this.meshes.get(object).cast;
                object.receiveShadow = true;
                if (type === 'BoxGeometry' || type === 'SphereGeometry') {
                    const materials = Array.isArray(object.material) ? object.material : [object.material];
                    for (const material of materials) {
                        if (material && material.side === DoubleSide &&
                            (material.shadowSide === null || this.materials.has(material))) {
                            if (!this.materials.has(material)) this.materials.set(material, material.shadowSide);
                            material.shadowSide = BackSide;
                            shadowMaterials.add(material);
                        }
                    }
                }
            }
            if (object.isLight && object.shadow) currentLights.add(object);
        });
        bounds.setFromObject(this.scene);
        for (const [material, side] of this.materials) {
            if (!shadowMaterials.has(material)) {
                material.shadowSide = side;
                this.materials.delete(material);
            }
        }
        for (const [object] of this.meshes) if (!currentMeshes.has(object)) this.meshes.delete(object);
        for (const [light] of this.lights) if (!currentLights.has(light)) this.lights.delete(light);
        let count = 0;
        for (const light of currentLights) {
            if (!this.lights.has(light)) this.lights.set(light, {cast: light.castShadow});
            const cast = visible(light) && light.intensity > 0 && count++ < MAX_SHADOW_LIGHTS;
            light.castShadow = cast;
            if (!cast) {
                this.releaseShadow(light);
                continue;
            }
            const desired = profiles[this.settings.quality].shadowSize / (light.isPointLight ? 2 : 1);
            const max = (this.renderer.capabilities && this.renderer.capabilities.maxTextureSize) || 4096;
            const size = Math.min(max / (light.isPointLight ? 4 : 1), desired);
            if (light.shadow.mapSize.x !== size || light.shadow.mapSize.y !== size) {
                this.releaseShadow(light);
                light.shadow.mapSize.set(size, size);
            }
            light.shadow.bias = -0.0002;
            light.shadow.normalBias = 0.2;
            light.shadow.needsUpdate = true;
            this.fitDirectional(light, bounds);
            if (!light.isDirectionalLight && !bounds.isEmpty()) {
                const center = bounds.getCenter(new Vector3());
                const radius = bounds.getSize(new Vector3()).length() / 2;
                const distance = light.getWorldPosition(new Vector3()).distanceTo(center) + (radius * 2);
                light.shadow.camera.near = 0.1;
                light.shadow.camera.far = Math.max(1, light.distance || distance);
                light.shadow.camera.updateProjectionMatrix();
            }
        }
    }

    restoreFlags () {
        for (const [mesh, original] of this.meshes) {
            mesh.castShadow = original.cast;
            mesh.receiveShadow = original.receive;
        }
        for (const [light, original] of this.lights) {
            if (light.parent) this.releaseShadow(light);
            light.castShadow = original.cast;
        }
        this.meshes.clear();
        this.lights.clear();
        for (const [material, side] of this.materials) material.shadowSide = side;
        this.materials.clear();
    }

    dispose () {
        if (this.disposed) return;
        this.disposed = true;
        this.restoreFlags();
    }
}
