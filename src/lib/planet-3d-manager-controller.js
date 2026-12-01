import {Color, MathUtils} from 'three';
import {disposeModel} from './planet-3d-model-utils';
import {defaultState, normalizeState, readState} from './planet-3d-project-state';

const fixedNames = {scene: '主场景', camera: '主相机'};
const defaultRendering = {quality: 'balanced', resolutionScale: 1, exposure: 1, shadows: false, toneMapping: 'aces'};
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const json = value => JSON.parse(JSON.stringify(value));
const abort = () => Object.assign(new Error('3D 编辑操作已取消'), {name: 'AbortError'});
const cleanNumber = value => (Math.abs(value) < 1e-9 ? 0 : Math.round(value * 1e9) / 1e9);
const vector = value => ({x: cleanNumber(value[0]), y: cleanNumber(value[1]), z: cleanNumber(value[2])});
const array = value => [value.x, value.y, value.z];
const mergeVector = (previous, value) => array({...previous, ...value});
const hex = value => {
    if (!((Number.isInteger(value) && value >= 0 && value <= 0xffffff) ||
        (typeof value === 'string' && /^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(value)))) {
        throw new Error('颜色应为十六进制颜色');
    }
    return `#${new Color(value).getHexString()}`;
};
const validName = value => {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 128) {
        throw new Error('名称应为 1～128 个字符');
    }
    return value.trim();
};
export const entityId = (kind, name) => (fixedNames[kind] ? kind : `${kind}:${encodeURIComponent(name)}`);
const descriptor = id => {
    if (own(fixedNames, id)) return {kind: id, name: fixedNames[id]};
    const match = /^(model|light):(.*)$/.exec(id || '');
    if (!match) throw new Error('请选择有效的 3D 实体');
    return {kind: match[1], name: validName(decodeURIComponent(match[2]))};
};
const firstColor = object => {
    let color = '#ffffff';
    let found = false;
    object.traverse(node => {
        const material = Array.isArray(node.material) ? node.material[0] : node.material;
        if (!found && material && material.color) {
            color = `#${material.color.getHexString()}`;
            found = true;
        }
    });
    return color;
};
const sourceOf = object => {
    if (object.userData.planet3dSource) return json(object.userData.planet3dSource);
    const model = object.userData.planet3dModel;
    if (model && model.assetName) return {type: 'asset', assetName: model.assetName, size: model.fitSize || 100};
    const type = object.geometry && object.geometry.type;
    return {type: 'primitive',
        shape: type === 'SphereGeometry' ? 'sphere' : type === 'PlaneGeometry' ? 'plane' : 'box',
        color: firstColor(object)};
};
const toDataURL = bytes => {
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 4096) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 4096));
    }
    return `data:image/png;base64,${btoa(binary)}`;
};

export class Planet3DManagerController {
    constructor (extension) {
        this.extension = extension;
        this.queue = Promise.resolve();
        this.restoring = false;
        const state = readState(extension.runtime);
        this.selectedId = entityId(state.selection.kind, state.selection.name);
    }

    activeScene () {
        const scene = this.extension.scene;
        return scene && !scene.disposed ? scene : null;
    }
    guard (generation, scene = null, id = null, object = null) {
        if (generation !== this.extension.generation || (scene &&
            (scene !== this.extension.scene || scene.disposed))) throw abort();
        if (id && this.object(id, scene) !== object) throw new Error('实体已更换，请重新选择后再编辑');
    }
    object (id, scene = this.activeScene()) {
        if (!scene) throw new Error('请先创建 3D 场景');
        const {kind, name} = descriptor(id);
        const object = kind === 'scene' ? scene : kind === 'camera' ? scene.camera :
            kind === 'model' ? scene.objects.get(name) : scene.lights.lights.get(name);
        if (!object) throw new Error(`找不到${kind === 'light' ? '光源' : '模型'}「${name}」`);
        return object;
    }
    notify () {
        this.extension.runtime.emit('PLANET_3D_MANAGER_CHANGED');
    }
    async commit (generation, persist = true) {
        this.guard(generation);
        if (persist && !this.restoring && this.extension.persistManagerState) {
            await this.extension.persistManagerState();
        }
        this.guard(generation);
        this.notify();
    }
    enqueue (operation) {
        const generation = this.extension.generation;
        const pending = this.queue.catch(() => {}).then(() => {
            this.guard(generation);
            return operation(generation);
        });
        this.queue = pending.catch(() => {});
        return pending;
    }
    mutate (operation) {
        return this.enqueue(generation => this.extension.withScene(async scene => {
            this.guard(generation, scene);
            const result = await operation(scene, generation);
            this.guard(generation, scene);
            await this.commit(generation);
            return result;
        }, true));
    }

    list () {
        const scene = this.activeScene();
        const rows = ['scene', 'camera'].map(kind => ({id: kind,
            kind,
            name: fixedNames[kind],
            type: kind,
            visible: Boolean(scene),
            exists: Boolean(scene)}));
        if (!scene) return rows;
        for (const [name, object] of scene.objects) {
            const source = sourceOf(object);
            rows.push({id: entityId('model', name),
                kind: 'model',
                name,
                visible: object.visible,
                exists: true,
                type: source.type === 'primitive' ? source.shape : 'asset'});
        }
        for (const [name, light] of scene.lights.lights) {
            rows.push({id: entityId('light', name),
                kind: 'light',
                name,
                type: light.userData.planet3dLightType,
                visible: light.visible,
                exists: true});
        }
        return rows;
    }
    read (id = this.selectedId) {
        const row = this.list().find(item => item.id === id);
        if (!row) throw new Error('请选择有效的 3D 实体');
        const scene = this.activeScene();
        const defaults = defaultState();
        if (row.kind === 'scene') {
            const environment = scene && scene.environment;
            return {...row,
                background: environment ? `#${environment.solidColor.getHexString()}` :
                    defaults.scene.backgroundColor,
                rendering: json((scene && scene.renderSettings) || defaults.scene.rendering || defaultRendering),
                lighting: {ambient: scene ? scene.ambient.intensity : 1.5,
                    directional: scene ? scene.light.intensity : 3,
                    position: vector(scene ? scene.light.position.toArray() : [200, 400, 300])},
                environment: {mode: environment ? environment.mode : 'sky',
                    intensity: environment ? environment.intensity : 1,
                    rotation: environment ? environment.rotation : 0,
                    elevation: environment ? environment.elevation : 35,
                    azimuth: environment ? environment.azimuth : 135,
                    assetName: (environment && environment.assetName) || '',
                    asBackground: Boolean(environment && environment.backgroundMode === 'hdr')}};
        }
        if (row.kind === 'camera') {
            const state = scene ? {position: scene.camera.position.toArray(),
                target: scene.cameraControl.target.toArray(),
                angles: Object.values(scene.cameraControl.getAngles()),
                fov: scene.camera.fov,
                near: scene.camera.near,
                far: scene.camera.far,
                mouseMode: scene.cameraControl.mode} : defaults.camera;
            return {...row,
                ...state,
                position: vector(state.position),
                target: vector(state.target),
                angles: {yaw: cleanNumber(state.angles[0]),
                    pitch: cleanNumber(state.angles[1]),
                    roll: cleanNumber(state.angles[2])}};
        }
        const object = this.object(id, scene);
        if (row.kind === 'model') {
            const source = sourceOf(object);
            const parts = [];
            object.traverse(node => {
                if (node.isMesh) parts.push({id: `part:${parts.length}`, name: node.name || `部件 ${parts.length + 1}`});
            });
            return {...row,
                position: vector(object.position.toArray()),
                rotation: vector([object.rotation.x, object.rotation.y, object.rotation.z].map(MathUtils.radToDeg)),
                scale: vector(object.scale.toArray()),
                color: firstColor(object),
                primitive: source.shape || '',
                assetName: source.assetName || '',
                size: source.size || 100,
                source,
                parts,
                metadata: json(object.userData.planet3dModel || {})};
        }
        return {...row,
            position: vector(object.position.toArray()),
            target: vector(object.target ? object.target.position.toArray() : [0, 0, 0]),
            color: `#${object.color.getHexString()}`,
            intensity: object.intensity,
            distance: object.distance || 0,
            decay: typeof object.decay === 'number' ? object.decay : 2,
            angle: typeof object.angle === 'number' ? cleanNumber(MathUtils.radToDeg(object.angle)) : 45,
            penumbra: object.penumbra || 0};
    }
    async select (id) {
        const generation = this.extension.generation;
        this.read(id);
        this.selectedId = id;
        await this.commit(generation);
        return id;
    }
    createScene () {
        return this.enqueue(async () => {
            const pending = this.extension.createScene();
            const generation = this.extension.generation;
            await pending;
            this.guard(generation);
            if (!this.activeScene()) throw new Error(this.extension.lastResult || '场景创建失败');
            this.selectedId = 'scene';
            await this.commit(generation);
            return 'scene';
        });
    }
    closeScene () {
        return this.enqueue(async () => {
            this.extension.closeScene();
            const generation = this.extension.generation;
            this.selectedId = 'scene';
            await this.commit(generation);
            return 'scene';
        });
    }
    uniqueName (kind, preferred, scene) {
        const registry = kind === 'model' ? scene.objects : scene.lights.lights;
        const base = validName(preferred);
        let result = base;
        let index = 2;
        while (registry.has(result)) result = `${base.slice(0, 116)} (${index++})`;
        return result;
    }
    available (kind, name, scene, previous = null) {
        name = validName(name);
        const registry = kind === 'model' ? scene.objects : scene.lights.lights;
        if (name !== previous && registry.has(name)) throw new Error(`名称「${name}」已存在`);
        return name;
    }
    createPrimitive ({name, shape = 'box', color = '#379bd6'} = {}) {
        return this.mutate(scene => {
            const objectName = name ? this.available('model', name, scene) : this.uniqueName('model', '物体1', scene);
            const state = normalizeState({...defaultState(),
                objects: [{name: objectName,
                    source: {type: 'primitive', shape, color}}]}).objects[0];
            scene.createObject(objectName, state.source.shape, new Color(state.source.color).getHex());
            scene.object(objectName).userData.planet3dSource = state.source;
            this.selectedId = entityId('model', objectName);
            return this.selectedId;
        });
    }
    async assetObject (scene, generation, source, name) {
        const job = this.extension.newModelJob();
        let object;
        let attached = false;
        try {
            const module = await this.extension.loadModels();
            this.guard(generation, scene);
            const parsed = await module.parseModel({...this.extension.modelAssets.get(source.assetName),
                signal: job.controller.signal});
            object = parsed.object;
            this.guard(generation, scene);
            object = module.fitModel(object, source.size);
            object.userData.planet3dSource = json(source);
            this.available('model', name, scene);
            scene.addModel(name, object, {...parsed.metadata, assetName: source.assetName, fitSize: source.size});
            attached = true;
            return object;
        } finally {
            this.extension.modelJobs.delete(job);
            if (object && !attached) disposeModel(object);
        }
    }
    createAsset ({name, assetName, size = 100}) {
        return this.mutate(async (scene, generation) => {
            const objectName = name ? this.available('model', name, scene) : this.uniqueName('model', assetName, scene);
            const state = normalizeState({...defaultState(),
                objects: [{name: objectName,
                    source: {type: 'asset', assetName, size}}]}).objects[0];
            await this.assetObject(scene, generation, state.source, objectName);
            this.selectedId = entityId('model', objectName);
            return this.selectedId;
        });
    }
    createLight ({name, type = 'point', color = '#ffffff', intensity} = {}) {
        return this.mutate(scene => {
            const lightName = name ? this.available('light', name, scene) : this.uniqueName('light', '光源1', scene);
            const light = normalizeState({...defaultState(),
                lights: [{name: lightName,
                    type,
                    color,
                    intensity: typeof intensity === 'undefined' ?
                        (['point', 'spot'].includes(type) ? 100000 : 1) : intensity}]
            }).lights[0];
            scene.lights.create(lightName, light.type, light.color, light.intensity);
            this.selectedId = entityId('light', lightName);
            return this.selectedId;
        });
    }
    moveOverrides (oldName, newName = null) {
        const runtime = this.extension.runtime;
        const storage = runtime.extensionStorage || {};
        const extension = storage.planet3d || {};
        const previous = extension.materialOverrides || {};
        if (!own(previous, oldName)) return;
        const overrides = {...previous};
        if (newName) overrides[newName] = overrides[oldName];
        delete overrides[oldName];
        runtime.extensionStorage = {...storage, planet3d: {...extension, materialOverrides: overrides}};
        if (runtime.emitProjectChanged) runtime.emitProjectChanged();
    }
    renameNow (id, requested, scene) {
        const {kind, name} = descriptor(id);
        if (!['model', 'light'].includes(kind)) throw new Error('主场景和主相机的名称固定');
        const next = this.available(kind, requested, scene, name);
        const object = this.object(id, scene);
        if (name !== next) {
            const registry = kind === 'model' ? scene.objects : scene.lights.lights;
            registry.delete(name);
            registry.set(next, object);
            object.name = kind === 'model' ? next : `planet3d:light:${next}`;
            if (kind === 'model') this.moveOverrides(name, next);
            else object.userData.planet3dName = next;
            scene.invalidate(kind, next);
        }
        const nextId = entityId(kind, next);
        if (this.selectedId === id) this.selectedId = nextId;
        return nextId;
    }
    rename (id, name) {
        return this.mutate(scene => this.renameNow(id, name, scene));
    }
    delete (id) {
        return this.mutate(scene => {
            const {kind, name} = descriptor(id);
            this.object(id, scene);
            if (kind === 'model') {
                scene.deleteObject(name);
                this.moveOverrides(name);
            } else if (kind === 'light') scene.lights.delete(name);
            else throw new Error('主场景和主相机不能删除，请使用关闭场景');
            if (this.selectedId === id) this.selectedId = 'scene';
            return true;
        });
    }
    duplicate (id, requested) {
        return this.mutate(async (scene, generation) => {
            const {kind, name} = descriptor(id);
            const original = this.object(id, scene);
            if (!['model', 'light'].includes(kind)) throw new Error('只能复制模型或光源');
            const next = requested ? this.available(kind, requested, scene) : this.uniqueName(kind, `${name}副本`, scene);
            if (kind === 'model') {
                const editing = await this.extension.loadEditing();
                this.guard(generation, scene, id, original);
                const cloned = await editing.cloneModel(original);
                try {
                    this.guard(generation, scene, id, original);
                    this.available('model', next, scene);
                    scene.addModel(next, cloned);
                } catch (error) {
                    disposeModel(cloned);
                    throw error;
                }
            } else {
                const light = this.read(id);
                scene.lights.create(next, light.type, light.color, light.intensity);
                this.applyLight(scene, next, light);
            }
            this.selectedId = entityId(kind, next);
            return this.selectedId;
        });
    }
    applyLight (scene, name, state) {
        scene.lights.setPosition(name, ...array(state.position));
        const light = scene.lights.get(name);
        if (light.target) scene.lights.setTarget(name, ...array(state.target));
        scene.lights.setColor(name, state.color);
        scene.lights.setIntensity(name, state.intensity);
        if (light.isPointLight || light.isSpotLight) scene.lights.setRange(name, state.distance, state.decay);
        if (light.isSpotLight) scene.lights.setSpot(name, state.angle, state.penumbra);
        scene.lights.setVisible(name, state.visible);
    }
    async applyEnvironment (scene, generation, state) {
        // Keep the authored fallback color even while a texture is visible.
        // Calling setBackground here would replace the HDR/sky background.
        scene.environment.solidColor.set(state.backgroundColor);
        if (state.environmentMode === 'hdr') {
            await this.extension.setEnvironment({ENVIRONMENT: state.environmentName,
                MODE: state.environmentBackground ? 'background' : 'lighting'});
            this.guard(generation, scene);
            if (scene.environment.mode !== 'hdr' || scene.environment.assetName !== state.environmentName) {
                throw new Error(this.extension.lastResult || 'HDR 环境载入失败');
            }
        } else {
            if (state.environmentMode === 'off') scene.environment.clearEnvironment();
            else scene.environment.setSky(state.elevation, state.azimuth);
            scene.environment.assetName = '';
        }
        scene.environment.setIntensity(state.intensity);
        scene.environment.setRotation(state.rotation);
        if (state.backgroundMode === 'solid') scene.setBackground(new Color(state.backgroundColor).getHex());
    }
    update (id, patch) {
        return this.mutate(async (scene, generation) => {
            const previous = this.read(id);
            const {kind, name} = descriptor(id);
            const object = this.object(id, scene);
            if (own(patch, 'name')) {
                if (!['model', 'light'].includes(kind)) throw new Error('主场景和主相机的名称固定');
                this.available(kind, patch.name, scene, name);
            }
            if (kind === 'model') {
                const entry = normalizeState({...defaultState(),
                    objects: [{name,
                        source: sourceOf(object),
                        position: mergeVector(previous.position, patch.position),
                        rotation: mergeVector(previous.rotation, patch.rotation),
                        scale: mergeVector(previous.scale, patch.scale),
                        visible: own(patch, 'visible') ? patch.visible :
                            previous.visible}]}).objects[0];
                const color = own(patch, 'color') ? hex(patch.color) : null;
                scene.setPosition(name, ...entry.position);
                scene.setRotation(name, ...entry.rotation);
                scene.setScale(name, ...entry.scale);
                scene.setVisible(name, entry.visible);
                if (color) scene.setColor(name, new Color(color).getHex());
            } else if (kind === 'camera') {
                const camera = normalizeState({...defaultState(),
                    camera: {...previous,
                        ...patch,
                        position: mergeVector(previous.position, patch.position),
                        target: mergeVector(previous.target, patch.target),
                        angles: {...previous.angles, ...patch.angles}}}).camera;
                scene.cameraControl.setProjection(camera.fov, camera.near, camera.far);
                scene.cameraControl.setPosition(...camera.position);
                const previousAngles = [previous.angles.yaw, previous.angles.pitch, previous.angles.roll];
                const targetChanged = camera.target.some((value, index) => value !== array(previous.target)[index]);
                const anglesChanged = camera.angles.some((value, index) => value !== previousAngles[index]);
                if (targetChanged && !anglesChanged) scene.cameraControl.setTarget(...camera.target);
                else if (anglesChanged) {
                    scene.cameraControl.setAngles(...camera.angles);
                    if (targetChanged) scene.cameraControl.target.set(...camera.target);
                } else if (patch.target && !patch.angles) scene.cameraControl.setTarget(...camera.target);
                scene.cameraControl.setMouseControl(camera.mouseMode);
            } else if (kind === 'light') {
                const state = normalizeState({...defaultState(),
                    lights: [{...previous,
                        ...patch,
                        name,
                        position: mergeVector(previous.position, patch.position),
                        target: mergeVector(previous.target, patch.target)}]}).lights[0];
                if (state.type !== previous.type) scene.lights.create(name, state.type, state.color, state.intensity);
                this.applyLight(scene, name, {...state,
                    position: vector(state.position),
                    target: vector(state.target)});
            } else {
                const environment = {...previous.environment, ...patch.environment};
                const lighting = {...previous.lighting, ...patch.lighting};
                const state = normalizeState({...defaultState(),
                    scene: {enabled: true,
                        environmentMode: environment.mode,
                        backgroundMode: scene.environment.backgroundMode,
                        backgroundColor: own(patch, 'background') ? patch.background : previous.background,
                        elevation: environment.elevation,
                        azimuth: environment.azimuth,
                        environmentName: environment.assetName,
                        environmentBackground: environment.asBackground,
                        intensity: environment.intensity,
                        rotation: environment.rotation,
                        ambientIntensity: lighting.ambient,
                        directionalIntensity: lighting.directional,
                        lightPosition: mergeVector(previous.lighting.position, lighting.position),
                        rendering: {...previous.rendering, ...patch.rendering}}}).scene;
                const modeChanged = environment.mode !== previous.environment.mode;
                const skyChanged = environment.mode === 'sky' &&
                    (environment.elevation !== previous.environment.elevation ||
                        environment.azimuth !== previous.environment.azimuth);
                const hdrChanged = environment.mode === 'hdr' &&
                    (environment.assetName !== previous.environment.assetName ||
                        environment.asBackground !== previous.environment.asBackground);
                if (modeChanged || skyChanged || hdrChanged) {
                    if (state.environmentBackground && state.environmentMode === 'hdr') state.backgroundMode = 'hdr';
                    else if (modeChanged && state.environmentMode === 'sky') state.backgroundMode = 'sky';
                    await this.applyEnvironment(scene, generation, state);
                } else if (patch.environment) {
                    scene.environment.setIntensity(state.intensity);
                    scene.environment.setRotation(state.rotation);
                }
                if (own(patch, 'background') && state.backgroundColor !== previous.background) {
                    scene.setBackground(new Color(state.backgroundColor).getHex());
                }
                if (patch.rendering) scene.setRenderSettings(state.rendering);
                if (patch.lighting) {
                    scene.setLighting(state.ambientIntensity, state.directionalIntensity);
                    scene.setLightPosition(...state.lightPosition);
                }
            }
            this.guard(generation, scene);
            return own(patch, 'name') ? this.renameNow(id, patch.name, scene) : id;
        });
    }
    focus (id) {
        return this.mutate(scene => {
            const {kind} = descriptor(id);
            const object = this.object(id, scene);
            if (kind === 'model') scene.cameraControl.focusObject(object, 1.3);
            else if (kind === 'light') {
                const center = object.position;
                scene.cameraControl.setPosition(center.x + 200, center.y + 150, center.z + 250);
                scene.cameraControl.setTarget(center.x, center.y, center.z);
            } else if (kind === 'scene' && scene.objects.size) scene.cameraControl.focusObject(scene.scene, 1.3);
            this.selectedId = id;
            return id;
        });
    }
    async snapshot (id) {
        const generation = this.extension.generation;
        const scene = this.activeScene();
        const object = this.object(id, scene);
        const {kind, name} = descriptor(id);
        const result = await scene.snapshots.capture(kind, name);
        this.guard(generation, scene, id, object);
        return toDataURL(result.data);
    }
    async openMaterial (id) {
        const generation = this.extension.generation;
        if (descriptor(id).kind !== 'model') throw new Error('请选择模型后编辑材质');
        const scene = this.activeScene();
        const object = this.object(id, scene);
        this.selectedId = id;
        await this.extension.openMaterialEditor();
        this.guard(generation, scene, id, object);
        await this.commit(generation);
    }

    async snapshotState () {
        const generation = this.extension.generation;
        const scene = this.activeScene();
        const state = defaultState();
        state.selection = descriptor(this.selectedId);
        if (!scene) return normalizeState(state);
        const materials = scene.objects.size && this.extension.materialTools ?
            await this.extension.materialTools() : null;
        this.guard(generation, scene);
        const environment = scene.environment;
        const lighting = this.read('scene').lighting;
        state.scene = {enabled: true,
            environmentMode: environment.mode,
            backgroundMode: environment.backgroundMode,
            backgroundColor: `#${environment.solidColor.getHexString()}`,
            elevation: typeof environment.elevation === 'number' ? environment.elevation : 35,
            azimuth: typeof environment.azimuth === 'number' ? environment.azimuth : 135,
            environmentName: environment.assetName || '',
            environmentBackground: environment.backgroundMode === 'hdr',
            intensity: environment.intensity,
            rotation: environment.rotation,
            ambientIntensity: lighting.ambient,
            directionalIntensity: lighting.directional,
            lightPosition: array(lighting.position),
            rendering: this.read('scene').rendering};
        const camera = this.read('camera');
        state.camera = {...camera,
            position: array(camera.position),
            target: array(camera.target),
            angles: [camera.angles.yaw, camera.angles.pitch, camera.angles.roll]};
        for (const [name, object] of scene.objects) {
            const entry = {name,
                source: sourceOf(object),
                position: object.position.toArray().map(cleanNumber),
                rotation: [object.rotation.x, object.rotation.y, object.rotation.z]
                    .map(value => cleanNumber(MathUtils.radToDeg(value))),
                scale: object.scale.toArray().map(cleanNumber),
                visible: object.visible};
            if (materials && materials.listMaterialParts) {
                entry.materialOverrides = Object.fromEntries(materials.listMaterialParts(object).map(part =>
                    [part.slotId, materials.readMaterial(object, part.slotId)]));
            }
            state.objects.push(entry);
        }
        for (const [name] of scene.lights.lights) {
            const light = this.read(entityId('light', name));
            state.lights.push({...light, position: array(light.position), target: array(light.target)});
        }
        return normalizeState(state);
    }
    restore (input) {
        const state = normalizeState(input);
        return this.enqueue(async generation => {
            this.restoring = true;
            try {
                if (!state.scene.enabled) {
                    if (this.activeScene()) this.extension.closeScene();
                    this.selectedId = entityId(state.selection.kind, state.selection.name);
                    this.notify();
                    return;
                }
                await this.extension.withScene(async scene => {
                    this.guard(generation, scene);
                    scene.clear();
                    scene.lights.clear();
                    await this.applyEnvironment(scene, generation, state.scene);
                    this.guard(generation, scene);
                    for (const entry of state.objects) {
                        this.guard(generation, scene);
                        if (entry.source.type === 'asset') {
                            await this.assetObject(scene, generation, entry.source, entry.name);
                        } else {
                            scene.createObject(entry.name, entry.source.shape, new Color(entry.source.color).getHex());
                            scene.object(entry.name).userData.planet3dSource = json(entry.source);
                        }
                        this.guard(generation, scene);
                        scene.setPosition(entry.name, ...entry.position);
                        scene.setRotation(entry.name, ...entry.rotation);
                        scene.setScale(entry.name, ...entry.scale);
                        scene.setVisible(entry.name, entry.visible);
                        for (const [part, material] of Object.entries(entry.materialOverrides || {})) {
                            await this.extension.applyMaterialState(entry.name, part, material, false, scene);
                            this.guard(generation, scene);
                        }
                    }
                    for (const entry of state.lights) {
                        scene.lights.create(entry.name, entry.type, entry.color, entry.intensity);
                        this.applyLight(scene, entry.name, {...entry,
                            position: vector(entry.position),
                            target: vector(entry.target)});
                    }
                    scene.cameraControl.setProjection(state.camera.fov, state.camera.near, state.camera.far);
                    scene.cameraControl.setPosition(...state.camera.position);
                    scene.cameraControl.setTarget(...state.camera.target);
                    scene.cameraControl.setAngles(...state.camera.angles);
                    // Restore the saved orbit center exactly; reconstructing it
                    // from rounded Euler angles otherwise accumulates drift.
                    scene.cameraControl.target.set(...state.camera.target);
                    scene.cameraControl.setMouseControl(state.camera.mouseMode);
                    if (state.scene.rendering) scene.setRenderSettings(state.scene.rendering);
                    scene.setLighting(state.scene.ambientIntensity, state.scene.directionalIntensity);
                    scene.setLightPosition(...state.scene.lightPosition);
                    this.selectedId = entityId(state.selection.kind, state.selection.name);
                    if (!this.list().some(row => row.id === this.selectedId)) this.selectedId = 'scene';
                    this.guard(generation, scene);
                    this.notify();
                }, true);
            } finally {
                this.restoring = false;
            }
        });
    }
}

export default Planet3DManagerController;
