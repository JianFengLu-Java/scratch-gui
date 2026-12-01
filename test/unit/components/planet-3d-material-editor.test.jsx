import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import EventEmitter from 'events';
import {MATERIAL_EDITOR_EVENT, Planet3DMaterialEditor} from '../../../src/components/planet-3d-material-editor/planet-3d-material-editor';

let mockDelayModalChildren = false;
jest.mock('../../../src/containers/modal.jsx', () => {
    const React = require('react');
    return function MockModal (props) {
        return React.createElement('Modal', props, mockDelayModalChildren ? null : props.children);
    };
});

const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return {promise, resolve, reject};
};
const material = {color: '#379bd6', opacity: 1, roughness: 0.65, metalness: 0,
    wireframe: false, side: 'front', texture: '__original__', repeatX: 1, repeatY: 1, offsetX: 0, offsetY: 0};
const mockPreview = () => ({update: jest.fn(async () => {}), dispose: jest.fn()});
const settle = async () => act(async () => {
    for (let index = 0; index < 10; index++) await Promise.resolve();
});
const event = () => ({preventDefault: jest.fn()});

let runtime;
let extension;
let preview;
let renderer;
let textures;
let vm;
beforeEach(() => {
    mockDelayModalChildren = false;
    runtime = new EventEmitter();
    vm = {runtime};
    preview = mockPreview();
    textures = [{text: '保留模型原贴图', value: '__original__'}, {text: '无贴图', value: ''}];
    extension = {
        editorObjects: jest.fn(() => [
            {name: '立方体', parts: [{id: '0:0', name: '外壳'}, {id: '', name: '全部材质'}]},
            {name: '球体', parts: [{id: '0:0', name: '球面'}]}
        ]),
        readMaterialState: jest.fn(() => ({...material})),
        textureMenu: jest.fn(() => textures),
        createMaterialPreview: jest.fn(async () => preview),
        commitMaterial: jest.fn(async () => {}),
        importTextureFromPicker: jest.fn(async () => null)
    };
    act(() => {
        renderer = TestRenderer.create(<Planet3DMaterialEditor vm={vm} />, {
            createNodeMock: element => element.type === 'canvas' ? {canvas: true} : null
        });
    });
});
afterEach(() => act(() => renderer.unmount()));
const open = async () => {
    act(() => runtime.emit(MATERIAL_EDITOR_EVENT, extension));
    await settle();
};
const input = field => renderer.root.findByProps({id: `planet-3d-material-${field}`});
const submit = () => renderer.root.findByType('form').props.onSubmit(event());
const applyButton = () => renderer.root.findByProps({type: 'submit'});
const modal = () => renderer.root.findByType('Modal');

test('initializes the preview once when the modal portal mounts its canvas after opening', async () => {
    mockDelayModalChildren = true;
    await open();
    expect(renderer.root.findAllByType('canvas')).toHaveLength(0);
    expect(extension.createMaterialPreview).not.toHaveBeenCalled();

    // ReactModal creates its portal subtree after the parent's first effects.
    // The editor must observe the canvas arriving even though the object is unchanged.
    mockDelayModalChildren = false;
    act(() => renderer.update(<Planet3DMaterialEditor vm={vm} />));
    await settle();
    expect(renderer.root.findAllByType('canvas')).toHaveLength(1);
    expect(extension.createMaterialPreview).toHaveBeenCalledTimes(1);
    expect(extension.createMaterialPreview).toHaveBeenCalledWith('立方体', {canvas: true});
    expect(preview.update).toHaveBeenCalledWith('0:0', material);
    expect(applyButton().props.disabled).toBe(false);

    act(() => renderer.update(<Planet3DMaterialEditor vm={vm} />));
    await settle();
    expect(extension.createMaterialPreview).toHaveBeenCalledTimes(1);
});

test('previews independent drafts without rebuilding the preview or applying to the stage on cancel', async () => {
    expect(renderer.toJSON()).toBeNull();
    await open();
    expect(extension.createMaterialPreview).toHaveBeenCalledWith('立方体', {canvas: true});
    expect(extension.readMaterialState).toHaveBeenCalledWith('立方体', '0:0');
    expect(applyButton().props.disabled).toBe(false);
    act(() => input('color').props.onChange({target: {value: '#ff0000'}}));
    await settle();
    act(() => input('roughness').props.onChange({target: {value: '0.3'}}));
    await settle();
    expect(extension.createMaterialPreview).toHaveBeenCalledTimes(1);
    expect(preview.update).toHaveBeenLastCalledWith('0:0', expect.objectContaining({color: '#ff0000', roughness: 0.3}));
    expect(extension.commitMaterial).not.toHaveBeenCalled();
    act(() => modal().props.onRequestClose());
    expect(renderer.toJSON()).toBeNull();
    expect(preview.dispose).toHaveBeenCalledTimes(1);
});

test('apply submits only once, keeps pending state, and closes after success', async () => {
    const commit = deferred();
    extension.commitMaterial.mockReturnValue(commit.promise);
    await open();
    act(() => {
        submit();
        submit();
    });
    expect(extension.commitMaterial).toHaveBeenCalledTimes(1);
    expect(extension.commitMaterial).toHaveBeenCalledWith('立方体', '0:0', material);
    expect(applyButton().props.disabled).toBe(true);
    expect(modal().props.hideClose).toBe(true);
    await act(async () => commit.resolve());
    expect(renderer.toJSON()).toBeNull();
    expect(preview.dispose).toHaveBeenCalledTimes(1);
});

test('apply failures preserve the draft and allow retry', async () => {
    extension.commitMaterial.mockRejectedValueOnce(new Error('材质保存失败'));
    await open();
    await act(async () => submit());
    expect(renderer.root.findByProps({role: 'alert'}).children.join('')).toBe('材质保存失败');
    expect(applyButton().props.disabled).toBe(false);
    await act(async () => submit());
    expect(extension.commitMaterial).toHaveBeenCalledTimes(2);
    expect(renderer.toJSON()).toBeNull();
});

test('preview initialization failures offer retry without applying the material', async () => {
    extension.createMaterialPreview.mockRejectedValueOnce(new Error('WebGL 初始化失败'));
    await open();
    expect(renderer.root.findByProps({role: 'alert'}).children.join('')).toBe('WebGL 初始化失败');
    expect(applyButton().props.disabled).toBe(true);
    const retry = renderer.root.findAllByType('button').find(item => item.children.includes('重试预览'));
    act(() => retry.props.onClick());
    await settle();
    expect(extension.createMaterialPreview).toHaveBeenCalledTimes(2);
    expect(applyButton().props.disabled).toBe(false);
    expect(extension.commitMaterial).not.toHaveBeenCalled();
});

test('object changes dispose late previews and ignore old material reads', async () => {
    const oldPreview = deferred();
    const oldMaterial = deferred();
    const old = mockPreview();
    extension.createMaterialPreview.mockImplementationOnce(() => oldPreview.promise);
    extension.readMaterialState.mockImplementationOnce(() => oldMaterial.promise);
    act(() => runtime.emit(MATERIAL_EDITOR_EVENT, extension));
    await settle();
    act(() => input('object').props.onChange({target: {value: '球体'}}));
    await settle();
    expect(extension.createMaterialPreview).toHaveBeenLastCalledWith('球体', {canvas: true});
    await act(async () => {
        oldPreview.resolve(old);
        oldMaterial.resolve({...material, color: '#ff0000'});
    });
    await settle();
    expect(old.dispose).toHaveBeenCalledTimes(1);
    expect(old.update).not.toHaveBeenCalled();
    expect(input('color').props.value).toBe(material.color);
    expect(preview.dispose).not.toHaveBeenCalled();
});

test('rapid material changes serialize updates and keep only the latest queued draft', async () => {
    const firstUpdate = deferred();
    preview.update.mockImplementationOnce(() => firstUpdate.promise);
    await open();
    expect(preview.update).toHaveBeenCalledTimes(1);
    act(() => input('roughness').props.onChange({target: {value: '0.2'}}));
    await settle();
    act(() => input('roughness').props.onChange({target: {value: '0.8'}}));
    await settle();
    expect(preview.update).toHaveBeenCalledTimes(1);
    expect(applyButton().props.disabled).toBe(true);
    await act(async () => firstUpdate.resolve());
    await settle();
    expect(preview.update).toHaveBeenCalledTimes(2);
    expect(preview.update).toHaveBeenLastCalledWith('0:0', expect.objectContaining({roughness: 0.8}));
    expect(applyButton().props.disabled).toBe(false);
    expect(extension.createMaterialPreview).toHaveBeenCalledTimes(1);
});

test.each(['PROJECT_STOP_ALL', 'PROJECT_LOADED', 'RUNTIME_DISPOSED'])(
    '%s closes the dialog and disposes the preview', async lifecycle => {
        await open();
        act(() => runtime.emit(lifecycle));
        expect(renderer.toJSON()).toBeNull();
        expect(preview.dispose).toHaveBeenCalledTimes(1);
        expect(extension.commitMaterial).not.toHaveBeenCalled();
    });

test('empty scenes explain what is missing and do not allocate a preview', async () => {
    extension.editorObjects.mockReturnValue([]);
    await open();
    expect(renderer.root.findByProps({role: 'status'}).findByType('strong').children.join('')).toBe('暂无可编辑的 3D 物体');
    expect(applyButton().props.disabled).toBe(true);
    expect(extension.createMaterialPreview).not.toHaveBeenCalled();
});

test('texture imports refresh options, select the new asset, and never auto-apply material', async () => {
    extension.importTextureFromPicker.mockImplementation(async () => {
        textures = [...textures, {text: '木纹', value: '木纹'}];
        return {name: '木纹'};
    });
    await open();
    const button = renderer.root.findAllByType('button').find(item => item.children.includes('从本地导入贴图'));
    await act(async () => button.props.onClick());
    await settle();
    expect(input('texture').props.value).toBe('木纹');
    expect(preview.update).toHaveBeenLastCalledWith('0:0', expect.objectContaining({texture: '木纹'}));
    expect(extension.commitMaterial).not.toHaveBeenCalled();
});

test('invalid numeric edits disable submission and lifecycle close discards a pending preview', async () => {
    await open();
    act(() => input('repeatX').props.onChange({target: {value: ''}}));
    expect(applyButton().props.disabled).toBe(true);
    act(() => input('repeatX').props.onChange({target: {value: '2'}}));
    await settle();
    expect(applyButton().props.disabled).toBe(false);
    act(() => modal().props.onRequestClose());
    const pending = deferred();
    const late = mockPreview();
    extension.createMaterialPreview.mockReturnValueOnce(pending.promise);
    act(() => runtime.emit(MATERIAL_EDITOR_EVENT, extension));
    await settle();
    act(() => runtime.emit('PROJECT_STOP_ALL'));
    await act(async () => pending.resolve(late));
    expect(late.dispose).toHaveBeenCalledTimes(1);
    expect(renderer.toJSON()).toBeNull();
});
