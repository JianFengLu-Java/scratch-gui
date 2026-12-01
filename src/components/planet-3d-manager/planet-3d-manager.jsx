/* eslint-disable react/jsx-no-bind, react/jsx-no-literals */
import React, {useCallback, useEffect, useRef, useState} from 'react';
import PropTypes from 'prop-types';
import {BoxIcon, CameraIcon, CopyIcon, FolderOpenIcon, FocusIcon, ImagePlusIcon,
    LightbulbIcon, MonitorIcon, PaintbrushIcon, PlusIcon, RefreshCwIcon, Trash2Icon} from 'lucide-react';
import Modal from '../../containers/modal.jsx';
import styles from './planet-3d-manager.css';
export const MANAGER_OPEN_EVENT = 'PLANET_3D_MANAGER_OPEN';
export const MANAGER_CHANGED_EVENT = 'PLANET_3D_MANAGER_CHANGED';
const groups = [{
    kind: 'scene',
    label: '场景',
    Icon: MonitorIcon
}, {
    kind: 'camera',
    label: '相机',
    Icon: CameraIcon
}, {
    kind: 'model',
    label: '模型',
    Icon: BoxIcon
}, {
    kind: 'light',
    label: '光照',
    Icon: LightbulbIcon
}];
const types = {
    box: '立方体',
    sphere: '球体',
    plane: '平面',
    ambient: '环境光',
    hemisphere: '半球光',
    directional: '平行光',
    point: '点光源',
    spot: '聚光灯'
};
const vector = (value, fallback = 0) => ({
    x: fallback,
    y: fallback,
    z: fallback,
    ...value
});
const draftFor = value => ({
    name: value.name || '',
    visible: value.visible !== false,
    position: vector(value.position),
    rotation: vector(value.rotation),
    scale: vector(value.scale, 1),
    angles: {
        yaw: 0,
        pitch: 0,
        roll: 0,
        ...value.angles
    },
    target: vector(value.target),
    color: value.color || '#ffffff',
    intensity: typeof value.intensity === 'undefined' ? 1 : value.intensity,
    distance: value.distance || 0,
    decay: typeof value.decay === 'undefined' ? 2 : value.decay,
    angle: typeof value.angle === 'undefined' ? 45 : value.angle,
    penumbra: value.penumbra || 0,
    fov: value.fov || 45,
    near: value.near || 0.1,
    far: value.far || 100000,
    mouseMode: value.mouseMode || 'off',
    background: value.background || '#edf2f7',
    lighting: {
        ambient: 1.5,
        directional: 3,
        ...value.lighting,
        position: {x: 200, y: 400, z: 300, ...(value.lighting && value.lighting.position)}
    },
    environment: {
        mode: 'sky',
        intensity: 1,
        rotation: 0,
        elevation: 35,
        azimuth: 135,
        assetName: '',
        asBackground: true,
        ...value.environment
    },
    rendering: {
        quality: 'balanced',
        resolutionScale: 1,
        exposure: 1,
        shadows: false,
        toneMapping: 'aces',
        ...value.rendering
    }
});
const number = (value, min = -1000000, max = 1000000) => {
    if (value === '' || !Number.isFinite(Number(value)) || Number(value) < min || Number(value) > max) {
        throw new Error('请输入范围内的有效数值。');
    }
    return Number(value);
};
const xyz = (value, min, max) => Object.fromEntries(['x', 'y', 'z'].map(axis => [axis, number(value[axis], min, max)]));
const patchFor = (record, form) => {
    const patch = {};
    if (record.kind === 'model' || record.kind === 'light') {
        const name = form.name.trim();
        if (!name || name.length > 128) throw new Error('名称应为 1–128 个字符。');
        patch.name = name;
        patch.visible = form.visible;
    }
    if (record.kind !== 'scene') patch.position = xyz(form.position);
    if (record.kind === 'model') {
        patch.rotation = xyz(form.rotation);
        patch.scale = xyz(form.scale, -10000, 10000);
    } else if (record.kind === 'camera') {
        patch.angles = Object.fromEntries(['yaw', 'pitch', 'roll'].map(axis => [axis, number(form.angles[axis])]));
        patch.fov = number(form.fov, 1, 179);
        patch.near = number(form.near, 0.001, 1000000000);
        patch.far = number(form.far, patch.near + Number.EPSILON, 1000000000);
        if (patch.far <= patch.near) throw new Error('远裁剪距离应大于近裁剪距离。');
        patch.mouseMode = form.mouseMode;
        patch.target = xyz(form.target);
    } else if (record.kind === 'light') {
        patch.color = form.color;
        patch.intensity = number(form.intensity, 0, 100000000);
        if (['directional', 'spot'].includes(record.type)) patch.target = xyz(form.target);
        if (['point', 'spot'].includes(record.type)) {
            patch.distance = number(form.distance, 0, 1000000);
            patch.decay = number(form.decay, 0, 10);
        }
        if (record.type === 'spot') {
            patch.angle = number(form.angle, 1, 90);
            patch.penumbra = number(form.penumbra, 0, 1);
        }
    } else if (record.kind === 'scene') {
        const env = form.environment;
        if (env.mode === 'hdr' && !env.assetName) throw new Error('请先导入并选择 HDR 环境贴图。');
        patch.background = form.background;
        patch.environment = {
            ...env,
            intensity: number(env.intensity, 0, 20),
            rotation: number(env.rotation),
            elevation: number(env.elevation, -10, 90),
            azimuth: number(env.azimuth)
        };
        patch.rendering = {...form.rendering,
            resolutionScale: number(form.rendering.resolutionScale, 0.5, 2),
            exposure: number(form.rendering.exposure, 0, 5)};
        patch.lighting = {ambient: number(form.lighting.ambient, 0, 20),
            directional: number(form.lighting.directional, 0, 20),
            position: xyz(form.lighting.position)};
    }
    return patch;
};
const options = (extension, method) => {
    try {
        const entries = extension && typeof extension[method] === 'function' ? extension[method]() : [];
        return Array.isArray(entries) ? entries : [];
    } catch (error) {
        return [];
    }
};
const errorMessage = error => (error && error.message) || '操作失败，请重试。';
const NumericField = ({
    field,
    label,
    value,
    onChange,
    min,
    max
}) => (<label className={styles.field}>
    <span>
        {label}
    </span>
    <input
        id={`planet-3d-manager-${field.replace('.', '-')}`}
        type="number"
        step="any"
        min={min}
        max={max}
        value={value}
        onChange={event => onChange(field, event.target.value)}
    />
</label>);
NumericField.propTypes = {
    field: PropTypes.string.isRequired,
    label: PropTypes.string.isRequired,
    value: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
    onChange: PropTypes.func.isRequired,
    min: PropTypes.number,
    max: PropTypes.number
};
const VectorFields = ({
    field,
    label,
    value,
    onChange,
    axes = ['x', 'y', 'z'],
    labels = axes
}) => (<div className={styles.vector}>
    <span className={styles.vectorLabel}>
        {label}
    </span>
    <div className={styles.vectorFields}>
        {axes.map((axis, index) => (<label
            key={axis}
            className={styles.axis}
        >
            <span>
                {labels[index].toUpperCase()}
            </span>
            <input
                id={`planet-3d-manager-${field.replace(/\./g, '-')}-${axis}`}
                aria-label={`${label} ${labels[index]}`}
                type="number"
                step="any"
                value={value[axis]}
                onChange={event => onChange(`${field}.${axis}`, event.target.value)}
            />
        </label>))}
    </div>
</div>);
VectorFields.propTypes = {
    field: PropTypes.string.isRequired,
    label: PropTypes.string.isRequired,
    value: PropTypes.object.isRequired,
    onChange: PropTypes.func.isRequired,
    axes: PropTypes.array,
    labels: PropTypes.array
};
const Thumbnail = ({
    row,
    src
}) => {
    const Icon = (groups.find(group => group.kind === row.kind) || groups[0]).Icon;
    return src && row.exists ? (<img
        src={src}
        alt={`${row.name}的 3D 快照`}
        draggable={false}
    />) : (<Icon aria-hidden="true" />);
};
Thumbnail.propTypes = {
    row: PropTypes.object.isRequired,
    src: PropTypes.string
};
const ManagerDialog = ({
    controller,
    runtime,
    onClose
}) => {
    const [rows, setRows] = useState([]);
    const [selectedId, setSelectedId] = useState('');
    const [record, setRecord] = useState(null);
    const [form, setForm] = useState(null);
    const [readVersion, setReadVersion] = useState(0);
    const [images, setImages] = useState({});
    const [imageErrors, setImageErrors] = useState({});
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [shape, setShape] = useState('box');
    const [lightType, setLightType] = useState('point');
    const [assetName, setAssetName] = useState('');
    const [assets, setAssets] = useState([]);
    const [environments, setEnvironments] = useState([]);
    const [legacyCount, setLegacyCount] = useState(0);
    const mounted = useRef(true);
    const selected = useRef('');
    const rowsRef = useRef([]);
    const dirty = useRef(false);
    const operation = useRef(false);
    const selectionRevision = useRef(0);
    const snapshotVersion = useRef(0);
    const snapshotChain = useRef(Promise.resolve());
    const extension = controller.extension;
    const selectController = useCallback(id => {
        const revision = ++selectionRevision.current;
        const failed = failure => {
            if (mounted.current && revision === selectionRevision.current && failure && failure.name !== 'AbortError') {
                setError(errorMessage(failure));
            }
        };
        try {
            Promise.resolve(controller.select(id)).catch(failed);
        } catch (failure) {
            failed(failure);
        }
    }, [controller]);
    const refresh = useCallback((preferred, forceRead = false) => {
        if (!mounted.current) return;
        try {
            const next = controller.list();
            if (!Array.isArray(next)) throw new Error('无法读取 3D 对象列表。');
            const validId = id => next.some(row => row.id === id);
            const nextId = [preferred, controller.selectedId, selected.current].find(validId) ||
                (next[0] && next[0].id) || '';
            const previousRow = rowsRef.current.find(row => row.id === nextId);
            const nextRow = next.find(row => row.id === nextId);
            if (previousRow && nextRow && previousRow.exists !== nextRow.exists) dirty.current = false;
            rowsRef.current = next;
            setRows(next);
            if (nextId !== selected.current) {
                dirty.current = false;
                selected.current = nextId;
                selectController(nextId);
                setSelectedId(nextId);
            }
            if (forceRead || !dirty.current) setReadVersion(value => value + 1);
            setAssets(options(controller.extension, 'modelMenu'));
            setEnvironments(options(controller.extension, 'environmentMenu'));
            const legacy = controller.extension && controller.extension.legacyRoleCount;
            setLegacyCount(typeof legacy === 'function' ? legacy.call(controller.extension) : 0);
            const version = ++snapshotVersion.current;
            // Thumbnail capture may own one shared WebGL renderer. Serialize
            // requests and stop obsolete loops before capturing another row.
            snapshotChain.current = snapshotChain.current.catch(() => {}).then(async () => {
                for (const row of next) {
                    if (!mounted.current || version !== snapshotVersion.current) return;
                    if (!row.exists) continue;
                    try {
                        const src = await controller.snapshot(row.id);
                        if (!mounted.current || version !== snapshotVersion.current) return;
                        setImages(previous => ({
                            ...previous,
                            [row.id]: src
                        }));
                        setImageErrors(previous => ({
                            ...previous,
                            [row.id]: false
                        }));
                    } catch (failure) {
                        if (!mounted.current || version !== snapshotVersion.current) return;
                        setImageErrors(previous => ({
                            ...previous,
                            [row.id]: true
                        }));
                    }
                }
            });
        } catch (failure) {
            setLoading(false);
            setError(errorMessage(failure));
        }
    }, [controller, selectController]);
    useEffect(() => {
        let timer = null;
        const changed = () => {
            if (operation.current) return;
            if (timer !== null) clearTimeout(timer);
            timer = setTimeout(() => refresh(), 160);
        };
        refresh();
        runtime.on(MANAGER_CHANGED_EVENT, changed);
        runtime.on('PROJECT_STOP_ALL', changed);
        return () => {
            mounted.current = false;
            snapshotVersion.current++;
            if (timer !== null) clearTimeout(timer);
            runtime.removeListener(MANAGER_CHANGED_EVENT, changed);
            runtime.removeListener('PROJECT_STOP_ALL', changed);
        };
    }, [runtime, refresh]);
    useEffect(() => {
        if (!selectedId) return;
        let active = true;
        const row = rowsRef.current.find(item => item.id === selectedId);
        setLoading(true);
        setError('');
        Promise.resolve().then(() => (row && row.exists ? controller.read(selectedId) : row))
            .then(value => {
                if (!active || !mounted.current) return;
                if (!value) throw new Error('此对象已不存在，请重新选择。');
                setRecord(value);
                setForm(draftFor(value));
                dirty.current = false;
                setLoading(false);
            })
            .catch(failure => {
                if (!active || !mounted.current) return;
                setLoading(false);
                setRecord(null);
                setError(errorMessage(failure));
            });
        return () => {
            active = false;
        };
    }, [controller, selectedId, readVersion]);
    const choose = id => {
        if (operation.current || id === selected.current) return;
        selectController(id);
        selected.current = id;
        dirty.current = false;
        setSelectedId(id);
        setNotice('');
    };
    const run = async (label, action) => {
        if (operation.current) return;
        operation.current = true;
        setBusy(label);
        setError('');
        setNotice('');
        let preferred;
        try {
            // Invoke directly in the click stack so native file pickers keep
            // browser user activation, before awaiting their result.
            const result = await action();
            if (typeof result === 'string') preferred = result;
            if (mounted.current) {
                dirty.current = false;
                setNotice(`${label}完成`);
            }
        } catch (failure) {
            if (mounted.current) setError(errorMessage(failure));
        } finally {
            // The gate is released only by this serialized operation.
            // eslint-disable-next-line require-atomic-updates
            operation.current = false;
            if (mounted.current) {
                setBusy('');
                refresh(preferred, !dirty.current);
            }
        }
    };
    const setField = (path, value) => {
        dirty.current = true;
        const fields = path.split('.');
        const update = (previous, index = 0) => ({...previous,
            [fields[index]]: index === fields.length - 1 ? value : update(previous[fields[index]], index + 1)});
        setForm(previous => update(previous));
        setNotice('');
    };
    const uniqueName = (kind, prefix) => {
        let index = 1;
        const names = rows.filter(row => row.kind === kind).map(row => row.name);
        while (names.includes(`${prefix}${index}`)) index++;
        return `${prefix}${index}`;
    };
    const importFiles = method => run('导入资源', () => extension[method]());
    const createScene = () => run('创建场景', () => controller.createScene());
    let patch = null;
    let invalid = '';
    if (record && form) {
        try {
            patch = patchFor(record, form);
        } catch (failure) {
            invalid = errorMessage(failure);
        }
    }
    const apply = event => {
        event.preventDefault();
        if (patch && dirty.current && !loading) run('应用更改', () => controller.update(selectedId, patch));
    };
    const discard = () => {
        dirty.current = false;
        setForm(draftFor(record));
        setError('');
        setNotice('已放弃未应用的更改');
    };
    const editable = record && (record.kind === 'model' || record.kind === 'light');
    const numeric = (field, label, min, max) => (<NumericField
        field={field}
        label={label}
        value={field.includes('.') ? form[field.split('.')[0]][field.split('.')[1]] : form[field]}
        onChange={setField}
        min={min}
        max={max}
    />);
    const transform = (field, label) => (<VectorFields
        field={field}
        label={label}
        value={form[field]}
        onChange={setField}
    />);
    const disabled = Boolean(busy);
    const feedbackError = error || (dirty.current && invalid);
    const feedback = feedbackError || notice || (busy ? `${busy}…` : '更改会直接保存在当前作品中。');
    const renderInspector = () => {
        if (loading) {
            return (<div
                className={styles.empty}
                role="status"
            >
                <p>正在读取属性…</p>
            </div>);
        }
        if (!record || !form) {
            return (<div className={styles.empty}>
                <BoxIcon aria-hidden="true" />
                <strong>选择一个 3D 对象</strong><p>在左侧选择场景、相机、模型或光照。</p>
            </div>);
        }
        if (!record.exists) {
            return (<div className={styles.empty}>
                <MonitorIcon aria-hidden="true" />
                <strong>尚未创建 3D 场景</strong><p>创建场景后即可配置镜头、模型和光照。</p>
                <button
                    className={`${styles.button} ${styles.primary}`}
                    disabled={disabled}
                    onClick={createScene}
                >创建 3D 场景</button>
            </div>);
        }
        return (<React.Fragment>
            <div className={styles.summary}>
                <div className={styles.summaryImage}>
                    <Thumbnail
                        row={record}
                        src={images[selectedId]}
                    />
                </div>
                <div className={styles.summaryCopy}>
                    <h3>
                        {record.name}
                    </h3>
                    <p>
                        {types[record.type] || (groups.find(group => group.kind === record.kind) || groups[0]).label}
                        {record.assetName ? ` · ${record.assetName}` : ''}
                    </p>
                    {imageErrors[selectedId] && (<p>缩略图暂不可用，可刷新重试。</p>)}
                    <div className={styles.entityActions}>
                        {record.kind === 'model' && (<React.Fragment>
                            <button
                                className={styles.button}
                                disabled={disabled}
                                onClick={() => run('聚焦物体', () => controller.focus(selectedId))}
                            >
                                <FocusIcon aria-hidden="true" />聚焦</button>
                            <button
                                className={styles.button}
                                disabled={disabled}
                                onClick={() => run('打开材质', () => {
                                    const result = controller.openMaterial(selectedId);
                                    onClose();
                                    return result;
                                })}
                            >
                                <PaintbrushIcon aria-hidden="true" />材质</button>
                        </React.Fragment>)}
                        {editable && (<React.Fragment>
                            <button
                                className={styles.button}
                                disabled={disabled}
                                onClick={() => run('复制对象', () => controller.duplicate(selectedId,
                                    uniqueName(record.kind, `${record.name}副本`)))}
                            >
                                <CopyIcon aria-hidden="true" />复制</button>
                            <button
                                className={`${styles.button} ${styles.danger}`}
                                disabled={disabled}
                                onClick={() => run('删除对象', () => controller.delete(selectedId))}
                            >
                                <Trash2Icon aria-hidden="true" />删除</button>
                        </React.Fragment>)}
                        {record.kind === 'scene' && (<button
                            className={styles.button}
                            disabled={disabled}
                            onClick={() => run('关闭场景', () => controller.closeScene())}
                        >关闭场景</button>)}
                    </div>
                </div>
            </div>
            <form
                className={styles.fields}
                onSubmit={apply}
            >
                <fieldset
                    className={styles.fieldset}
                    disabled={disabled}
                >
                    <legend>基本设置</legend>
                    {editable && (<div className={styles.row}>
                        <label className={styles.field}>
                            <span>名称</span>
                            <input
                                id="planet-3d-manager-name"
                                value={form.name}
                                maxLength={128}
                                onChange={event => setField('name', event.target.value)}
                            />
                        </label>
                        <label className={styles.checkbox}>
                            <input
                                type="checkbox"
                                checked={form.visible}
                                onChange={event => setField('visible', event.target.checked)}
                            />显示对象</label>
                    </div>)}
                    {record.kind !== 'scene' && transform('position', '位置')}
                    {record.kind === 'model' && (<React.Fragment>
                        {transform('rotation', '旋转（度）')}{transform('scale', '缩放')}
                    </React.Fragment>)}
                    {record.kind === 'camera' && (<React.Fragment>
                        {transform('target', '环绕中心')}
                        <VectorFields
                            field="angles"
                            label="镜头朝向（度）"
                            value={form.angles}
                            axes={['yaw', 'pitch', 'roll']}
                            labels={['向右', '抬头', '侧倾']}
                            onChange={setField}
                        />
                        <div className={styles.row}>
                            {numeric('fov', '视野（度）', 1, 179)}
                            <label className={styles.field}>
                                <span>舞台鼠标控制</span>
                                <select
                                    id="planet-3d-manager-mouseMode"
                                    value={form.mouseMode}
                                    onChange={event => setField('mouseMode', event.target.value)}
                                >
                                    <option value="off">关闭</option><option value="orbit">环绕</option>
                                    <option value="look">自由视角</option>
                                </select>
                            </label>
                            {numeric('near', '近裁剪', 0.001)}{numeric('far', '远裁剪', 0.001)}
                        </div>
                    </React.Fragment>)}
                </fieldset>
                {record.kind === 'light' && (<fieldset
                    className={styles.fieldset}
                    disabled={disabled}
                >
                    <legend>光照</legend>
                    <div className={styles.row}>
                        <label className={styles.field}>
                            <span>颜色</span><input
                                id="planet-3d-manager-color"
                                type="color"
                                value={form.color}
                                onChange={event => setField('color', event.target.value)}
                            />
                        </label>
                        {numeric('intensity', ['point', 'spot'].includes(record.type) ? '发光强度（cd）' : '强度', 0)}
                    </div>
                    {['directional', 'spot'].includes(record.type) && transform('target', '照向目标')}
                    {['point', 'spot'].includes(record.type) && (<div className={styles.row}>
                        {numeric('distance', '照射距离（0 为无限）', 0)}{numeric('decay', '衰减', 0, 10)}
                    </div>)}
                    {record.type === 'spot' && (<div className={styles.row}>
                        {numeric('angle', '半角（度）', 1, 90)}{numeric('penumbra', '边缘柔和度', 0, 1)}
                    </div>)}
                </fieldset>)}
                {record.kind === 'scene' && (<fieldset
                    className={styles.fieldset}
                    disabled={disabled}
                >
                    <legend>天空与环境</legend>
                    <div className={styles.row}>
                        <label className={styles.field}>
                            <span>环境模式</span>
                            <select
                                id="planet-3d-manager-environment-mode"
                                value={form.environment.mode}
                                onChange={event => setField('environment.mode', event.target.value)}
                            >
                                <option value="sky">默认天空</option><option value="hdr">HDR 环境</option>
                                <option value="off">纯色 / 关闭环境</option>
                            </select>
                        </label>
                        <label className={styles.field}>
                            <span>背景颜色</span><input
                                type="color"
                                id="planet-3d-manager-background"
                                value={form.background}
                                onChange={event => setField('background', event.target.value)}
                            />
                        </label>
                        {numeric('environment.intensity', '环境光照强度', 0, 20)}
                        {numeric('environment.rotation', '环境旋转（度）')}
                        {form.environment.mode === 'sky' && (<React.Fragment>
                            {numeric('environment.elevation', '太阳高度（度）', -10, 90)}
                            {numeric('environment.azimuth', '太阳方向（度）')}
                        </React.Fragment>)}
                    </div>
                    {form.environment.mode === 'hdr' && (<React.Fragment>
                        <label className={styles.field}>
                            <span>HDR 环境贴图</span>
                            <select
                                id="planet-3d-manager-environment-assetName"
                                value={form.environment.assetName}
                                onChange={event => setField('environment.assetName', event.target.value)}
                            >
                                <option value="">选择 HDR 环境贴图</option>
                                {environments.filter(item => item.value).map(item => (<option
                                    key={item.value}
                                    value={item.value}
                                >
                                    {item.text}
                                </option>))}
                            </select>
                        </label>
                        <label className={styles.checkbox}>
                            <input
                                type="checkbox"
                                checked={form.environment.asBackground}
                                onChange={event => setField('environment.asBackground', event.target.checked)}
                            />同时作为背景</label>
                    </React.Fragment>)}
                    <button
                        className={styles.button}
                        type="button"
                        onClick={() => importFiles('importEnvironmentButton')}
                    >
                        <ImagePlusIcon aria-hidden="true" />导入本地 HDR</button>
                </fieldset>)}
                {record.kind === 'scene' && (<fieldset
                    className={styles.fieldset}
                    disabled={disabled}
                >
                    <legend>默认光照</legend>
                    <div className={styles.row}>
                        {numeric('lighting.ambient', '环境光强度', 0, 20)}
                        {numeric('lighting.directional', '平行光强度', 0, 20)}
                    </div>
                    <VectorFields
                        field="lighting.position"
                        label="默认光源位置"
                        value={form.lighting.position}
                        onChange={setField}
                    />
                </fieldset>)}
                {record.kind === 'scene' && (<fieldset
                    className={styles.fieldset}
                    disabled={disabled}
                >
                    <legend>渲染质量</legend>
                    <div className={styles.row}>
                        <label className={styles.field}>
                            <span>质量</span>
                            <select
                                id="planet-3d-manager-rendering-quality"
                                value={form.rendering.quality}
                                onChange={event => setField('rendering.quality', event.target.value)}
                            >
                                <option value="fast">快速</option><option value="balanced">均衡</option>
                                <option value="high">高质量</option>
                            </select>
                        </label>
                        <label className={styles.field}>
                            <span>色调映射</span>
                            <select
                                id="planet-3d-manager-rendering-toneMapping"
                                value={form.rendering.toneMapping}
                                onChange={event => setField('rendering.toneMapping', event.target.value)}
                            >
                                <option value="aces">电影色调（ACES）</option><option value="neutral">中性</option>
                                <option value="none">关闭</option>
                            </select>
                        </label>
                        {numeric('rendering.resolutionScale', '分辨率倍数', 0.5, 2)}
                        {numeric('rendering.exposure', '曝光', 0, 5)}
                    </div>
                    <label className={styles.checkbox}>
                        <input
                            id="planet-3d-manager-rendering-shadows"
                            type="checkbox"
                            checked={form.rendering.shadows}
                            onChange={event => setField('rendering.shadows', event.target.checked)}
                        />启用阴影
                    </label>
                </fieldset>)}
                <div className={styles.formActions}>
                    <button
                        className={styles.button}
                        type="button"
                        disabled={disabled || !dirty.current}
                        onClick={discard}
                    >放弃更改</button>
                    <button
                        className={`${styles.button} ${styles.primary}`}
                        type="submit"
                        disabled={disabled || loading || !dirty.current || !patch}
                    >
                        {busy === '应用更改' ? '正在应用…' : '应用更改'}
                    </button>
                </div>
            </form>
        </React.Fragment>);
    };
    return (<Modal
        id="planet3DManager"
        className={styles.modal}
        contentLabel="3D 创作管理器"
        shouldCloseOnOverlayClick={false}
        onRequestClose={onClose}
    >
        <div className={styles.manager}>
            <div className={styles.toolbar}>
                <div className={styles.toolGroup}>
                    <select
                        aria-label="基本体类型"
                        value={shape}
                        disabled={disabled}
                        onChange={event => setShape(event.target.value)}
                    >
                        {['box', 'sphere', 'plane'].map(value => (<option
                            key={value}
                            value={value}
                        >
                            {types[value]}
                        </option>))}
                    </select>
                    <button
                        className={styles.button}
                        disabled={disabled}
                        onClick={() => run('创建基本体', () => controller.createPrimitive({
                            shape,
                            color: '#379bd6',
                            name: uniqueName('model', types[shape])
                        }))}
                    >
                        <PlusIcon aria-hidden="true" />创建基本体</button>
                </div>
                <button
                    className={styles.button}
                    disabled={disabled}
                    onClick={() => importFiles('importLocalModel')}
                >
                    <FolderOpenIcon aria-hidden="true" />导入模型
                </button>
                <button
                    className={styles.button}
                    disabled={disabled}
                    onClick={() => importFiles('importModelFolder')}
                >
                    文件夹
                </button>
                <div className={styles.toolGroup}>
                    <select
                        aria-label="光源类型"
                        value={lightType}
                        disabled={disabled}
                        onChange={event => setLightType(event.target.value)}
                    >
                        {['ambient', 'hemisphere', 'directional', 'point', 'spot'].map(value => (<option
                            key={value}
                            value={value}
                        >
                            {types[value]}
                        </option>))}
                    </select>
                    <button
                        className={styles.button}
                        disabled={disabled}
                        onClick={() => run('添加光源', () => controller.createLight({
                            type: lightType,
                            name: uniqueName('light', types[lightType]),
                            color: '#fff1d6',
                            intensity: ['point', 'spot'].includes(lightType) ? 100000 : 3
                        }))}
                    >
                        <PlusIcon aria-hidden="true" />添加灯</button>
                </div>
                <span className={styles.toolbarSpacer} />
                <button
                    className={`${styles.button} ${styles.iconButton}`}
                    aria-label="刷新 3D 列表与缩略图"
                    title="刷新列表与缩略图"
                    disabled={disabled}
                    onClick={() => refresh()}
                >
                    <RefreshCwIcon aria-hidden="true" />
                </button>
            </div>
            <div className={styles.libraryBar}>
                <label htmlFor="planet-3d-manager-asset">模型库</label>
                <select
                    id="planet-3d-manager-asset"
                    value={assetName}
                    disabled={disabled}
                    onChange={event => setAssetName(event.target.value)}
                >
                    <option value="">选择已导入的模型</option>{assets.filter(item => item.value).map(item => (<option
                        key={item.value}
                        value={item.value}
                    >
                        {item.text}
                    </option>))}
                </select>
                <button
                    className={styles.button}
                    disabled={disabled || !assetName}
                    onClick={() => run('从模型库创建', () => controller.createAsset({
                        assetName,
                        name: uniqueName('model', assetName),
                        size: 100
                    }))}
                >创建物体</button>
            </div>
            <div className={styles.body}>
                <nav
                    className={styles.sidebar}
                    aria-label="3D 场景资源与对象"
                >
                    {groups.map(({
                        kind,
                        label,
                        Icon
                    }) => {
                        const items = rows.filter(row => row.kind === kind);
                        return (<section
                            key={kind}
                            className={styles.group}
                            aria-label={label}
                        >
                            <h3 className={styles.groupTitle}>
                                <Icon aria-hidden="true" />{label}
                                <span className={styles.groupCount}>
                                    {items.length}
                                </span>
                            </h3>
                            {items.map(row => (<button
                                key={row.id}
                                className={`${styles.entity} ${row.id === selectedId ? styles.selected : ''}`}
                                aria-pressed={row.id === selectedId}
                                aria-label={`${label}：${row.name}`}
                                disabled={disabled}
                                onClick={() => choose(row.id)}
                            >
                                <span className={styles.thumbnail}>
                                    <Thumbnail
                                        row={row}
                                        src={images[row.id]}
                                    />
                                </span>
                                <span className={styles.entityCopy}>
                                    <span className={styles.entityName}>
                                        {row.name}
                                    </span>
                                    <span className={styles.entityDetail}>
                                        {row.exists ? `${types[row.type] || label}${row.visible === false ?
                                            ' · 已隐藏' : ''}` : '尚未创建'}
                                    </span>
                                </span>
                            </button>))}
                            {!items.length && (<p className={styles.groupEmpty}>
                                {kind === 'model' ? '暂无模型，可创建基本体或导入。' : '暂无光源，可在顶部添加。'}
                            </p>)}
                        </section>);
                    })}
                </nav>
                <section
                    className={styles.inspector}
                    aria-label="3D 属性检查器"
                    aria-busy={loading || disabled}
                >
                    {renderInspector()}
                </section>
            </div>
            {legacyCount > 0 && (<div className={styles.legacyRow}>
                <button
                    className={styles.button}
                    disabled={disabled}
                    onClick={() => run('清理旧占位角色', () => extension.cleanupLegacyRoles())}
                >{`清理旧占位角色 (${legacyCount})`}</button>
                <p className={styles.hint}>仅移除旧插件生成的空白角色</p>
            </div>)}
            <div className={styles.footer}>
                <p
                    className={`${styles.feedback} ${feedbackError ? styles.error : ''}`}
                    role={feedbackError ? 'alert' : 'status'}
                >
                    {feedback}
                </p>
                <button
                    className={styles.button}
                    onClick={onClose}
                >关闭</button>
            </div>
        </div>
    </Modal>);
};
ManagerDialog.propTypes = {
    controller: PropTypes.object.isRequired,
    runtime: PropTypes.object.isRequired,
    onClose: PropTypes.func.isRequired
};
export const Planet3DManager = ({
    vm
}) => {
    const [context, setContext] = useState(null);
    const sequence = useRef(0);
    const close = useCallback(() => setContext(null), []);
    useEffect(() => {
        const open = controller => {
            if (controller && typeof controller.list === 'function' && typeof controller.read === 'function') {
                setContext({
                    controller,
                    id: ++sequence.current
                });
            }
        };
        vm.runtime.on(MANAGER_OPEN_EVENT, open);
        vm.runtime.on('PROJECT_LOADED', close);
        vm.runtime.on('RUNTIME_DISPOSED', close);
        return () => {
            vm.runtime.removeListener(MANAGER_OPEN_EVENT, open);
            vm.runtime.removeListener('PROJECT_LOADED', close);
            vm.runtime.removeListener('RUNTIME_DISPOSED', close);
        };
    }, [vm, close]);
    return context ? (<ManagerDialog
        key={context.id}
        controller={context.controller}
        runtime={vm.runtime}
        onClose={close}
    />) : null;
};
Planet3DManager.propTypes = {
    vm: PropTypes.object.isRequired
};
export default Planet3DManager;
