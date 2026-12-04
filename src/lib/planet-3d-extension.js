import BlockType from 'scratch-vm/src/extension-support/block-type';
import ArgumentType from 'scratch-vm/src/extension-support/argument-type';
import Cast from 'scratch-vm/src/util/cast';
import planet3DIcon from './libraries/extensions/planet3d/planet3d.svg';
import {PLANET_3D_EXTENSION_ID} from './planet-project-platform';
import {Planet3DModelAssets, pickModelFiles} from './planet-3d-model-assets';
import {fetchModelBundle, fetchTextureBundle, fetchEnvironmentBundle} from './planet-3d-model-fetch';
import {Planet3DTextureAssets, pickTextureFile, parseTexture, disposeTexture} from './planet-3d-texture-assets';
import {materialOverrides, saveMaterialOverride} from './planet-3d-material-state';
import {Planet3DEnvironmentAssets, pickHDRFile} from './planet-3d-environment-assets';
import {readState, saveState, hasStored3DState} from './planet-3d-project-state';
import {legacyPlaceholders} from './planet-3d-legacy-roles';

export {PLANET_3D_EXTENSION_ID, planet3DIcon};
const managerOpcode = 'resourceManager';
export const MANAGER_BLOCK_TYPE = `${PLANET_3D_EXTENSION_ID}_${managerOpcode}`;
export const MANAGER_REQUEST_EVENT = 'PLANET_3D_MANAGER_REQUEST';
export const MANAGER_OPEN_EVENT = 'PLANET_3D_MANAGER_OPEN';
const installed = new WeakSet();
const loadSceneModule = () => import(/* webpackChunkName: "planet-3d" */ './planet-3d-scene');
const loadModelModule = () => import(/* webpackChunkName: "planet-3d-models" */ './planet-3d-model-loader');
const loadEditModule = () => import(/* webpackChunkName: "planet-3d-edit" */ './planet-3d-object-edit');
const loadMaterialModule = () => import(/* webpackChunkName: "planet-3d-materials" */ './planet-3d-materials');
const loadPreviewModule = () => import(
    /* webpackChunkName: "planet-3d-material-preview" */ './planet-3d-material-preview'
);
const loadHDRModule = () => import(/* webpackChunkName: "planet-3d-hdr" */ './planet-3d-hdr-loader');
const loadManagerModule = () => import(/* webpackChunkName: "planet-3d-manager" */ './planet-3d-manager-controller');
const legacyBinding = target => {
    const storage = target && target.extensionStorage && target.extensionStorage.planet3d;
    const binding = storage && storage.binding;
    return binding && binding.version === 1 && ['scene', 'camera', 'model', 'light'].includes(binding.kind) &&
        typeof binding.name === 'string' ? binding : null;
};
const number = (value, min = -1000000, max = 1000000) => {
    const result = Cast.toNumber(value);
    return Number.isFinite(result) ? Math.min(max, Math.max(min, result)) : 0;
};
const name = value => Cast.toString(value).trim()
    .slice(0, 128) || '物体1';
const axis = value => (['x', 'y', 'z'].includes(value) ? value : 'x');
const color = value => {
    const rgb = Cast.toRgbColorObject(value);
    return (rgb.r << 16) | (rgb.g << 8) | rgb.b;
};

export class Planet3DExtension {
    constructor (runtime, options = {}) {
        this.runtime = runtime;
        this.loadManager = options.loadManager || loadManagerModule;
        this.manager = null;
        this.managerPromise = null;
        this.managerUpdateTimer = null;
        this.managerRestore = null;
        this.loadScene = options.loadScene || loadSceneModule;
        this.loadModels = options.loadModels || loadModelModule;
        this.loadEditing = options.loadEditing || loadEditModule;
        this.loadMaterials = options.loadMaterials || loadMaterialModule;
        this.loadPreview = options.loadPreview || loadPreviewModule;
        this.loadHDR = options.loadHDR || loadHDRModule;
        this.pickHDR = options.pickHDR || pickHDRFile;
        this.environmentAssets = new Planet3DEnvironmentAssets(runtime);
        this.environmentImporting = null;
        this.environmentVersion = 0;
        this.pickTexture = options.pickTexture || pickTextureFile;
        this.materialModule = null;
        this.textureAssets = new Planet3DTextureAssets(runtime);
        this.pickFiles = options.pickFiles || pickModelFiles;
        this.modelAssets = new Planet3DModelAssets(runtime);
        this.modelMetadata = new Map();
        this.modelJobs = new Set();
        this.importing = null;
        this.textureImporting = null;
        this.modelStatus = '尚未导入资源';
        this.scene = null;
        this.pendingScene = null;
        this.generation = 0;
        this.lastResult = '尚未创建 3D 场景';
        this.reset = () => {
            this.generation++;
            if (this.managerUpdateTimer !== null) clearTimeout(this.managerUpdateTimer);
            this.managerUpdateTimer = null;
            this.managerRestore = null;
            this.managerPromise = null;
            this.environmentVersion++;
            for (const job of this.modelJobs) job.controller.abort();
            this.modelJobs.clear();
            this.importing = null;
            this.textureImporting = null;
            this.environmentImporting = null;
            this.pendingScene = null;
            if (this.scene) this.scene.dispose();
            this.scene = null;
            this.lastResult = '3D 场景已清理';
            this.runtime.emit('PLANET_3D_MANAGER_CHANGED');
        };
        // Runtime instances and builtin extensions are reused across project imports.
        // Keep these listeners, but release every scene-owned listener and GPU object on reset.
        runtime.on('PROJECT_STOP_ALL', () => {
            this.reset();
            this.restoreManagerState();
        });
        const projectReset = () => {
            this.reset();
            this.manager = null;
            this.managerPromise = null;
            this.modelMetadata.clear();
            this.modelStatus = '资源随作品保存，可从对应菜单中选择';
            this.restoreManagerState();
        };
        runtime.on('PROJECT_LOADED', projectReset);
        runtime.on('RUNTIME_DISPOSED', this.reset);
        runtime.on(MANAGER_REQUEST_EVENT, token => this.openManager(token));
    }

    managerTools () {
        if (this.manager) return Promise.resolve(this.manager);
        if (!this.managerPromise) {
            const generation = this.generation;
            const pending = this.loadManager().then(module => {
                if (generation !== this.generation) throw new Error('3D 管理器初始化已取消');
                this.manager = new module.default(this);
                return this.manager;
            })
                .catch(error => {
                    if (this.managerPromise === pending) this.managerPromise = null;
                    throw error;
                });
            this.managerPromise = pending;
        }
        return this.managerPromise;
    }

    requestManagerRefresh () {
        if (!this.manager || this.managerUpdateTimer !== null) return;
        this.managerUpdateTimer = setTimeout(() => {
            this.managerUpdateTimer = null;
            this.runtime.emit('PLANET_3D_MANAGER_CHANGED');
        }, 100);
    }

    async persistManagerState () {
        const generation = this.generation;
        if (!this.manager) return;
        const state = await this.manager.snapshotState();
        if (generation === this.generation) return saveState(this.runtime, state);
    }

    restoreManagerState () {
        if (this.managerRestore) return this.managerRestore;
        if (!this.runtime.renderer || !hasStored3DState(this.runtime)) return Promise.resolve();
        const stage = this.runtime.getTargetForStage && this.runtime.getTargetForStage();
        if (!stage) return Promise.resolve();
        const state = readState(this.runtime);
        if (!state.scene.enabled) return Promise.resolve();
        const generation = this.generation;
        const pending = this.managerTools().then(manager => {
            if (generation !== this.generation || this.runtime.getTargetForStage() !== stage) return;
            return manager.restore(state);
        })
            .catch(error => {
                if (generation === this.generation) this.lastResult = error.message || '3D 场景恢复失败';
            })
            .finally(() => {
                if (this.managerRestore === pending) this.managerRestore = null;
            });
        this.managerRestore = pending;
        return pending;
    }

    async openManager (token = null) {
        const generation = this.generation;
        try {
            await this.restoreManagerState();
            const manager = await this.managerTools();
            if (generation !== this.generation) return;
            if (token === null) this.runtime.emit(MANAGER_OPEN_EVENT, manager);
            else this.runtime.emit(MANAGER_OPEN_EVENT, manager, token);
        } catch (error) {
            if (generation === this.generation) this.lastResult = error.message || '3D 管理器暂不可用';
        }
    }

    resourceManager () {
        // The Blockly editor handles clicks; running a project has no editor-side effects.
    }

    legacyRoleCount () {
        return legacyPlaceholders(this.runtime).length;
    }

    cleanupLegacyRoles () {
        const vm = this.runtime.planet3DVM;
        if (!vm || !vm.deleteSprite) return Promise.resolve(0);
        let count = 0;
        for (const target of legacyPlaceholders(this.runtime)) {
            vm.deleteSprite(target.id);
            count++;
        }
        this.runtime.emit('PLANET_3D_MANAGER_CHANGED');
        return Promise.resolve(count);
    }

    getInfo () {
        return {
            id: PLANET_3D_EXTENSION_ID,
            name: '3D 创作',
            color1: '#247b9e',
            color2: '#1e6886',
            color3: '#18556d',
            menuIconURI: planet3DIcon,
            blockIconURI: planet3DIcon,
            blocks: [
                {blockType: BlockType.LABEL, text: '3D 场景'},
                {opcode: 'createScene', blockType: BlockType.COMMAND, text: '创建 3D 场景'},
                {opcode: 'clearScene', blockType: BlockType.COMMAND, text: '删除所有 3D 物体'},
                {opcode: 'closeScene', blockType: BlockType.COMMAND, text: '关闭 3D 场景'},
                {blockType: BlockType.LABEL, text: '3D 模型'},
                {opcode: managerOpcode, blockType: BlockType.COMMAND, text: '打开 3D 资源管理器', isTerminal: true},
                {opcode: 'createObject',
                    blockType: BlockType.COMMAND,
                    text: '创建 3D [SHAPE] 名称 [NAME] 颜色 [COLOR]',
                    arguments: {
                        SHAPE: {type: ArgumentType.STRING, menu: 'shapes', defaultValue: 'box'},
                        NAME: {type: ArgumentType.STRING, defaultValue: '物体1'},
                        COLOR: {type: ArgumentType.COLOR, defaultValue: '#379bd6'}
                    }},
                {opcode: 'setPosition',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 物体 [NAME] 移到 x [X] y [Y] z [Z]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '物体1'},
                        X: {type: ArgumentType.NUMBER, defaultValue: 0},
                        Y: {type: ArgumentType.NUMBER, defaultValue: 0},
                        Z: {type: ArgumentType.NUMBER, defaultValue: 0}
                    }},
                {opcode: 'move',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 物体 [NAME] 移动 x [X] y [Y] z [Z]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '物体1'},
                        X: {type: ArgumentType.NUMBER, defaultValue: 10},
                        Y: {type: ArgumentType.NUMBER, defaultValue: 0},
                        Z: {type: ArgumentType.NUMBER, defaultValue: 0}
                    }},
                {opcode: 'setRotation',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 物体 [NAME] 旋转角设为 x [X] y [Y] z [Z]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '物体1'},
                        X: {type: ArgumentType.NUMBER, defaultValue: 0},
                        Y: {type: ArgumentType.NUMBER, defaultValue: 0},
                        Z: {type: ArgumentType.NUMBER, defaultValue: 0}
                    }},
                {opcode: 'turn',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 物体 [NAME] 绕 [AXIS] 轴旋转 [DEGREES] 度',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '物体1'},
                        AXIS: {type: ArgumentType.STRING, menu: 'axes', defaultValue: 'y'},
                        DEGREES: {type: ArgumentType.NUMBER, defaultValue: 15}
                    }},
                {opcode: 'setScale',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 物体 [NAME] 缩放设为 x [X] y [Y] z [Z]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '物体1'},
                        X: {type: ArgumentType.NUMBER, defaultValue: 1},
                        Y: {type: ArgumentType.NUMBER, defaultValue: 1},
                        Z: {type: ArgumentType.NUMBER, defaultValue: 1}
                    }},
                {opcode: 'setColor',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 物体 [NAME] 颜色设为 [COLOR]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '物体1'},
                        COLOR: {type: ArgumentType.COLOR, defaultValue: '#e7a23a'}
                    }},
                {opcode: 'setVisible',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 物体 [NAME] 设为 [VISIBLE]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '物体1'},
                        VISIBLE: {type: ArgumentType.STRING, menu: 'visibility', defaultValue: 'show'}
                    }},
                {opcode: 'deleteObject',
                    blockType: BlockType.COMMAND,
                    text: '删除 3D 物体 [NAME]',
                    arguments: {NAME: {type: ArgumentType.STRING, defaultValue: '物体1'}}},
                {opcode: 'objectExists',
                    blockType: BlockType.BOOLEAN,
                    text: '存在 3D 物体 [NAME]？',
                    disableMonitor: true,
                    arguments: {NAME: {type: ArgumentType.STRING, defaultValue: '物体1'}}},
                {opcode: 'position',
                    blockType: BlockType.REPORTER,
                    text: '物体 [NAME] 的 3D [AXIS] 坐标',
                    disableMonitor: true,
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '物体1'},
                        AXIS: {type: ArgumentType.STRING, menu: 'axes', defaultValue: 'x'}
                    }},
                '---',
                {blockType: BlockType.LABEL, text: '3D 镜头'},
                {opcode: 'setCamera',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 相机移到 x [X] y [Y] z [Z]',
                    arguments: {
                        X: {type: ArgumentType.NUMBER, defaultValue: 300},
                        Y: {type: ArgumentType.NUMBER, defaultValue: 220},
                        Z: {type: ArgumentType.NUMBER, defaultValue: 420}
                    }},
                {opcode: 'lookAt',
                    blockType: BlockType.COMMAND,
                    text: '让 3D 相机看向 x [X] y [Y] z [Z]',
                    arguments: {
                        X: {type: ArgumentType.NUMBER, defaultValue: 0},
                        Y: {type: ArgumentType.NUMBER, defaultValue: 0},
                        Z: {type: ArgumentType.NUMBER, defaultValue: 0}
                    }},
                {opcode: 'setMouseControl',
                    blockType: BlockType.COMMAND,
                    text: '将舞台鼠标控制设为 [MODE]',
                    arguments: {MODE: {type: ArgumentType.STRING, menu: 'cameraModes', defaultValue: 'orbit'}}},
                {opcode: 'moveCamera',
                    blockType: BlockType.COMMAND,
                    text: '让 3D 相机 [DIRECTION] [DISTANCE]',
                    arguments: {
                        DIRECTION: {type: ArgumentType.STRING, menu: 'cameraDirections', defaultValue: 'forward'},
                        DISTANCE: {type: ArgumentType.NUMBER, defaultValue: 20}
                    }},
                {opcode: 'rotateCamera',
                    blockType: BlockType.COMMAND,
                    text: '让 3D 相机向右转 [YAW] 度 抬头 [PITCH] 度',
                    arguments: {
                        YAW: {type: ArgumentType.NUMBER, defaultValue: 15},
                        PITCH: {type: ArgumentType.NUMBER, defaultValue: 0}
                    }},
                {opcode: 'setOrbitTarget',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 相机环绕中心设为 x [X] y [Y] z [Z]',
                    arguments: {
                        X: {type: ArgumentType.NUMBER, defaultValue: 0},
                        Y: {type: ArgumentType.NUMBER, defaultValue: 0},
                        Z: {type: ArgumentType.NUMBER, defaultValue: 0}
                    }},
                {opcode: 'orbitCamera',
                    blockType: BlockType.COMMAND,
                    text: '让 3D 相机绕中心水平转 [YAW] 度 垂直转 [PITCH] 度',
                    arguments: {
                        YAW: {type: ArgumentType.NUMBER, defaultValue: 15},
                        PITCH: {type: ArgumentType.NUMBER, defaultValue: 0}
                    }},
                {opcode: 'cameraPosition',
                    blockType: BlockType.REPORTER,
                    text: '相机的 3D [AXIS] 坐标',
                    disableMonitor: true,
                    arguments: {AXIS: {type: ArgumentType.STRING, menu: 'axes', defaultValue: 'z'}}},
                {opcode: 'setCameraAngles',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 相机朝向设为 向右 [YAW] 抬头 [PITCH] 侧倾 [ROLL] 度',
                    arguments: {
                        YAW: {type: ArgumentType.NUMBER, defaultValue: 0},
                        PITCH: {type: ArgumentType.NUMBER, defaultValue: 0},
                        ROLL: {type: ArgumentType.NUMBER, defaultValue: 0}
                    }},
                {opcode: 'setCameraProjection',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 相机视野设为 [FOV] 度 近裁剪 [NEAR] 远裁剪 [FAR]',
                    arguments: {
                        FOV: {type: ArgumentType.NUMBER, defaultValue: 45},
                        NEAR: {type: ArgumentType.NUMBER, defaultValue: 0.1},
                        FAR: {type: ArgumentType.NUMBER, defaultValue: 100000}
                    }},
                {opcode: 'focusObject',
                    blockType: BlockType.COMMAND,
                    text: '让 3D 相机对准物体 [NAME] 留白倍率 [PADDING]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '物体1'},
                        PADDING: {type: ArgumentType.NUMBER, defaultValue: 1.3}
                    }},
                {opcode: 'resetCamera', blockType: BlockType.COMMAND, text: '复位 3D 相机'},
                {opcode: 'cameraInfo',
                    blockType: BlockType.REPORTER,
                    text: '相机的 3D [PROPERTY]',
                    disableMonitor: true,
                    arguments: {PROPERTY: {type: ArgumentType.STRING, menu: 'cameraProperties', defaultValue: 'fov'}}},
                '---',
                {blockType: BlockType.LABEL, text: '3D 模型'},
                {blockType: BlockType.BUTTON, text: '导入本地模型及关联文件…', func: 'importLocalModel'},
                {blockType: BlockType.BUTTON, text: '从文件夹导入模型…', func: 'importModelFolder'},
                {blockType: BlockType.LABEL, text: `资源状态：${this.modelStatus.slice(0, 100)}`},
                {opcode: 'importModelURL',
                    blockType: BlockType.COMMAND,
                    text: '从网址 [URL] 导入 [FORMAT] 模型 保存为 [MODEL]',
                    arguments: {
                        URL: {type: ArgumentType.STRING, defaultValue: 'https://example.com/model.glb'},
                        FORMAT: {type: ArgumentType.STRING, menu: 'modelFormats', defaultValue: 'auto'},
                        MODEL: {type: ArgumentType.STRING, defaultValue: '模型1'}
                    }},
                {opcode: 'importModelText',
                    blockType: BlockType.COMMAND,
                    text: '解析 [FORMAT] 模型文本 [DATA] 保存为 [MODEL]',
                    arguments: {
                        FORMAT: {type: ArgumentType.STRING, menu: 'modelTextFormats', defaultValue: 'obj'},
                        DATA: {type: ArgumentType.STRING, defaultValue: 'v 0 0 0\nv 100 0 0\nv 0 100 0\nf 1 2 3'},
                        MODEL: {type: ArgumentType.STRING, defaultValue: '模型1'}
                    }},
                {opcode: 'createModel',
                    blockType: BlockType.COMMAND,
                    text: '从模型 [MODEL] 创建物体 [NAME] 初始大小 [SIZE]',
                    arguments: {
                        MODEL: {type: ArgumentType.STRING, menu: 'models', defaultValue: ''},
                        NAME: {type: ArgumentType.STRING, defaultValue: '模型物体1'},
                        SIZE: {type: ArgumentType.NUMBER, defaultValue: 100}
                    }},
                {opcode: 'hasModel',
                    blockType: BlockType.BOOLEAN,
                    text: '模型库中有 [MODEL]？',
                    disableMonitor: true,
                    arguments: {MODEL: {type: ArgumentType.STRING, menu: 'models', defaultValue: ''}}},
                {opcode: 'modelInfo',
                    blockType: BlockType.REPORTER,
                    text: '模型 [MODEL] 的 [PROPERTY]',
                    disableMonitor: true,
                    arguments: {
                        MODEL: {type: ArgumentType.STRING, menu: 'models', defaultValue: ''},
                        PROPERTY: {type: ArgumentType.STRING, menu: 'modelProperties', defaultValue: 'vertices'}
                    }},
                {opcode: 'modelNames',
                    blockType: BlockType.REPORTER,
                    text: '模型库名称列表',
                    disableMonitor: true},
                {opcode: 'duplicateObject',
                    blockType: BlockType.COMMAND,
                    text: '复制 3D 物体 [SOURCE] 新名称 [NAME]',
                    arguments: {
                        SOURCE: {type: ArgumentType.STRING, defaultValue: '物体1'},
                        NAME: {type: ArgumentType.STRING, defaultValue: '副本1'}
                    }},
                {opcode: 'setObjectDimensions',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 物体 [NAME] 尺寸设为 宽 [X] 高 [Y] 深 [Z]（0 保持）',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '物体1'},
                        X: {type: ArgumentType.NUMBER, defaultValue: 100},
                        Y: {type: ArgumentType.NUMBER, defaultValue: 100},
                        Z: {type: ArgumentType.NUMBER, defaultValue: 100}
                    }},
                {opcode: 'centerObjectPivot',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 物体 [NAME] 的旋转中心移到模型中心',
                    arguments: {NAME: {type: ArgumentType.STRING, defaultValue: '模型物体1'}}},
                {opcode: 'objectParts',
                    blockType: BlockType.REPORTER,
                    text: '物体 [NAME] 的 3D 部件列表',
                    disableMonitor: true,
                    arguments: {NAME: {type: ArgumentType.STRING, defaultValue: '模型物体1'}}},
                {opcode: 'setPartVisible',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 物体 [NAME] 部件 [PART] 设为 [VISIBLE]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '模型物体1'},
                        PART: {type: ArgumentType.STRING, defaultValue: 'part:0'},
                        VISIBLE: {type: ArgumentType.STRING, menu: 'visibility', defaultValue: 'show'}
                    }},
                '---',
                {blockType: BlockType.BUTTON, text: '打开材质编辑器…', func: 'openMaterialEditor'},
                {blockType: BlockType.BUTTON, text: '导入本地贴图…', func: 'importTextureButton'},
                {opcode: 'importTextureURL',
                    blockType: BlockType.COMMAND,
                    text: '从网址 [URL] 导入贴图 保存为 [TEXTURE]',
                    arguments: {
                        URL: {type: ArgumentType.STRING, defaultValue: 'https://example.com/texture.png'},
                        TEXTURE: {type: ArgumentType.STRING, defaultValue: '贴图1'}
                    }},
                {opcode: 'setObjectTexture',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 物体 [NAME] 材质 [PART] 贴图设为 [TEXTURE]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '物体1'},
                        PART: {type: ArgumentType.STRING, defaultValue: ''},
                        TEXTURE: {type: ArgumentType.STRING, menu: 'textures', defaultValue: ''}
                    }},
                {opcode: 'setTextureTransform',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 物体 [NAME] 材质 [PART] 贴图重复设为 x [X] y [Y] 偏移 x [OX] y [OY]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '物体1'},
                        PART: {type: ArgumentType.STRING, defaultValue: ''},
                        X: {type: ArgumentType.NUMBER, defaultValue: 1},
                        Y: {type: ArgumentType.NUMBER, defaultValue: 1},
                        OX: {type: ArgumentType.NUMBER, defaultValue: 0},
                        OY: {type: ArgumentType.NUMBER, defaultValue: 0}
                    }},
                {opcode: 'setMaterialColor',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 物体 [NAME] 材质 [PART] 颜色设为 [COLOR]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '物体1'},
                        PART: {type: ArgumentType.STRING, defaultValue: ''},
                        COLOR: {type: ArgumentType.COLOR, defaultValue: '#379bd6'}
                    }},
                {opcode: 'setMaterialNumber',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 物体 [NAME] 材质 [PART] 的 [PROPERTY] 设为 [VALUE]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '物体1'},
                        PART: {type: ArgumentType.STRING, defaultValue: ''},
                        PROPERTY: {type: ArgumentType.STRING, menu: 'materialNumbers', defaultValue: 'roughness'},
                        VALUE: {type: ArgumentType.NUMBER, defaultValue: 0.5}
                    }},
                {opcode: 'setMaterialStyle',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 物体 [NAME] 材质 [PART] 面向设为 [SIDE] 线框 [WIRE]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '物体1'},
                        PART: {type: ArgumentType.STRING, defaultValue: ''},
                        SIDE: {type: ArgumentType.STRING, menu: 'materialSides', defaultValue: 'double'},
                        WIRE: {type: ArgumentType.STRING, menu: 'switches', defaultValue: 'off'}
                    }},
                {opcode: 'materialInfo',
                    blockType: BlockType.REPORTER,
                    text: '物体 [NAME] 材质 [PART] 的设置',
                    disableMonitor: true,
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '物体1'},
                        PART: {type: ArgumentType.STRING, defaultValue: ''}
                    }},
                {opcode: 'textureNames',
                    blockType: BlockType.REPORTER,
                    text: '贴图库名称列表',
                    disableMonitor: true},
                {opcode: 'boundEntityName',
                    blockType: BlockType.REPORTER,
                    text: '选中的 3D 对象名称',
                    hideFromPalette: true,
                    disableMonitor: true},
                {opcode: 'boundEntityType',
                    blockType: BlockType.REPORTER,
                    text: '选中的 3D 对象类型',
                    hideFromPalette: true,
                    disableMonitor: true},
                {opcode: 'boundEntityExists',
                    blockType: BlockType.BOOLEAN,
                    text: '选中的 3D 对象正在场景中？',
                    hideFromPalette: true,
                    disableMonitor: true},
                '---',
                {blockType: BlockType.LABEL, text: '3D 场景'},
                {blockType: BlockType.LABEL, text: '天空与环境'},
                {opcode: 'setSky',
                    blockType: BlockType.COMMAND,
                    text: '使用默认天空 太阳高度 [ELEVATION] 度 方向 [AZIMUTH] 度',
                    arguments: {
                        ELEVATION: {type: ArgumentType.NUMBER, defaultValue: 35},
                        AZIMUTH: {type: ArgumentType.NUMBER, defaultValue: 135}
                    }},
                {blockType: BlockType.BUTTON, text: '导入本地 HDR 环境贴图…', func: 'importEnvironmentButton'},
                {blockType: BlockType.LABEL, text: `资源状态：${this.modelStatus.slice(0, 100)}`},
                {opcode: 'importEnvironmentURL',
                    blockType: BlockType.COMMAND,
                    text: '从网址 [URL] 导入 HDR 环境贴图 保存为 [ENVIRONMENT]',
                    arguments: {
                        URL: {type: ArgumentType.STRING, defaultValue: 'https://example.com/environment.hdr'},
                        ENVIRONMENT: {type: ArgumentType.STRING, defaultValue: '环境1'}
                    }},
                {opcode: 'setEnvironment',
                    blockType: BlockType.COMMAND,
                    text: '使用 HDR 环境 [ENVIRONMENT] 用于 [MODE]',
                    arguments: {
                        ENVIRONMENT: {type: ArgumentType.STRING, menu: 'environments', defaultValue: ''},
                        MODE: {type: ArgumentType.STRING, menu: 'environmentModes', defaultValue: 'background'}
                    }},
                {opcode: 'setEnvironmentIntensity',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 环境光照强度设为 [INTENSITY]',
                    arguments: {INTENSITY: {type: ArgumentType.NUMBER, defaultValue: 1}}},
                {opcode: 'setEnvironmentRotation',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 环境水平旋转设为 [DEGREES] 度',
                    arguments: {DEGREES: {type: ArgumentType.NUMBER, defaultValue: 0}}},
                {opcode: 'clearEnvironment', blockType: BlockType.COMMAND, text: '移除 3D 环境贴图'},
                {opcode: 'environmentNames',
                    blockType: BlockType.REPORTER,
                    text: 'HDR 环境库名称列表',
                    disableMonitor: true},
                {opcode: 'setBackground',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 背景颜色设为 [COLOR]',
                    arguments: {COLOR: {type: ArgumentType.COLOR, defaultValue: '#edf2f7'}}},
                '---',
                {blockType: BlockType.LABEL, text: '光照'},
                {opcode: 'setLighting',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 环境光强度设为 [AMBIENT] 平行光强度设为 [DIRECTIONAL]',
                    arguments: {
                        AMBIENT: {type: ArgumentType.NUMBER, defaultValue: 1.5},
                        DIRECTIONAL: {type: ArgumentType.NUMBER, defaultValue: 3}
                    }},
                {opcode: 'setLightPosition',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 光源移到 x [X] y [Y] z [Z]',
                    arguments: {
                        X: {type: ArgumentType.NUMBER, defaultValue: 200},
                        Y: {type: ArgumentType.NUMBER, defaultValue: 400},
                        Z: {type: ArgumentType.NUMBER, defaultValue: 300}
                    }},
                {opcode: 'createLight',
                    blockType: BlockType.COMMAND,
                    text: '创建 3D [TYPE] 名称 [NAME] 颜色 [COLOR] 强度 [INTENSITY]',
                    arguments: {
                        TYPE: {type: ArgumentType.STRING, menu: 'lightTypes', defaultValue: 'directional'},
                        NAME: {type: ArgumentType.STRING, defaultValue: '光源1'},
                        COLOR: {type: ArgumentType.COLOR, defaultValue: '#ffffff'},
                        INTENSITY: {type: ArgumentType.NUMBER, defaultValue: 3}
                    }},
                {opcode: 'createLocalLight',
                    blockType: BlockType.COMMAND,
                    text: '创建 3D [TYPE] 名称 [NAME] 颜色 [COLOR] 发光强度 [INTENSITY] cd',
                    arguments: {
                        TYPE: {type: ArgumentType.STRING, menu: 'localLightTypes', defaultValue: 'point'},
                        NAME: {type: ArgumentType.STRING, defaultValue: '点光源1'},
                        COLOR: {type: ArgumentType.COLOR, defaultValue: '#fff1d6'},
                        INTENSITY: {type: ArgumentType.NUMBER, defaultValue: 100000}
                    }},
                {opcode: 'setNamedLightPosition',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 光源 [NAME] 移到 x [X] y [Y] z [Z]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '光源1'},
                        X: {type: ArgumentType.NUMBER, defaultValue: 200},
                        Y: {type: ArgumentType.NUMBER, defaultValue: 400},
                        Z: {type: ArgumentType.NUMBER, defaultValue: 300}
                    }},
                {opcode: 'setLightTarget',
                    blockType: BlockType.COMMAND,
                    text: '让 3D 光源 [NAME] 照向 x [X] y [Y] z [Z]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '光源1'},
                        X: {type: ArgumentType.NUMBER, defaultValue: 0},
                        Y: {type: ArgumentType.NUMBER, defaultValue: 0},
                        Z: {type: ArgumentType.NUMBER, defaultValue: 0}
                    }},
                {opcode: 'setLightColor',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 光源 [NAME] 颜色设为 [COLOR]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '光源1'},
                        COLOR: {type: ArgumentType.COLOR, defaultValue: '#ffffff'}
                    }},
                {opcode: 'setLightIntensity',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 光源 [NAME] 强度设为 [INTENSITY]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '光源1'},
                        INTENSITY: {type: ArgumentType.NUMBER, defaultValue: 3}
                    }},
                {opcode: 'setLightRange',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 光源 [NAME] 照射距离设为 [DISTANCE] 衰减 [DECAY]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '点光源1'},
                        DISTANCE: {type: ArgumentType.NUMBER, defaultValue: 0},
                        DECAY: {type: ArgumentType.NUMBER, defaultValue: 2}
                    }},
                {opcode: 'setSpotLight',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 聚光灯 [NAME] 半角设为 [ANGLE] 度 边缘柔和度 [PENUMBRA]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '点光源1'},
                        ANGLE: {type: ArgumentType.NUMBER, defaultValue: 30},
                        PENUMBRA: {type: ArgumentType.NUMBER, defaultValue: 0.3}
                    }},
                {opcode: 'setLightVisible',
                    blockType: BlockType.COMMAND,
                    text: '将 3D 光源 [NAME] 设为 [ENABLED]',
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '光源1'},
                        ENABLED: {type: ArgumentType.STRING, menu: 'switches', defaultValue: 'on'}
                    }},
                {opcode: 'deleteLight',
                    blockType: BlockType.COMMAND,
                    text: '删除 3D 光源 [NAME]',
                    arguments: {NAME: {type: ArgumentType.STRING, defaultValue: '光源1'}}},
                {opcode: 'clearLights', blockType: BlockType.COMMAND, text: '删除所有自建 3D 光源'},
                {opcode: 'lightExists',
                    blockType: BlockType.BOOLEAN,
                    text: '存在 3D 光源 [NAME]？',
                    disableMonitor: true,
                    arguments: {NAME: {type: ArgumentType.STRING, defaultValue: '光源1'}}},
                {opcode: 'lightInfo',
                    blockType: BlockType.REPORTER,
                    text: '光源 [NAME] 的 3D [PROPERTY]',
                    disableMonitor: true,
                    arguments: {
                        NAME: {type: ArgumentType.STRING, defaultValue: '光源1'},
                        PROPERTY: {type: ArgumentType.STRING, menu: 'lightProperties', defaultValue: 'intensity'}
                    }},
                '---',
                {opcode: 'refreshRoleSnapshots',
                    blockType: BlockType.COMMAND,
                    text: '更新 3D 对象预览',
                    hideFromPalette: true},
                {opcode: 'render', blockType: BlockType.COMMAND, text: '立即绘制 3D 场景'},
                {opcode: 'result', blockType: BlockType.REPORTER, text: '最近的 3D 操作结果', disableMonitor: true}
            ],
            menus: {
                environments: {acceptReporters: true, items: 'environmentMenu'},
                environmentModes: {acceptReporters: true,
                    items: [
                        {text: '光照与背景', value: 'background'}, {text: '仅光照与反射', value: 'lighting'}
                    ]},
                lightTypes: {acceptReporters: true,
                    items: [
                        {text: '平行光', value: 'directional'}, {text: '环境光', value: 'ambient'},
                        {text: '半球光', value: 'hemisphere'}
                    ]},
                localLightTypes: {acceptReporters: true,
                    items: [
                        {text: '点光源', value: 'point'}, {text: '聚光灯', value: 'spot'}
                    ]},
                lightProperties: {acceptReporters: true,
                    items: [
                        {text: '类型', value: 'type'}, {text: '颜色', value: 'color'},
                        {text: '强度', value: 'intensity'}, {text: '开启状态', value: 'visible'},
                        {text: 'x 坐标', value: 'x'}, {text: 'y 坐标', value: 'y'}, {text: 'z 坐标', value: 'z'},
                        {text: '照向 x', value: 'targetX'}, {text: '照向 y', value: 'targetY'},
                        {text: '照向 z', value: 'targetZ'}, {text: '照射距离', value: 'distance'},
                        {text: '衰减', value: 'decay'}, {text: '聚光半角', value: 'angle'},
                        {text: '边缘柔和度', value: 'penumbra'}
                    ]},
                shapes: {acceptReporters: true,
                    items: [
                        {text: '立方体', value: 'box'}, {text: '球体', value: 'sphere'}, {text: '平面', value: 'plane'}
                    ]},
                axes: {acceptReporters: true, items: ['x', 'y', 'z']},
                cameraModes: {acceptReporters: true,
                    items: [
                        {text: '关闭', value: 'off'}, {text: '环绕目标', value: 'orbit'}, {text: '自由视角', value: 'look'}
                    ]},
                cameraDirections: {acceptReporters: true,
                    items: [
                        {text: '前进', value: 'forward'}, {text: '后退', value: 'backward'},
                        {text: '左移', value: 'left'}, {text: '右移', value: 'right'},
                        {text: '上移', value: 'up'}, {text: '下移', value: 'down'}
                    ]},
                cameraProperties: {acceptReporters: true,
                    items: [
                        {text: '水平朝向', value: 'yaw'}, {text: '俯仰角', value: 'pitch'},
                        {text: '侧倾角', value: 'roll'}, {text: '视野角', value: 'fov'},
                        {text: '近裁剪', value: 'near'}, {text: '远裁剪', value: 'far'},
                        {text: '环绕中心 x', value: 'targetX'}, {text: '环绕中心 y', value: 'targetY'},
                        {text: '环绕中心 z', value: 'targetZ'}
                    ]},
                models: {acceptReporters: true, items: 'modelMenu'},
                modelFormats: {acceptReporters: true,
                    items: [
                        {text: '自动识别', value: 'auto'}, 'glb', 'gltf', 'obj', 'stl'
                    ]},
                modelTextFormats: {acceptReporters: true, items: ['obj', 'gltf', 'stl']},
                modelProperties: {acceptReporters: true,
                    items: [
                        {text: '格式', value: 'format'}, {text: '网格数', value: 'meshes'},
                        {text: '顶点数', value: 'vertices'}, {text: '三角面数', value: 'triangles'},
                        {text: '材质数', value: 'materials'}, {text: '动画数', value: 'animations'},
                        {text: '原始宽度', value: 'width'}, {text: '原始高度', value: 'height'},
                        {text: '原始深度', value: 'depth'}
                    ]},
                textures: {acceptReporters: true, items: 'textureMenu'},
                materialNumbers: {acceptReporters: true,
                    items: [
                        {text: '不透明度', value: 'opacity'}, {text: '粗糙度', value: 'roughness'},
                        {text: '金属度', value: 'metalness'}
                    ]},
                materialSides: {acceptReporters: true,
                    items: [
                        {text: '正面', value: 'front'}, {text: '背面', value: 'back'}, {text: '双面', value: 'double'}
                    ]},
                switches: {acceptReporters: true, items: [{text: '关闭', value: 'off'}, {text: '开启', value: 'on'}]},
                visibility: {acceptReporters: true,
                    items: [
                        {text: '显示', value: 'show'}, {text: '隐藏', value: 'hide'}
                    ]}
            }
        };
    }

    withScene (operation, propagate = false) {
        const generation = this.generation;
        if (!this.pendingScene) {
            let ownedScene = null;
            const pending = this.loadScene().then(module => {
                if (generation !== this.generation) return null;
                // Green-flag scripts commonly create the scene again after
                // project restore. Apply project quality at this shared entry
                // point so editor, embeds and fullscreen start identically.
                const renderSettings = hasStored3DState(this.runtime) ?
                    readState(this.runtime).scene.rendering : {};
                ownedScene = new module.default(this.runtime, {renderSettings,
                    onInvalidate: (kind, objectName) => {
                        if (ownedScene && this.scene === ownedScene) this.requestManagerRefresh(kind, objectName);
                    },
                    onError: error => {
                        if (generation !== this.generation || this.scene !== ownedScene) return;
                        this.reset();
                        this.lastResult = error.message || '3D 渲染失败';
                    }});
                this.scene = ownedScene;
                return ownedScene;
            })
                .catch(error => {
                    if (ownedScene) ownedScene.dispose();
                    if (generation === this.generation && this.scene === ownedScene) {
                        this.scene = null;
                    }
                    if (this.pendingScene === pending) this.pendingScene = null;
                    throw error;
                });
            this.pendingScene = pending;
        }
        return this.pendingScene.then(scene => {
            if (!scene || generation !== this.generation) return;
            return Promise.resolve(operation(scene)).then(value => {
                if (generation === this.generation) this.lastResult = '成功';
                return value;
            });
        }).catch(error => {
            if (generation === this.generation) this.lastResult = error.message || '3D 操作失败';
            if (propagate) throw error;
        });
    }

    withReadyScene (operation) {
        const scene = this.scene;
        if (!scene) return this.withScene(operation);
        const generation = this.generation;
        try {
            // Incremental camera controls must share one VM step. Returning a
            // resolved Promise here would still yield after each movement.
            const value = operation(scene);
            if (generation === this.generation && scene === this.scene) this.lastResult = '成功';
            return value;
        } catch (error) {
            if (generation === this.generation && scene === this.scene) {
                this.lastResult = error.message || '3D 操作失败';
            }
        }
    }

    createScene () {
        this.reset();
        return this.withScene(() => {});
    }
    clearScene () {
        if (this.pendingScene) return this.withScene(scene => scene.clear());
    }
    closeScene () {
        this.reset();
    }
    createObject (args) {
        return this.withScene(async scene => {
            const objectName = name(args.NAME);
            scene.createObject(objectName, args.SHAPE, color(args.COLOR));
            await this.restoreMaterials(scene, objectName);
        });
    }
    setPosition (args) {
        return this.withScene(scene => scene.setPosition(
            name(args.NAME), number(args.X), number(args.Y), number(args.Z)
        ));
    }
    move (args) {
        return this.withScene(scene => scene.move(name(args.NAME), number(args.X), number(args.Y), number(args.Z)));
    }
    setRotation (args) {
        return this.withScene(scene => scene.setRotation(
            name(args.NAME), number(args.X), number(args.Y), number(args.Z)
        ));
    }
    turn (args) {
        return this.withScene(scene => scene.turn(name(args.NAME), axis(args.AXIS), number(args.DEGREES)));
    }
    setScale (args) {
        return this.withScene(scene => scene.setScale(
            name(args.NAME), number(args.X, -10000, 10000), number(args.Y, -10000, 10000), number(args.Z, -10000, 10000)
        ));
    }
    setColor (args) {
        return this.withScene(scene => scene.setColor(name(args.NAME), color(args.COLOR)));
    }
    setVisible (args) {
        return this.withScene(scene => scene.setVisible(name(args.NAME), args.VISIBLE !== 'hide'));
    }
    deleteObject (args) {
        if (this.pendingScene) return this.withScene(scene => scene.deleteObject(name(args.NAME)));
    }
    objectExists (args) {
        return Boolean(this.scene && this.scene.objects.has(name(args.NAME)));
    }
    position (args) {
        const object = this.scene && this.scene.objects.get(name(args.NAME));
        return object ? object.position[axis(args.AXIS)] : 0;
    }
    setCamera (args) {
        return this.withScene(scene => scene.setCamera(number(args.X), number(args.Y), number(args.Z)));
    }
    lookAt (args) {
        return this.withScene(scene => scene.lookAt(number(args.X), number(args.Y), number(args.Z)));
    }
    setMouseControl (args) {
        return this.withScene(scene => scene.setMouseControl(Cast.toString(args.MODE)));
    }
    moveCamera (args) {
        return this.withReadyScene(scene => scene.moveCamera(Cast.toString(args.DIRECTION), number(args.DISTANCE)));
    }
    rotateCamera (args) {
        return this.withReadyScene(scene => scene.rotateCamera(number(args.YAW), number(args.PITCH)));
    }
    setOrbitTarget (args) {
        return this.withScene(scene => scene.setOrbitTarget(number(args.X), number(args.Y), number(args.Z)));
    }
    orbitCamera (args) {
        return this.withReadyScene(scene => scene.orbitCamera(number(args.YAW), number(args.PITCH)));
    }
    cameraPosition (args) {
        return this.scene ? this.scene.camera.position[axis(args.AXIS)] : 0;
    }
    setCameraAngles (args) {
        return this.withScene(scene => scene.cameraControl.setAngles(
            number(args.YAW), number(args.PITCH), number(args.ROLL)
        ));
    }
    setCameraProjection (args) {
        return this.withScene(scene => scene.cameraControl.setProjection(
            number(args.FOV), number(args.NEAR), number(args.FAR)
        ));
    }
    focusObject (args) {
        return this.withScene(scene => scene.cameraControl.focusObject(
            scene.object(name(args.NAME)), number(args.PADDING)
        ));
    }
    resetCamera () {
        return this.withScene(scene => scene.cameraControl.reset());
    }
    cameraInfo (args) {
        if (!this.scene) return 0;
        const {camera, cameraControl} = this.scene;
        const property = Cast.toString(args.PROPERTY);
        if (['yaw', 'pitch', 'roll'].includes(property)) return cameraControl.getAngles()[property];
        if (['fov', 'near', 'far'].includes(property)) return camera[property];
        if (['targetX', 'targetY', 'targetZ'].includes(property)) {
            return cameraControl.target[property.slice(-1).toLowerCase()];
        }
        return 0;
    }

    duplicateObject (args) {
        const generation = this.generation;
        return this.withScene(async scene => {
            const {cloneModel} = await this.loadEditing();
            const object = await cloneModel(scene.object(name(args.SOURCE)));
            if (generation !== this.generation || scene.disposed) {
                const module = await this.loadModels();
                module.disposeModel(object);
                return;
            }
            try {
                scene.addModel(name(args.NAME), object);
            } catch (error) {
                const module = await this.loadModels();
                module.disposeModel(object);
                throw error;
            }
        });
    }
    setObjectDimensions (args) {
        return this.withScene(async scene => {
            const module = await this.loadEditing();
            if (scene.disposed) return;
            module.setObjectDimensions(scene.object(name(args.NAME)), number(args.X), number(args.Y), number(args.Z));
            scene.invalidate('model', name(args.NAME));
        });
    }
    centerObjectPivot (args) {
        return this.withScene(async scene => {
            const module = await this.loadEditing();
            if (scene.disposed) return;
            module.centerPivot(scene.object(name(args.NAME)));
            scene.invalidate('model', name(args.NAME));
        });
    }
    objectParts (args) {
        return this.withScene(async scene => {
            const module = await this.loadEditing();
            if (scene.disposed) return '[]';
            return JSON.stringify(module.listParts(scene.object(name(args.NAME))));
        });
    }
    setPartVisible (args) {
        return this.withScene(async scene => {
            const module = await this.loadEditing();
            if (scene.disposed) return;
            module.setPartVisible(scene.object(name(args.NAME)), Cast.toString(args.PART), args.VISIBLE !== 'hide');
            scene.invalidate('model', name(args.NAME));
        });
    }

    modelMenu () {
        try {
            const names = this.modelAssets.list();
            return names.length ? names.map(value => ({text: value, value})) : [{text: '请先导入模型', value: ''}];
        } catch (error) {
            return [{text: '模型库数据无效，请重新导入', value: ''}];
        }
    }
    refreshModels () {
        const vm = this.runtime.planet3DVM;
        if (!vm || !vm.extensionManager.isExtensionLoaded(PLANET_3D_EXTENSION_ID)) return Promise.resolve();
        return vm.extensionManager.refreshBlocks(PLANET_3D_EXTENSION_ID);
    }
    newModelJob () {
        const job = {controller: new AbortController(), generation: this.generation};
        job.current = () => job.generation === this.generation && !job.controller.signal.aborted;
        this.modelJobs.add(job);
        return job;
    }
    async runModelTask (operation, job = this.newModelJob(), load = this.loadModels) {
        if (!job) job = this.newModelJob();
        try {
            const module = await load();
            if (!job.current()) return;
            const result = await operation(module, job);
            if (job.current()) this.lastResult = job.successMessage || '成功';
            return result;
        } catch (error) {
            if (job.current()) {
                this.lastResult = error.name === 'AbortError' ? '已取消资源导入' : error.message || '资源操作失败';
                job.refresh = this.modelStatus !== this.lastResult;
                this.modelStatus = this.lastResult;
            }
        } finally {
            this.modelJobs.delete(job);
            if (this.importing === job) this.importing = null;
            if (this.textureImporting === job) this.textureImporting = null;
            if (this.environmentImporting === job) this.environmentImporting = null;
            if (job.generation === this.generation && job.refresh) await this.refreshModels();
        }
    }
    async registerModel (module, job, modelName, bundle) {
        const parsed = await module.parseModel({...bundle, signal: job.controller.signal});
        try {
            if (!job.current()) return;
            this.modelAssets.register(modelName, bundle);
            job.refresh = true;
            this.modelMetadata.set(modelName, parsed.metadata);
            this.modelStatus = `已导入「${modelName}」，${parsed.metadata.meshes} 个网格，` +
                `${parsed.metadata.vertices} 个顶点`;
            job.successMessage = this.modelStatus;
            return this.modelStatus;
        } finally {
            module.disposeModel(parsed.object);
        }
    }
    chooseModel (directory) {
        if (this.importing || this.textureImporting || this.environmentImporting) return;
        const job = this.newModelJob();
        job.refresh = true;
        this.importing = job;
        this.modelStatus = directory ? '请选择模型所在文件夹' : '请选择一个模型及其关联文件';
        // Open the native picker in the button's user-activation event, before a lazy import or await.
        let selection;
        try {
            selection = this.pickFiles({directory, signal: job.controller.signal});
        } catch (error) {
            selection = Promise.reject(error);
        }
        const selected = Promise.resolve(selection);
        selected.catch(() => {});
        this.refreshModels();
        return this.runModelTask(async (module, current) => {
            const {name: importedName, bundle} = await selected;
            if (!current.current()) return;
            let modelName = name(importedName);
            let suffix = 2;
            while (this.modelAssets.has(modelName)) modelName = `${name(importedName).slice(0, 116)} (${suffix++})`;
            return this.registerModel(module, current, modelName, bundle);
        }, job);
    }
    importLocalModel () {
        return this.chooseModel(false);
    }
    importModelFolder () {
        return this.chooseModel(true);
    }
    importModelURL (args) {
        return this.runModelTask(async (module, job) => {
            this.modelStatus = '正在下载模型及依赖文件…';
            const {bundle} = await fetchModelBundle(this.runtime.planet3DVM,
                Cast.toString(args.URL), Cast.toString(args.FORMAT), job.controller.signal);
            if (!job.current()) return;
            return this.registerModel(module, job, name(args.MODEL), bundle);
        });
    }
    importModelText (args) {
        return this.runModelTask((module, job) => {
            const format = Cast.toString(args.FORMAT).toLowerCase();
            if (!['obj', 'gltf', 'stl'].includes(format)) throw new Error('模型文本支持 OBJ、glTF JSON 和 ASCII STL');
            return this.registerModel(module, job, name(args.MODEL), {
                format, filename: `model.${format}`, data: Cast.toString(args.DATA), files: {}
            });
        });
    }
    createModel (args) {
        return this.runModelTask(async (module, job) => {
            const modelName = Cast.toString(args.MODEL);
            const parsed = await module.parseModel({...this.modelAssets.get(modelName), signal: job.controller.signal});
            let object = parsed.object;
            let attached = false;
            try {
                if (!job.current()) return;
                this.modelMetadata.set(modelName, parsed.metadata);
                object = module.fitModel(object, number(args.SIZE, 0.001, 100000));
                await this.withScene(async scene => {
                    if (!job.current() || scene.disposed) return;
                    const size = number(args.SIZE, 0.001, 100000);
                    object.userData.planet3dSource = {type: 'asset', assetName: modelName, size};
                    scene.addModel(name(args.NAME), object, {...parsed.metadata, assetName: modelName, fitSize: size});
                    attached = true;
                    await this.restoreMaterials(scene, name(args.NAME));
                }, true);
            } finally {
                if (!attached) module.disposeModel(object);
            }
        });
    }
    hasModel (args) {
        return this.modelAssets.has(Cast.toString(args.MODEL));
    }
    modelNames () {
        try {
            return JSON.stringify(this.modelAssets.list());
        } catch (error) {
            this.lastResult = error.message;
            return '[]';
        }
    }
    modelInfo (args) {
        return this.runModelTask(async (module, job) => {
            const modelName = Cast.toString(args.MODEL);
            if (!this.modelAssets.has(modelName)) throw new Error('请先导入模型');
            let info = this.modelMetadata.get(modelName);
            if (!info) {
                const parsed = await module.parseModel({
                    ...this.modelAssets.get(modelName), signal: job.controller.signal
                });
                info = parsed.metadata;
                module.disposeModel(parsed.object);
                if (!job.current()) return 0;
                this.modelMetadata.set(modelName, info);
            }
            const property = Cast.toString(args.PROPERTY);
            const dimension = ['width', 'height', 'depth'].indexOf(property);
            if (dimension >= 0) return info.bounds.size[dimension];
            if (['format', 'meshes', 'vertices', 'triangles', 'materials', 'animations'].includes(property)) {
                return info[property];
            }
            throw new Error('请选择模型信息属性');
        });
    }
    textureMenu () {
        let names = [];
        try {
            names = this.textureAssets.list();
        } catch (error) { /* Invalid imports remain recoverable. */ }
        return [{text: '保留模型原贴图', value: '__original__'}, {text: '无贴图', value: ''},
            ...names.map(value => ({text: value, value}))];
    }
    textureNames () {
        try {
            return JSON.stringify(this.textureAssets.list());
        } catch (error) {
            return '[]';
        }
    }
    async materialTools () {
        if (!this.materialModule) this.materialModule = await this.loadMaterials();
        return this.materialModule;
    }
    async importTextureFromPicker () {
        if (this.importing || this.textureImporting || this.environmentImporting) {
            throw new Error('请先完成当前资源导入');
        }
        const job = this.newModelJob();
        this.textureImporting = job;
        this.modelStatus = '请选择 PNG、JPEG 或 WebP 贴图';
        try {
            // Keep the native file picker within the user's button activation.
            const selection = this.pickTexture({signal: job.controller.signal});
            const {name: importedName, bundle} = await selection;
            if (!job.current()) throw new Error('贴图导入已取消');
            const texture = await parseTexture({...bundle, signal: job.controller.signal});
            disposeTexture(texture);
            if (!job.current()) throw new Error('贴图导入已取消');
            const base = name(importedName) === '__original__' ? '原始贴图' : name(importedName);
            let textureName = base;
            let suffix = 2;
            while (this.textureAssets.has(textureName)) textureName = `${base.slice(0, 116)} (${suffix++})`;
            this.textureAssets.register(textureName, bundle);
            this.lastResult = this.modelStatus = `已导入贴图「${textureName}」`;
            return textureName;
        } catch (error) {
            if (job.current()) this.lastResult = this.modelStatus = error.message || '贴图导入失败';
            throw error;
        } finally {
            this.modelJobs.delete(job);
            if (this.textureImporting === job) this.textureImporting = null;
            if (job.generation === this.generation) await this.refreshModels();
        }
    }
    importTextureButton () {
        return this.importTextureFromPicker().catch(() => {});
    }
    importTextureURL (args) {
        return this.runModelTask(async (module, job) => {
            const {bundle} = await fetchTextureBundle(this.runtime.planet3DVM,
                Cast.toString(args.URL), job.controller.signal);
            const texture = await parseTexture({...bundle, signal: job.controller.signal});
            disposeTexture(texture);
            if (!job.current()) return;
            const textureName = name(args.TEXTURE);
            this.textureAssets.register(textureName, bundle);
            job.successMessage = this.modelStatus = `已导入贴图「${textureName}」`;
            job.refresh = true;
        }, null, () => Promise.resolve(null));
    }
    async applyMaterialState (objectName, part, state, persist = false, scene = this.scene) {
        const generation = this.generation;
        const module = await this.materialTools();
        if (!scene || scene !== this.scene || scene.disposed) throw new Error('3D 场景已关闭，请重新运行作品');
        const object = scene.object(objectName);
        const current = module.readMaterial(object, part);
        if (persist) saveMaterialOverride(this.runtime, objectName, part, state, true);
        let texture;
        if (state.texture && state.texture !== '__original__' &&
            (current.texture !== state.texture || current.mixed)) {
            texture = await parseTexture(this.textureAssets.get(state.texture));
        }
        try {
            if (generation !== this.generation || scene.disposed || scene !== this.scene) {
                throw new Error('3D 场景已关闭，请重新运行作品');
            }
            if (scene.objects.get(objectName) !== object) throw new Error('物体已更换，请重新选择后再编辑材质');
            module.applyMaterial(object, part, state, texture);
            texture = null; // applyMaterial consumes the decoded image owner on success.
            if (persist) saveMaterialOverride(this.runtime, objectName, part, module.readMaterial(object, part));
            scene.invalidate('model', objectName);
        } finally {
            if (texture) disposeTexture(texture);
        }
    }
    restoreMaterials (scene, objectName) {
        const entries = materialOverrides(this.runtime, objectName);
        if (!entries.length) return;
        return entries.reduce((pending, [part, state]) => pending.then(() =>
            this.applyMaterialState(objectName, part, state, false, scene)), Promise.resolve());
    }
    setObjectTexture (args) {
        return this.withScene(scene => this.applyMaterialState(name(args.NAME), Cast.toString(args.PART),
            {texture: Cast.toString(args.TEXTURE)}, false, scene));
    }
    setTextureTransform (args) {
        return this.withScene(scene => this.applyMaterialState(name(args.NAME), Cast.toString(args.PART), {
            repeatX: number(args.X, -1000, 1000),
            repeatY: number(args.Y, -1000, 1000),
            offsetX: number(args.OX, -1000, 1000),
            offsetY: number(args.OY, -1000, 1000)
        }, false, scene));
    }
    setMaterialColor (args) {
        return this.withScene(scene => this.applyMaterialState(name(args.NAME), Cast.toString(args.PART),
            {color: `#${color(args.COLOR).toString(16)
                .padStart(6, '0')}`}, false, scene));
    }
    setMaterialNumber (args) {
        return this.withScene(scene => {
            const property = Cast.toString(args.PROPERTY);
            if (!['opacity', 'roughness', 'metalness'].includes(property)) throw new Error('请选择材质数值属性');
            return this.applyMaterialState(name(args.NAME), Cast.toString(args.PART),
                {[property]: number(args.VALUE, 0, 1)}, false, scene);
        });
    }
    setMaterialStyle (args) {
        return this.withScene(scene => this.applyMaterialState(name(args.NAME), Cast.toString(args.PART), {
            side: Cast.toString(args.SIDE), wireframe: args.WIRE === 'on'
        }, false, scene));
    }
    materialInfo (args) {
        return this.withScene(async scene => {
            const module = await this.materialTools();
            if (scene.disposed) return '{}';
            return JSON.stringify(module.readMaterial(scene.object(name(args.NAME)), Cast.toString(args.PART)));
        });
    }
    async openMaterialEditor () {
        const generation = this.generation;
        await this.materialTools();
        if (generation === this.generation) this.runtime.emit('PLANET_3D_MATERIAL_EDITOR', this);
    }
    editorObjects () {
        if (!this.scene || this.scene.disposed || !this.materialModule) return [];
        const objects = Array.from(this.scene.objects, ([objectName, object]) => ({name: objectName,
            parts: [...this.materialModule.listMaterialParts(object).map(part => ({id: part.slotId, name: part.name})),
                {id: '', name: '全部材质'}]}));
        const selected = this.manager && this.manager.selectedId;
        const preferredName = typeof selected === 'string' && selected.startsWith('model:') ?
            decodeURIComponent(selected.slice(6)) : '';
        const preferred = objects.findIndex(object => object.name === preferredName);
        if (preferred > 0) objects.unshift(objects.splice(preferred, 1)[0]);
        return objects;
    }
    async readMaterialState (objectName, part) {
        const module = await this.materialTools();
        if (!this.scene || this.scene.disposed) throw new Error('3D 场景已关闭');
        return module.readMaterial(this.scene.object(objectName), part);
    }
    async createMaterialPreview (objectName, canvas) {
        const generation = this.generation;
        const [preview, materials, textures] = await Promise.all([
            this.loadPreview(), this.materialTools(), import('./planet-3d-texture-assets')
        ]);
        if (!this.scene || this.scene.disposed || generation !== this.generation) throw new Error('3D 场景已关闭');
        const instance = await preview.default.create(this.scene.object(objectName), canvas, {
            materials, textures, getTexture: textureName => this.textureAssets.get(textureName)
        });
        if (generation !== this.generation) {
            instance.dispose();
            throw new Error('3D 场景已关闭');
        }
        return instance;
    }
    async commitMaterial (objectName, part, state) {
        await this.applyMaterialState(objectName, part, state, true);
        if (this.manager && hasStored3DState(this.runtime)) await this.persistManagerState();
        this.lastResult = '材质已应用并保存到作品';
    }
    environmentMenu () {
        try {
            const names = this.environmentAssets.list();
            return names.length ? names.map(value => ({text: value, value})) :
                [{text: '请先导入 HDR 环境', value: ''}];
        } catch (error) {
            return [{text: '环境库数据无效，请重新导入', value: ''}];
        }
    }
    environmentNames () {
        try {
            return JSON.stringify(this.environmentAssets.list());
        } catch (error) {
            this.lastResult = error.message;
            return '[]';
        }
    }
    async registerEnvironment (module, job, environmentName, bundle) {
        const texture = await module.parseHDR({...bundle, signal: job.controller.signal});
        try {
            if (!job.current()) return;
            this.environmentAssets.register(environmentName, bundle);
            job.refresh = true;
            job.successMessage = this.modelStatus = `已导入 HDR 环境「${environmentName}」`;
            return environmentName;
        } finally {
            disposeTexture(texture);
        }
    }
    importEnvironmentButton () {
        if (this.importing || this.textureImporting || this.environmentImporting) return;
        const job = this.newModelJob();
        this.environmentImporting = job;
        this.modelStatus = '请选择 Radiance HDR 环境贴图';
        job.refresh = true;
        let selection;
        try {
            // Open before the lazy HDR decoder loads to retain native user activation.
            selection = this.pickHDR({signal: job.controller.signal});
        } catch (error) {
            selection = Promise.reject(error);
        }
        const selected = Promise.resolve(selection);
        selected.catch(() => {});
        this.refreshModels();
        return this.runModelTask(async (module, current) => {
            const {name: importedName, bundle} = await selected;
            if (!current.current()) return;
            const base = name(importedName);
            let environmentName = base;
            let suffix = 2;
            while (this.environmentAssets.has(environmentName)) {
                environmentName = `${base.slice(0, 116)} (${suffix++})`;
            }
            return this.registerEnvironment(module, current, environmentName, bundle);
        }, job, this.loadHDR);
    }
    importEnvironmentURL (args) {
        return this.runModelTask(async (module, job) => {
            const {bundle} = await fetchEnvironmentBundle(this.runtime.planet3DVM,
                Cast.toString(args.URL), job.controller.signal);
            if (!job.current()) return;
            return this.registerEnvironment(module, job, name(args.ENVIRONMENT), bundle);
        }, null, this.loadHDR);
    }
    setEnvironment (args) {
        const version = ++this.environmentVersion;
        return this.runModelTask(async (module, job) => {
            const texture = await module.parseHDR({
                ...this.environmentAssets.get(Cast.toString(args.ENVIRONMENT)), signal: job.controller.signal
            });
            let attached = false;
            try {
                if (!job.current() || version !== this.environmentVersion) return;
                await this.withScene(scene => {
                    if (!job.current() || version !== this.environmentVersion) return;
                    scene.environment.setHDR(texture, args.MODE !== 'lighting');
                    scene.environment.assetName = Cast.toString(args.ENVIRONMENT);
                    attached = true;
                }, true);
            } finally {
                if (!attached) disposeTexture(texture);
            }
        }, null, this.loadHDR);
    }
    setSky (args) {
        this.environmentVersion++;
        return this.withScene(scene => {
            scene.environment.setSky(number(args.ELEVATION, -10, 90), number(args.AZIMUTH));
            scene.environment.assetName = '';
        });
    }
    setEnvironmentIntensity (args) {
        return this.withScene(scene => scene.environment.setIntensity(number(args.INTENSITY, 0, 20)));
    }
    setEnvironmentRotation (args) {
        return this.withScene(scene => scene.environment.setRotation(number(args.DEGREES)));
    }
    clearEnvironment () {
        this.environmentVersion++;
        return this.withScene(scene => {
            scene.environment.clearEnvironment();
            scene.environment.assetName = '';
        });
    }
    setBackground (args) {
        this.environmentVersion++;
        return this.withScene(scene => scene.setBackground(color(args.COLOR)));
    }
    setLighting (args) {
        return this.withScene(scene => scene.setLighting(number(args.AMBIENT, 0, 20), number(args.DIRECTIONAL, 0, 20)));
    }
    setLightPosition (args) {
        return this.withScene(scene => scene.setLightPosition(number(args.X), number(args.Y), number(args.Z)));
    }
    createLight (args) {
        return this.withScene(scene => {
            const lightName = name(args.NAME);
            scene.lights.create(lightName, Cast.toString(args.TYPE), color(args.COLOR),
                number(args.INTENSITY, 0, 100000000));
        });
    }
    createLocalLight (args) {
        return this.createLight({...args, TYPE: args.TYPE === 'spot' ? 'spot' : 'point'});
    }
    setNamedLightPosition (args) {
        return this.withScene(scene => scene.lights.setPosition(
            name(args.NAME), number(args.X), number(args.Y), number(args.Z)
        ));
    }
    setLightTarget (args) {
        return this.withScene(scene => scene.lights.setTarget(
            name(args.NAME), number(args.X), number(args.Y), number(args.Z)
        ));
    }
    setLightColor (args) {
        return this.withScene(scene => scene.lights.setColor(name(args.NAME), color(args.COLOR)));
    }
    setLightIntensity (args) {
        return this.withScene(scene => scene.lights.setIntensity(
            name(args.NAME), number(args.INTENSITY, 0, 100000000)
        ));
    }
    setLightRange (args) {
        return this.withScene(scene => scene.lights.setRange(
            name(args.NAME), number(args.DISTANCE, 0), number(args.DECAY, 0, 10)
        ));
    }
    setSpotLight (args) {
        return this.withScene(scene => scene.lights.setSpot(
            name(args.NAME), number(args.ANGLE, 0.1, 90), number(args.PENUMBRA, 0, 1)
        ));
    }
    setLightVisible (args) {
        return this.withScene(scene => scene.lights.setVisible(name(args.NAME), args.ENABLED !== 'off'));
    }
    deleteLight (args) {
        if (this.pendingScene) return this.withScene(scene => scene.lights.delete(name(args.NAME)));
    }
    clearLights () {
        if (this.pendingScene) return this.withScene(scene => scene.lights.clear());
    }
    lightExists (args) {
        return Boolean(this.scene && this.scene.lights.exists(name(args.NAME)));
    }
    lightInfo (args) {
        if (!this.scene) return 0;
        try {
            return this.scene.lights.info(name(args.NAME), Cast.toString(args.PROPERTY));
        } catch (error) {
            this.lastResult = error.message;
            return 0;
        }
    }
    boundEntityName (args, util) {
        const binding = legacyBinding(util && util.target);
        if (binding) return binding.name;
        const id = this.manager && this.manager.selectedId;
        return id && id.includes(':') ? decodeURIComponent(id.slice(id.indexOf(':') + 1)) :
            id === 'camera' ? '主相机' : id === 'scene' ? '主场景' : '';
    }
    boundEntityType (args, util) {
        const binding = legacyBinding(util && util.target);
        const id = this.manager && this.manager.selectedId;
        const kind = binding ? binding.kind : id && id.split(':')[0];
        return {scene: '场景', camera: '相机', model: '模型', light: '光源'}[kind] || '';
    }
    boundEntityExists (args, util) {
        const binding = legacyBinding(util && util.target) || (this.manager && this.manager.selectedId ?
            {kind: this.manager.selectedId.split(':')[0], name: this.boundEntityName({}, {})} : null);
        if (!binding || !this.scene || this.scene.disposed) return false;
        if (binding.kind === 'model') return this.scene.objects.has(binding.name);
        if (binding.kind === 'light') return this.scene.lights.exists(binding.name);
        return binding.name === (binding.kind === 'scene' ? '主场景' : '主相机');
    }
    refreshRoleSnapshots () {
        return this.managerTools().then(manager => manager.notify());
    }
    render () {
        return this.withScene(scene => {
            scene.invalidate();
            scene.render();
        });
    }
    result () {
        return this.lastResult;
    }
}

export const installPlanet3D = vm => {
    if (installed.has(vm)) return;
    installed.add(vm);
    if (vm.runtime) vm.runtime.planet3DVM = vm;
    vm.extensionManager.addBuiltinExtension(PLANET_3D_EXTENSION_ID, Planet3DExtension);
};
