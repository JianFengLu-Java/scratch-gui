import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import EventEmitter from 'events';
import {Planet3DManager, MANAGER_OPEN_EVENT, MANAGER_CHANGED_EVENT}
    from '../../../src/components/planet-3d-manager/planet-3d-manager';

jest.mock('../../../src/containers/modal.jsx', () => 'Modal');
const clone = value => JSON.parse(JSON.stringify(value));
const point = (x = 0, y = 0, z = 0) => ({x, y, z});
const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((yes, no) => {resolve = yes; reject = no;});
    return {promise, resolve, reject};
};
const settle = async () => act(async () => {
    for (let index = 0; index < 40; index++) await Promise.resolve();
});
const text = node => typeof node === 'string' ? node :
    node && node.children ? node.children.map(text).join('') : '';
let runtime;
let controller;
let renderer;
let records;
let modelAssets;
let environments;
const initial = () => [
    {id: 'scene', kind: 'scene', name: '主场景', type: 'scene', exists: true, visible: true,
        background: '#edf2f7', environment: {mode: 'sky', intensity: 1, rotation: 0, elevation: 35, azimuth: 135}},
    {id: 'camera', kind: 'camera', name: '主相机', type: 'camera', exists: true, visible: true,
        position: point(300, 220, 420), angles: {yaw: 35, pitch: -20, roll: 0}, fov: 45, near: 0.1, far: 100000,
        mouseMode: 'orbit'},
    {id: 'model:box', kind: 'model', name: '方块', type: 'box', exists: true, visible: true,
        position: point(), rotation: point(), scale: point(1, 1, 1), primitive: 'box'},
    {id: 'light:spot', kind: 'light', name: '聚光灯', type: 'spot', exists: true, visible: true,
        position: point(100, 200, 300), target: point(), color: '#ffffff', intensity: 100000,
        distance: 0, decay: 2, angle: 45, penumbra: 0.2}
];
const button = label => renderer.root.findAllByType('button').find(node => text(node).trim() === label);
const input = field => renderer.root.findByProps({id: `planet-3d-manager-${field}`});
const choose = async id => {
    const record = records.get(id);
    const labels = {scene: '场景', camera: '相机', model: '模型', light: '光照'};
    act(() => renderer.root.findByProps({'aria-label': `${labels[record.kind]}：${record.name}`}).props.onClick());
    await settle();
};
const change = (field, value) => act(() => input(field).props.onChange({target: {value}}));
const submit = () => act(() => renderer.root.findByType('form').props.onSubmit({preventDefault: jest.fn()}));
const open = async () => {
    act(() => {runtime.emit(MANAGER_OPEN_EVENT, controller);});
    await settle();
};
beforeEach(() => {
    jest.useFakeTimers();
    runtime = new EventEmitter();
    records = new Map(initial().map(item => [item.id, item]));
    modelAssets = [{text: '飞船', value: 'ship'}];
    environments = [{text: '摄影棚', value: 'studio'}];
    controller = {
        selectedId: 'model:box',
        extension: {
            runtime,
            modelMenu: jest.fn(() => modelAssets), environmentMenu: jest.fn(() => environments),
            importLocalModel: jest.fn(async () => null), importModelFolder: jest.fn(async () => null),
            importEnvironmentButton: jest.fn(async () => null)
        },
        list: jest.fn(() => [...records.values()].map(clone)),
        read: jest.fn(async id => clone(records.get(id))),
        select: jest.fn(id => {controller.selectedId = id;}),
        snapshot: jest.fn(async id => `data:image/png;base64,fixture-${id}`),
        createScene: jest.fn(async () => {
            records.get('scene').exists = true; records.get('camera').exists = true;
            return 'scene';
        }),
        closeScene: jest.fn(async () => {
            records.get('scene').exists = false; records.get('camera').exists = false;
            records.delete('model:box'); records.delete('light:spot'); return 'scene';
        }),
        createPrimitive: jest.fn(async () => 'model:box'), createAsset: jest.fn(async () => 'model:box'),
        createLight: jest.fn(async () => 'light:spot'), duplicate: jest.fn(async () => 'model:box'),
        delete: jest.fn(async id => {records.delete(id); return 'scene';}),
        focus: jest.fn(async () => {}), openMaterial: jest.fn(async () => {}),
        update: jest.fn(async (id, patch) => {
            records.set(id, {...records.get(id), ...patch}); return id;
        })
    };
    act(() => {renderer = TestRenderer.create(<Planet3DManager vm={{runtime}} />);});
});
afterEach(() => {
    act(() => renderer.unmount());
    jest.useRealTimers();
});

test('opens the native modal, groups internal entities and loads real snapshot URLs', async () => {
    await open();
    expect(renderer.root.findByType('Modal').props.contentLabel).toBe('3D 创作管理器');
    expect(controller.snapshot.mock.calls.map(call => call[0])).toEqual(['scene', 'camera', 'model:box', 'light:spot']);
    expect(renderer.root.findAllByType('img').every(node => node.props.src.startsWith('data:image/png;'))).toBe(true);
    expect(input('name').props.value).toBe('方块');
    expect(button('应用更改').props.disabled).toBe(true);
});

test('absent scene/camera rows show a clear creation action instead of querying missing snapshots', async () => {
    records = new Map(initial().slice(0, 2).map(item => [item.id, {...item, exists: false}]));
    controller.selectedId = 'scene';
    await open();
    expect(controller.read).not.toHaveBeenCalled();
    expect(controller.snapshot).not.toHaveBeenCalled();
    expect(button('创建 3D 场景')).toBeTruthy();
    act(() => {button('创建 3D 场景').props.onClick();});
    await settle();
    expect(controller.createScene).toHaveBeenCalledTimes(1);
    expect(input('environment-mode').props.value).toBe('sky');
});

test('applies one numeric model patch including rename, visibility and transform', async () => {
    await open();
    change('name', '新的名称'); change('position-x', '15.5'); change('rotation-y', '45'); change('scale-z', '2');
    const checkbox = renderer.root.findAllByType('input').find(node => node.props.type === 'checkbox');
    act(() => checkbox.props.onChange({target: {checked: false}}));
    submit(); await settle();
    expect(controller.update).toHaveBeenCalledWith('model:box', {name: '新的名称', visible: false,
        position: point(15.5, 0, 0), rotation: point(0, 45, 0), scale: point(1, 1, 2)});
    expect(button('应用更改').props.disabled).toBe(true);
});

test('keeps a draft through background refresh and discards it only on explicit action', async () => {
    await open(); change('position-x', '77');
    const readCount = controller.read.mock.calls.length;
    act(() => {runtime.emit(MANAGER_CHANGED_EVENT); jest.advanceTimersByTime(160);});
    await settle();
    expect(controller.read).toHaveBeenCalledTimes(readCount);
    expect(input('position-x').props.value).toBe('77');
    await choose('model:box');
    expect(input('position-x').props.value).toBe('77');
    act(() => button('放弃更改').props.onClick());
    expect(input('position-x').props.value).toBe(0);
    expect(controller.update).not.toHaveBeenCalled();
});

test('ignores stale record responses after selecting a different entity', async () => {
    const old = deferred();
    controller.read.mockImplementation(id => id === 'model:box' ? old.promise : Promise.resolve(clone(records.get(id))));
    await open(); await choose('light:spot');
    expect(input('name').props.value).toBe('聚光灯');
    await act(async () => old.resolve(clone(records.get('model:box'))));
    await settle();
    expect(input('name').props.value).toBe('聚光灯');
    expect(input('angle').props.value).toBe(45);
});

test('handles async selection failures, ignoring obsolete requests and project cancellation', async () => {
    await open();
    const previous = deferred();
    controller.select.mockImplementation(id => {
        controller.selectedId = id;
        return id === 'camera' ? previous.promise : Promise.resolve(id);
    });
    await choose('camera'); await choose('light:spot');
    await act(async () => previous.reject(new Error('旧选择失败'))); await settle();
    expect(renderer.root.findAllByProps({role: 'alert'})).toHaveLength(0);
    controller.select.mockRejectedValueOnce(new Error('无法选择对象'));
    await choose('model:box');
    expect(renderer.root.findByProps({role: 'alert'}).children.join('')).toBe('无法选择对象');
    controller.select.mockRejectedValueOnce(Object.assign(new Error('已取消'), {name: 'AbortError'}));
    await choose('camera');
    expect(renderer.root.findAllByProps({role: 'alert'})).toHaveLength(0);
});

test('validates projection and sends camera-specific values without a model name or rotation patch', async () => {
    await open(); await choose('camera');
    change('fov', '60'); change('near', '100'); change('far', '20');
    expect(button('应用更改').props.disabled).toBe(true);
    change('near', '0.2'); change('far', '5000'); change('angles-yaw', '80');
    change('target-x', '20');
    submit(); await settle();
    expect(controller.update).toHaveBeenCalledWith('camera', {position: point(300, 220, 420),
        angles: {yaw: 80, pitch: -20, roll: 0}, fov: 60, near: 0.2, far: 5000, mouseMode: 'orbit',
        target: point(20, 0, 0)});
});

test('edits spotlight controls and validates numeric drafts before sending', async () => {
    await open(); await choose('light:spot');
    change('intensity', '250000'); change('target-z', '-20'); change('distance', '600'); change('decay', '2.5');
    change('angle', '25'); change('penumbra', '0.6');
    submit(); await settle();
    expect(controller.update).toHaveBeenCalledWith('light:spot', {name: '聚光灯', visible: true,
        position: point(100, 200, 300), color: '#ffffff', intensity: 250000,
        target: point(0, 0, -20), distance: 600, decay: 2.5, angle: 25, penumbra: 0.6});
    change('position-x', '');
    expect(button('应用更改').props.disabled).toBe(true);
});

test('scene environment controls select imported HDR and retain its background mode', async () => {
    await open(); await choose('scene');
    expect(input('environment-mode').findAllByType('option').map(node => node.props.value)).toEqual(['sky', 'hdr', 'off']);
    change('environment-mode', 'hdr');
    expect(button('应用更改').props.disabled).toBe(true);
    change('environment-assetName', 'studio'); change('environment-intensity', '2.5');
    change('environment-rotation', '90');
    submit(); await settle();
    expect(controller.update).toHaveBeenCalledWith('scene', {background: '#edf2f7', environment: {
        mode: 'hdr', assetName: 'studio', intensity: 2.5, rotation: 90, elevation: 35, azimuth: 135, asBackground: true},
    rendering: {quality: 'balanced', resolutionScale: 1, exposure: 1, shadows: false, toneMapping: 'aces'},
    lighting: {ambient: 1.5, directional: 3, position: point(200, 400, 300)}});
});

test('uses compatible rendering defaults and applies the five WebGL settings as one scene patch', async () => {
    await open(); await choose('scene');
    expect(input('rendering-quality').props.value).toBe('balanced');
    expect(input('rendering-resolutionScale').props.value).toBe(1);
    expect(input('rendering-exposure').props.value).toBe(1);
    expect(input('rendering-shadows').props.checked).toBe(false);
    expect(input('rendering-toneMapping').props.value).toBe('aces');
    change('rendering-quality', 'high'); change('rendering-resolutionScale', '1.5');
    change('rendering-exposure', '2.2'); change('rendering-toneMapping', 'neutral');
    act(() => input('rendering-shadows').props.onChange({target: {checked: true}}));
    submit(); await settle();
    expect(controller.update.mock.calls[0][1].rendering).toEqual({quality: 'high', resolutionScale: 1.5,
        exposure: 2.2, shadows: true, toneMapping: 'neutral'});
});

test('rejects invalid rendering resolution and exposure before applying a scene patch', async () => {
    await open(); await choose('scene');
    change('rendering-resolutionScale', '0.25');
    expect(button('应用更改').props.disabled).toBe(true);
    change('rendering-resolutionScale', '2'); change('rendering-exposure', '6');
    expect(button('应用更改').props.disabled).toBe(true);
    expect(controller.update).not.toHaveBeenCalled();
    change('rendering-exposure', '0');
    expect(button('应用更改').props.disabled).toBe(false);
});

test('reads compatible default light settings and submits nested light position with the scene', async () => {
    await open(); await choose('scene');
    expect(input('lighting-ambient').props.value).toBe(1.5);
    expect(input('lighting-directional').props.value).toBe(3);
    expect(input('lighting-position-x').props.value).toBe(200);
    change('lighting-ambient', '0.05'); change('lighting-directional', '2.5');
    change('lighting-position-x', '-200'); change('lighting-position-y', '350');
    change('lighting-position-z', '175');
    submit(); await settle();
    expect(controller.update.mock.calls[0][1].lighting).toEqual({ambient: 0.05, directional: 2.5,
        position: point(-200, 350, 175)});
    change('lighting-ambient', '21');
    expect(button('应用更改').props.disabled).toBe(true);
});

test('opens native file pickers synchronously, gates duplicate actions and refreshes asset menus', async () => {
    const picker = deferred(); controller.extension.importLocalModel.mockReturnValue(picker.promise);
    await open();
    act(() => {button('导入模型').props.onClick();});
    expect(controller.extension.importLocalModel).toHaveBeenCalledTimes(1);
    expect(button('导入模型').props.disabled).toBe(true);
    act(() => {button('导入模型').props.onClick();});
    expect(controller.extension.importLocalModel).toHaveBeenCalledTimes(1);
    modelAssets = [...modelAssets, {text: '机器人', value: 'robot'}];
    await act(async () => picker.resolve('robot')); await settle();
    expect(input('asset').findAllByType('option').map(node => node.props.value)).toContain('robot');
    change('asset', 'robot');
    act(() => {button('创建物体').props.onClick();}); await settle();
    expect(controller.createAsset).toHaveBeenCalledWith({assetName: 'robot', name: 'robot1', size: 100});
});

test('creates the selected primitive and uses physical intensity for local lights', async () => {
    await open();
    const shape = renderer.root.findByProps({'aria-label': '基本体类型'});
    act(() => shape.props.onChange({target: {value: 'sphere'}}));
    act(() => {button('创建基本体').props.onClick();}); await settle();
    expect(controller.createPrimitive).toHaveBeenCalledWith({name: '球体1', shape: 'sphere', color: '#379bd6'});
    act(() => {button('添加灯').props.onClick();}); await settle();
    expect(controller.createLight).toHaveBeenCalledWith({name: '点光源1', type: 'point', color: '#fff1d6', intensity: 100000});
});

test('serializes Apply, preserves failed drafts and allows a concrete retry', async () => {
    const pending = deferred(); controller.update.mockReturnValueOnce(pending.promise);
    await open(); change('position-x', '30');
    submit(); submit();
    expect(controller.update).toHaveBeenCalledTimes(1);
    expect(button('正在应用…').props.disabled).toBe(true);
    await act(async () => pending.reject(new Error('保存失败'))); await settle();
    expect(renderer.root.findByProps({role: 'alert'}).children.join('')).toBe('保存失败');
    expect(input('position-x').props.value).toBe('30');
    submit(); await settle();
    expect(controller.update).toHaveBeenCalledTimes(2);
    expect(input('position-x').props.value).toBe(30);
});

test('duplicates, focuses and deletes internal entities without native sprite operations', async () => {
    await open();
    act(() => {button('复制').props.onClick();}); await settle();
    expect(controller.duplicate).toHaveBeenCalledWith('model:box', '方块副本1');
    act(() => {button('聚焦').props.onClick();}); await settle();
    expect(controller.focus).toHaveBeenCalledWith('model:box');
    act(() => {button('删除').props.onClick();}); await settle();
    expect(controller.delete).toHaveBeenCalledWith('model:box');
    expect(renderer.root.findAllByProps({'aria-label': '模型：方块'})).toHaveLength(0);
});

test('material entry closes the manager so two native modals do not remain stacked', async () => {
    await open(); act(() => {button('材质').props.onClick();}); await settle();
    expect(controller.openMaterial).toHaveBeenCalledWith('model:box');
    expect(renderer.root.findAllByType('Modal')).toHaveLength(0);
    expect(runtime.listenerCount(MANAGER_CHANGED_EVENT)).toBe(0);
});

test('thumbnail failure is recoverable and never blocks inspecting or editing an entity', async () => {
    controller.snapshot.mockRejectedValue(new Error('GPU 不可用'));
    await open();
    expect(input('name').props.value).toBe('方块');
    change('position-x', '10'); expect(button('应用更改').props.disabled).toBe(false);
    controller.snapshot.mockImplementation(async id => `data:image/png;base64,retry-${id}`);
    act(() => renderer.root.findByProps({'aria-label': '刷新 3D 列表与缩略图'}).props.onClick());
    await settle();
    expect(renderer.root.findAllByType('img').some(node => node.props.src.includes('retry-model:box'))).toBe(true);
    expect(input('position-x').props.value).toBe('10');
});

test('project replacement closes the dialog and late reads and snapshots cannot affect a new dialog', async () => {
    const oldRead = deferred(); const oldImage = deferred();
    controller.read.mockReturnValue(oldRead.promise); controller.snapshot.mockReturnValue(oldImage.promise);
    await open();
    act(() => {runtime.emit('PROJECT_LOADED');});
    expect(renderer.root.findAllByType('Modal')).toHaveLength(0);
    controller.read.mockImplementation(async id => clone(records.get(id)));
    controller.snapshot.mockImplementation(async id => `data:image/png;base64,new-${id}`);
    await open();
    await act(async () => {oldRead.resolve({...records.get('model:box'), name: '旧对象'}); oldImage.resolve('old-image');});
    await settle();
    expect(input('name').props.value).toBe('方块');
    expect(renderer.root.findAllByType('img').every(node => node.props.src !== 'old-image')).toBe(true);
    act(() => renderer.unmount());
    expect(runtime.listenerCount(MANAGER_OPEN_EVENT)).toBe(0);
    expect(runtime.listenerCount(MANAGER_CHANGED_EVENT)).toBe(0);
});

test('offers legacy cleanup only when safe candidates exist and runs it only after a click', async () => {
    controller.extension.legacyRoleCount = jest.fn(() => 3);
    const cleanup = deferred();
    controller.extension.cleanupLegacyRoles = jest.fn(() => cleanup.promise);
    await open();
    expect(controller.extension.cleanupLegacyRoles).not.toHaveBeenCalled();
    expect(button('清理旧占位角色 (3)')).toBeTruthy();
    act(() => {button('清理旧占位角色 (3)').props.onClick();});
    expect(controller.extension.cleanupLegacyRoles).toHaveBeenCalledTimes(1);
    expect(button('清理旧占位角色 (3)').props.disabled).toBe(true);
    controller.extension.legacyRoleCount.mockReturnValue(0);
    await act(async () => cleanup.resolve()); await settle();
    expect(button('清理旧占位角色 (3)')).toBeFalsy();
});

test('stop refreshes missing scene state while retaining the internal manager', async () => {
    await open(); await choose('scene');
    change('environment-rotation', '50');
    records = new Map(initial().slice(0, 2).map(item => [item.id, {...item, exists: false}]));
    act(() => {runtime.emit('PROJECT_STOP_ALL'); jest.advanceTimersByTime(160);});
    await settle();
    expect(renderer.root.findAllByType('Modal')).toHaveLength(1);
    expect(button('创建 3D 场景')).toBeTruthy();
    expect(renderer.root.findAllByType('form')).toHaveLength(0);
});
