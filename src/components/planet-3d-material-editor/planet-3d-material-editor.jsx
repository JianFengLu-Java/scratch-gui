/* eslint-disable react/jsx-no-bind, react/jsx-no-literals */
import React, {useCallback, useEffect, useRef, useState} from 'react';
import PropTypes from 'prop-types';
import {BoxIcon, ImagePlusIcon, PaintbrushIcon} from 'lucide-react';
import Modal from '../../containers/modal.jsx';
import styles from './planet-3d-material-editor.css';

export const MATERIAL_EDITOR_EVENT = 'PLANET_3D_MATERIAL_EDITOR';
const defaults = {color: '#ffffff',
    opacity: 1,
    roughness: 0.65,
    metalness: 0,
    wireframe: false,
    side: 'front',
    texture: '__original__',
    repeatX: 1,
    repeatY: 1,
    offsetX: 0,
    offsetY: 0};
const coordinates = [['repeatX', '水平平铺'], ['repeatY', '垂直平铺'],
    ['offsetX', '水平偏移'], ['offsetY', '垂直偏移']];
const message = (error, fallback) => (error && error.message) || fallback;
const partsFor = object => (object && object.parts && object.parts.length ? object.parts : [{id: '', name: '全部材质'}]);
const readObjects = extension => {
    const objects = extension.editorObjects();
    return Array.isArray(objects) ? objects.filter(object => object && typeof object.name === 'string') : [];
};
const readTextures = extension => {
    const entries = extension.textureMenu();
    return Array.isArray(entries) ? entries : [];
};
const draftState = state => {
    const draft = {...defaults};
    Object.keys(defaults).forEach(key => {
        if (typeof state[key] !== 'undefined') draft[key] = state[key];
    });
    if (!/^#[a-f0-9]{6}$/i.test(draft.color)) return null;
    for (const key of ['opacity', 'roughness', 'metalness', 'repeatX', 'repeatY', 'offsetX', 'offsetY']) {
        if (draft[key] === '' || !Number.isFinite(Number(draft[key]))) return null;
        draft[key] = Number(draft[key]);
        if (['opacity', 'roughness', 'metalness'].includes(key) && (draft[key] < 0 || draft[key] > 1)) return null;
        if (Math.abs(draft[key]) > 1000) return null;
    }
    return draft;
};

const MaterialDialog = ({extension, onClose}) => {
    const [objects] = useState(() => {
        try {
            return readObjects(extension);
        } catch (error) {
            return [];
        }
    });
    const [objectName, setObjectName] = useState((objects[0] && objects[0].name) || '');
    const selectedObject = objects.find(object => object.name === objectName);
    const parts = partsFor(selectedObject);
    const [part, setPart] = useState(parts[0].id);
    const [form, setForm] = useState(defaults);
    const [textures, setTextures] = useState(() => {
        try {
            return readTextures(extension);
        } catch (error) {
            return [];
        }
    });
    const [selectionPending, setSelectionPending] = useState(Boolean(objectName));
    const [previewPending, setPreviewPending] = useState(Boolean(objectName));
    const [previewAttempt, setPreviewAttempt] = useState(0);
    const [previewVersion, setPreviewVersion] = useState(0);
    const [previewUpdating, setPreviewUpdating] = useState(false);
    const [busy, setBusy] = useState('');
    const [selectionError, setSelectionError] = useState('');
    const [previewError, setPreviewError] = useState('');
    const [updateError, setUpdateError] = useState('');
    const [actionError, setActionError] = useState('');
    const mounted = useRef(true);
    const [canvas, setCanvas] = useState(null);
    const canvasKey = `${objectName}/${previewAttempt}`;
    const canvasRef = useCallback(element => {
        setCanvas(element ? {element, key: canvasKey} : null);
    }, [canvasKey]);
    const preview = useRef(null);
    const updateRevision = useRef(0);
    const updateChain = useRef(Promise.resolve());
    const operation = useRef(false);
    const releaseOperation = () => {
        operation.current = false;
        if (mounted.current) setBusy('');
    };

    useEffect(() => () => {
        mounted.current = false;
    }, []);
    useEffect(() => {
        if (!objectName) return;
        let active = true;
        setSelectionPending(true);
        setSelectionError('');
        setActionError('');
        Promise.resolve().then(() => extension.readMaterialState(objectName, part))
            .then(state => {
                if (!active) return;
                setForm({...defaults, ...state});
                setSelectionPending(false);
            })
            .catch(error => {
                if (!active) return;
                setSelectionPending(false);
                setSelectionError(message(error, '无法读取材质，请重新选择部件。'));
            });
        return () => {
            active = false;
        };
    }, [extension, objectName, part]);

    useEffect(() => {
        if (!objectName || !canvas || canvas.key !== canvasKey) return;
        let active = true;
        let owned = null;
        updateRevision.current++;
        updateChain.current = Promise.resolve();
        setPreviewPending(true);
        setPreviewError('');
        setUpdateError('');
        setPreviewUpdating(false);
        Promise.resolve().then(() => extension.createMaterialPreview(objectName, canvas.element))
            .then(value => {
                if (!active) {
                    if (value) value.dispose();
                    return;
                }
                owned = value;
                preview.current = value;
                setPreviewPending(false);
                setPreviewVersion(version => version + 1);
            })
            .catch(error => {
                if (!active) return;
                setPreviewPending(false);
                setPreviewError(message(error, '预览加载失败，请重新选择物体。'));
            });
        return () => {
            active = false;
            updateRevision.current++;
            if (preview.current === owned) preview.current = null;
            if (owned) owned.dispose();
        };
    }, [extension, objectName, previewAttempt, canvas, canvasKey]);

    const draft = draftState(form);
    useEffect(() => {
        const current = preview.current;
        const state = draftState(form);
        if (!current || !state || selectionPending || previewPending || selectionError) return;
        const revision = ++updateRevision.current;
        setPreviewUpdating(true);
        setUpdateError('');
        // Serialize asynchronous texture updates, keeping only the newest queued
        // draft. An old load can never overwrite a newer selection or preview.
        updateChain.current = updateChain.current.catch(() => {}).then(() => {
            if (revision !== updateRevision.current || current !== preview.current || !mounted.current) return;
            return current.update(part, state);
        })
            .then(() => {
                if (revision === updateRevision.current && mounted.current) setPreviewUpdating(false);
            })
            .catch(error => {
                if (revision !== updateRevision.current || !mounted.current) return;
                setPreviewUpdating(false);
                setUpdateError(message(error, '无法预览当前材质，请调整设置后重试。'));
            });
    }, [form, part, previewVersion, previewPending, selectionPending, selectionError]);

    const setField = (field, value) => setForm(previous => ({...previous, [field]: value}));
    const selectObject = event => {
        const next = objects.find(object => object.name === event.target.value);
        if (!next) return;
        setSelectionPending(true);
        setObjectName(next.name);
        setPart(partsFor(next)[0].id);
    };
    const selectPart = event => {
        setSelectionPending(true);
        setPart(event.target.value);
    };
    const apply = async event => {
        event.preventDefault();
        if (operation.current || !draft || selectionPending || previewPending || previewUpdating ||
            selectionError || previewError || updateError || !objectName) return;
        operation.current = true;
        setBusy('apply');
        setActionError('');
        try {
            await extension.commitMaterial(objectName, part, draft);
            if (mounted.current) onClose();
        } catch (error) {
            if (mounted.current) setActionError(message(error, '材质应用失败，请重试。'));
        } finally {
            releaseOperation();
        }
    };
    const importTexture = async () => {
        if (operation.current) return;
        operation.current = true;
        setBusy('import');
        setActionError('');
        try {
            const asset = await extension.importTextureFromPicker();
            if (!mounted.current) return;
            const next = readTextures(extension);
            setTextures(next);
            const value = typeof asset === 'string' ? asset : asset && (asset.value || asset.name);
            if (value && next.some(item => item.value === value)) setField('texture', value);
        } catch (error) {
            if (mounted.current) setActionError(message(error, '贴图导入失败，请重试。'));
        } finally {
            releaseOperation();
        }
    };
    const close = () => {
        if (busy !== 'apply') onClose();
    };
    const loading = selectionPending || previewPending;
    const feedbackError = actionError || selectionError || previewError || updateError;
    const disabled = loading || Boolean(busy) || !objectName;
    const canApply = objectName && draft && !loading && !busy && !previewUpdating &&
        !selectionError && !previewError && !updateError;
    const textureOptions = [...textures];
    if (!textureOptions.some(item => item.value === form.texture)) {
        textureOptions.unshift({text: form.texture === '__original__' ? '保留模型原贴图' :
            form.texture ? `当前贴图：${form.texture}` : '无贴图',
        value: form.texture});
    }

    return (
        <Modal
            id="planet3DMaterialEditor"
            className={styles.modal}
            contentLabel="编辑 3D 材质"
            hideClose={busy === 'apply'}
            shouldCloseOnOverlayClick={false}
            onRequestClose={close}
        >
            <form
                className={styles.form}
                onSubmit={apply}
            >
                {objects.length === 0 ? (
                    <div
                        className={styles.empty}
                        role="status"
                    >
                        <BoxIcon aria-hidden="true" />
                        <strong>暂无可编辑的 3D 物体</strong>
                        <p>先创建基本体或导入模型，再打开材质编辑器。</p>
                    </div>
                ) : (
                    <div className={styles.body}>
                        <section
                            className={styles.previewColumn}
                            aria-label="材质预览"
                        >
                            <div className={styles.selection}>
                                <label htmlFor="planet-3d-material-object">物体</label>
                                <select
                                    id="planet-3d-material-object"
                                    value={objectName}
                                    disabled={Boolean(busy)}
                                    onChange={selectObject}
                                >
                                    {objects.map(object => (<option
                                        key={object.name}
                                        value={object.name}
                                    >{object.name}</option>))}
                                </select>
                                <label htmlFor="planet-3d-material-part">部件</label>
                                <select
                                    id="planet-3d-material-part"
                                    value={part}
                                    disabled={Boolean(busy) || selectionPending}
                                    onChange={selectPart}
                                >
                                    {parts.map(item => (<option
                                        key={item.id}
                                        value={item.id}
                                    >{item.name}</option>))}
                                </select>
                            </div>
                            <div
                                className={styles.viewport}
                                aria-busy={previewPending || previewUpdating}
                            >
                                <canvas
                                    key={canvasKey}
                                    ref={canvasRef}
                                    className={styles.canvas}
                                    aria-label="独立材质预览"
                                />
                                {previewPending && <span
                                    className={styles.previewStatus}
                                    role="status"
                                >正在加载预览…</span>}
                                {previewError && <div className={styles.previewFailure}>
                                    <span>预览暂不可用</span>
                                    <button
                                        className={styles.cancelButton}
                                        type="button"
                                        onClick={() => setPreviewAttempt(value => value + 1)}
                                    >重试预览</button>
                                </div>}
                            </div>
                            <p className={styles.hint}>预览独立于舞台；点击“应用材质”后生效。</p>
                            {previewUpdating && !loading && <p
                                className={styles.updateStatus}
                                role="status"
                            >正在更新预览…</p>}
                        </section>
                        <div className={styles.controls}>
                            <fieldset disabled={disabled}>
                                <legend><PaintbrushIcon aria-hidden="true" />表面</legend>
                                <label
                                    className={styles.colorRow}
                                    htmlFor="planet-3d-material-color"
                                >
                                    <span>颜色</span>
                                    <input
                                        id="planet-3d-material-color"
                                        type="color"
                                        value={/^#[a-f0-9]{6}$/i.test(form.color) ? form.color : '#ffffff'}
                                        onChange={event => setField('color', event.target.value)}
                                    />
                                    <span className={styles.colorValue}>{form.color}</span>
                                </label>
                                {[
                                    ['opacity', '不透明度'], ['roughness', '粗糙度'], ['metalness', '金属度']
                                ].map(([field, label]) => (
                                    <label
                                        className={styles.rangeRow}
                                        key={field}
                                        htmlFor={`planet-3d-material-${field}`}
                                    >
                                        <span>{label}</span><output>{Math.round(Number(form[field]) * 100)}%</output>
                                        <input
                                            id={`planet-3d-material-${field}`}
                                            type="range"
                                            min="0"
                                            max="1"
                                            step="0.01"
                                            value={form[field]}
                                            onChange={event => setField(field, Number(event.target.value))}
                                        />
                                    </label>
                                ))}
                                <label className={styles.checkbox}>
                                    <input
                                        type="checkbox"
                                        checked={Boolean(form.wireframe)}
                                        onChange={event => setField('wireframe', event.target.checked)}
                                    />
                                    显示线框
                                </label>
                                <label
                                    className={styles.field}
                                    htmlFor="planet-3d-material-side"
                                >
                                    <span>可见面</span>
                                    <select
                                        id="planet-3d-material-side"
                                        value={form.side}
                                        onChange={event => setField('side', event.target.value)}
                                    >
                                        <option value="front">正面</option>
                                        <option value="back">背面</option>
                                        <option value="double">双面</option>
                                    </select>
                                </label>
                            </fieldset>
                            <fieldset disabled={disabled}>
                                <legend><ImagePlusIcon aria-hidden="true" />贴图</legend>
                                <label
                                    className={styles.field}
                                    htmlFor="planet-3d-material-texture"
                                >
                                    <span>颜色贴图</span>
                                    <select
                                        id="planet-3d-material-texture"
                                        value={form.texture}
                                        onChange={event => setField('texture', event.target.value)}
                                    >
                                        {textureOptions.map(item => (<option
                                            key={item.value}
                                            value={item.value}
                                        >{item.text}</option>))}
                                    </select>
                                </label>
                                <button
                                    className={styles.importButton}
                                    type="button"
                                    onClick={importTexture}
                                >
                                    <ImagePlusIcon aria-hidden="true" />{busy === 'import' ? '正在导入…' : '从本地导入贴图'}
                                </button>
                                <div className={styles.vectorFields}>
                                    {coordinates.map(([field, label]) => (
                                        <label
                                            key={field}
                                            className={styles.field}
                                            htmlFor={`planet-3d-material-${field}`}
                                        >
                                            <span>{label}</span>
                                            <input
                                                id={`planet-3d-material-${field}`}
                                                type="number"
                                                step="any"
                                                min="-1000"
                                                max="1000"
                                                value={form[field]}
                                                onChange={event => setField(field, event.target.value)}
                                            />
                                        </label>
                                    ))}
                                </div>
                            </fieldset>
                            {form.mixed && <p className={styles.hint}>所选部件包含多种材质，应用后将统一使用当前设置。</p>}
                        </div>
                    </div>
                )}
                <div className={styles.footer}>
                    <div className={styles.feedback}>
                        {feedbackError ? <p role="alert">{feedbackError}</p> : !draft && objects.length ?
                            <p role="status">请输入有效的平铺和偏移数值。</p> : null}
                    </div>
                    <button
                        className={styles.cancelButton}
                        type="button"
                        disabled={busy === 'apply'}
                        onClick={close}
                    >取消</button>
                    <button
                        className={styles.applyButton}
                        type="submit"
                        disabled={!canApply}
                    >
                        {busy === 'apply' ? '正在应用…' : '应用材质'}
                    </button>
                </div>
            </form>
        </Modal>
    );
};
MaterialDialog.propTypes = {extension: PropTypes.object.isRequired, onClose: PropTypes.func.isRequired};

export const Planet3DMaterialEditor = ({vm}) => {
    const [context, setContext] = useState(null);
    const sequence = useRef(0);
    const close = useCallback(() => setContext(null), []);
    useEffect(() => {
        const open = extension => {
            if (!extension || typeof extension.editorObjects !== 'function') return;
            setContext({extension, id: ++sequence.current});
        };
        const events = ['PROJECT_LOADED', 'RUNTIME_DISPOSED', 'PROJECT_STOP_ALL'];
        vm.runtime.on(MATERIAL_EDITOR_EVENT, open);
        events.forEach(event => vm.runtime.on(event, close));
        return () => {
            vm.runtime.removeListener(MATERIAL_EDITOR_EVENT, open);
            events.forEach(event => vm.runtime.removeListener(event, close));
        };
    }, [vm, close]);
    return context ? <MaterialDialog
        key={context.id}
        extension={context.extension}
        onClose={close}
    /> : null;
};
Planet3DMaterialEditor.propTypes = {vm: PropTypes.object.isRequired};
export default Planet3DMaterialEditor;
