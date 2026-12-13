/* eslint-disable react/jsx-no-bind, react/jsx-max-props-per-line */
import classNames from 'classnames';
import {
    CatIcon,
    ImageIcon,
    LoaderCircleIcon,
    SaveIcon
} from 'lucide-react';
import PropTypes from 'prop-types';
import React from 'react';
import ReactDOM from 'react-dom';
import {connect} from 'react-redux';

import {
    PLANET_COLLABORATION_PERMISSIONS_READY_EVENT,
    PLANET_COLLABORATION_PERMISSIONS_STATE_EVENT
} from '../../lib/editor-dock-events';
import {
    fetchPlanetCollaborationPermissions,
    savePlanetCollaborationPermissions
} from '../../lib/planet-collaboration-permissions';
import {
    collaborationEnabled,
    PLANET_COLLABORATION_PERMISSION_EVENT
} from '../../lib/planet-collaboration';
import {listPermissionTargets} from '../../lib/planet-collaboration-targets';
import {isPlanetProjectRoute} from '../../lib/planet-project-loader';

import styles from './planet-collaboration-permissions.css';
import DockPanel from './dock-panel.jsx';
import PlanetUserAvatar from './planet-user-avatar.jsx';

const assignmentMap = rows => (rows || []).reduce((result, assignment) => ({
    ...result,
    [assignment.targetId]: assignment.userIds || []
}), {});

export const Avatar = PlanetUserAvatar;


export const PlanetCollaborationPermissions = ({projectId, targets}) => {
    const [open, setOpen] = React.useState(false);
    const [loading, setLoading] = React.useState(false);
    const [saving, setSaving] = React.useState(false);
    const [loadError, setLoadError] = React.useState('');
    const [saveError, setSaveError] = React.useState('');
    const [data, setData] = React.useState(null);
    const [draft, setDraft] = React.useState({mode: 'FREE', assignments: {}, defaultEditable: false});
    const [selectedUserId, setSelectedUserId] = React.useState('');
    const readRequest = React.useRef(null);
    const writeRequest = React.useRef(null);
    const reloadPending = React.useRef(false);
    const dirty = React.useRef(false);
    const {mode, assignments, defaultEditable} = draft;
    const canEdit = (userId, targetId) => defaultEditable !== (assignments[targetId] || []).includes(userId);

    const applyData = React.useCallback((next, saved = false) => {
        setData(next);
        if (saved || !dirty.current || !next.canManage) {
            dirty.current = false;
            setDraft({
                mode: next.mode || 'FREE',
                assignments: assignmentMap(next.restrictions || next.assignments),
                // Legacy ASSIGNED policies contain grants. New policies contain explicit exclusions.
                defaultEditable: next.mode === 'FREE' || Array.isArray(next.restrictions)
            });
        }
        setSelectedUserId(previous => {
            const members = next.members || [];
            const viewerUserId = String(next.viewerUserId || '');
            const visibleMembers = next.canManage ? members :
                members.filter(member => String(member.id) === viewerUserId);
            return visibleMembers.some(member => String(member.id) === previous) ?
                previous : visibleMembers.length ? String(visibleMembers[0].id) : '';
        });
    }, []);

    const load = React.useCallback(async function loadPermissions () {
        if (readRequest.current || writeRequest.current) {
            reloadPending.current = true;
            return;
        }
        const request = new AbortController();
        readRequest.current = request;
        setLoading(true);
        try {
            const result = await fetchPlanetCollaborationPermissions(projectId, request.signal);
            if (readRequest.current !== request) return;
            applyData(result);
            setLoadError('');
        } catch (requestError) {
            if (readRequest.current !== request) return;
            if ([401, 403, 404].includes(requestError.status)) {
                dirty.current = false;
                setData(null);
            }
            setLoadError(requestError.message || '协作权限加载失败');
        } finally {
            if (readRequest.current === request) {
                readRequest.current = null;
                setLoading(false);
                if (reloadPending.current) {
                    reloadPending.current = false;
                    loadPermissions();
                }
            }
        }
    }, [applyData, projectId]);

    React.useEffect(() => {
        const api = Object.freeze({
            close: () => setOpen(false),
            open: () => setOpen(true),
            toggle: () => setOpen(previous => !previous)
        });
        window.PlanetCollaborationPermissions = api;
        window.dispatchEvent(new CustomEvent(PLANET_COLLABORATION_PERMISSIONS_READY_EVENT, {detail: api}));
        return () => {
            if (window.PlanetCollaborationPermissions === api) delete window.PlanetCollaborationPermissions;
            if (writeRequest.current) writeRequest.current.abort();
            writeRequest.current = null;
        };
    }, []);

    React.useEffect(() => {
        window.dispatchEvent(new CustomEvent(PLANET_COLLABORATION_PERMISSIONS_STATE_EVENT, {
            detail: {open}
        }));
    }, [open]);

    React.useEffect(() => {
        if (!open) return;
        const handlePermissionEvent = ({detail}) => {
            if (detail && String(detail.projectId) === String(projectId) &&
                ['collaboration-permissions-updated', 'session-ready'].includes(detail.type)) load();
        };
        window.addEventListener(PLANET_COLLABORATION_PERMISSION_EVENT, handlePermissionEvent);
        setLoadError('');
        load();
        return () => {
            window.removeEventListener(PLANET_COLLABORATION_PERMISSION_EVENT, handlePermissionEvent);
            if (readRequest.current) readRequest.current.abort();
            readRequest.current = null;
            reloadPending.current = false;
        };
    }, [load, open, projectId]);

    const setMode = nextMode => {
        dirty.current = true;
        setDraft(previous => ({...previous, mode: nextMode}));
    };

    const setUserTargetPermission = (userId, targetId, enabled) => {
        dirty.current = true;
        setDraft(previous => {
            const current = previous.assignments[targetId] || [];
            return {
                ...previous,
                assignments: {
                    ...previous.assignments,
                    [targetId]: enabled === previous.defaultEditable ? current.filter(value => value !== userId) :
                        [...new Set([...current, userId])]
                }
            };
        });
    };

    const save = async () => {
        if (writeRequest.current || !data || !data.canManage) return;
        const request = new AbortController();
        writeRequest.current = request;
        if (readRequest.current) {
            readRequest.current.abort();
            readRequest.current = null;
            reloadPending.current = true;
            setLoading(false);
        }
        setSaving(true);
        setSaveError('');
        try {
            const editors = data.members.filter(member => member.role !== 'OWNER').map(member => String(member.id));
            const rules = allowed => (mode === 'ASSIGNED' ? targets.map(target => ({
                targetId: target.targetId,
                targetName: target.targetName,
                userIds: editors.filter(id => canEdit(id, target.targetId) === allowed)
            })).filter(target => target.userIds.length) : []);
            // Old servers consume grants. Current servers use restrictions so future roles start open.
            const payload = {mode, assignments: 'restrictions' in data ? [] : rules(true), restrictions: rules(false)};
            const result = await savePlanetCollaborationPermissions(projectId, payload, request.signal);
            if (writeRequest.current === request) applyData(result, true);
        } catch (requestError) {
            if (writeRequest.current === request) setSaveError(requestError.message || '协作权限保存失败');
        } finally {
            if (writeRequest.current === request) {
                writeRequest.current = null;
                setSaving(false);
                if (reloadPending.current) {
                    reloadPending.current = false;
                    load();
                }
            }
        }
    };

    if (!open) return null;
    const error = saveError || loadError;
    const members = data ? data.members : [];
    const viewerUserId = data && String(data.viewerUserId || '');
    const visibleMembers = data && data.canManage ? members :
        members.filter(member => String(member.id) === viewerUserId);
    const selectedMember = visibleMembers.find(member => String(member.id) === selectedUserId);
    const selectedAssignedCount = selectedMember ? selectedMember.role === 'OWNER' ? targets.length :
        targets.reduce((count, target) => (
            canEdit(selectedUserId, target.targetId) ? count + 1 : count
        ), 0) : 0;
    const targetGroups = [
        {icon: ImageIcon, kind: 'stage', label: '舞台'},
        {icon: CatIcon, kind: 'sprite', label: '角色'}
    ].map(group => ({
        ...group,
        targets: targets.filter(target => target.kind === group.kind)
    })).filter(group => group.targets.length);

    return ReactDOM.createPortal(
        <DockPanel
            className={styles.panel}
            dragLabel="拖动协作权限窗口"
            illustration="permissions"
            mobileFullScreen
            onClose={() => setOpen(false)}
            panelId="permissions"
            title="协作权限"
        >
            <div className={styles.body}>
                {loading && !data ? (
                    <div className={styles.loading}><LoaderCircleIcon aria-hidden="true" />{'正在加载权限'}</div>
                ) : null}
                {error ? <div className={styles.alert} role="alert">{error}</div> : null}
                {data ? (
                    <React.Fragment>
                        <div aria-label="协作权限模式" className={styles.modeSetting}>
                            <span className={styles.modeCopy}>
                                <strong>{'房主分配'}</strong>
                                <small>{mode === 'ASSIGNED' ? '按成员分配编辑范围' : '成员可自由编辑空闲内容'}</small>
                            </span>
                            <button
                                aria-checked={mode === 'ASSIGNED'}
                                aria-label="房主分配"
                                className={styles.modeSwitch}
                                disabled={!data.canManage || saving}
                                role="switch"
                                type="button"
                                onClick={() => setMode(mode === 'ASSIGNED' ? 'FREE' : 'ASSIGNED')}
                            >
                                <span />
                            </button>
                        </div>
                        {data.canManage ? null : (
                            <p className={styles.readOnlyHint}>
                                {'仅房主可修改权限'}
                            </p>
                        )}
                        {mode === 'ASSIGNED' && (
                            <div className={styles.permissionLayout}>
                                <aside className={styles.userPane}>
                                    <header className={styles.paneTitle}>
                                        <strong>{'用户'}</strong>
                                        <span>{visibleMembers.length}</span>
                                    </header>
                                    <div aria-label="协作用户" className={styles.userList} role="listbox">
                                        {visibleMembers.length ? visibleMembers.map(member => {
                                            const userId = String(member.id);
                                            return (
                                                <button
                                                    aria-selected={userId === selectedUserId}
                                                    className={userId === selectedUserId ? styles.userActive : ''}
                                                    key={member.id}
                                                    role="option"
                                                    type="button"
                                                    onClick={() => setSelectedUserId(userId)}
                                                >
                                                    <Avatar
                                                        className={styles.avatar}
                                                        member={member}
                                                    />
                                                    <span className={styles.memberCopy}>
                                                        <strong
                                                            className={classNames({
                                                                [styles.memberName]: member.member
                                                            })}
                                                        >
                                                            {member.nickname}
                                                        </strong>
                                                        <small>
                                                            {member.role === 'OWNER' ? '房主' :
                                                                (member.online ? '在线' : '离线')}
                                                        </small>
                                                    </span>
                                                </button>
                                            );
                                        }) : <div className={styles.empty}>{'暂无协作者'}</div>}
                                    </div>
                                </aside>
                                <section className={styles.targetPane}>
                                    {selectedMember ? (
                                        <React.Fragment>
                                            <header className={styles.targetHeader}>
                                                <span>
                                                    <strong
                                                        className={classNames({
                                                            [styles.memberName]: selectedMember.member
                                                        })}
                                                    >
                                                        {selectedMember.nickname}
                                                    </strong>
                                                    <small>{selectedMember.role === 'OWNER' ? '全部权限' :
                                                        `${selectedAssignedCount}/${targets.length} 已开启`}</small>
                                                </span>
                                            </header>
                                            <div className={styles.resourceList}>
                                                {targetGroups.map(group => {
                                                    const Icon = group.icon;
                                                    return (
                                                        <section className={styles.resourceGroup} key={group.kind}>
                                                            <header>
                                                                <strong>{group.label}</strong>
                                                                <span>{group.targets.length}</span>
                                                            </header>
                                                            <div>
                                                                {group.targets.map(target => {
                                                                    const checked = selectedMember.role === 'OWNER' ||
                                                                        canEdit(selectedUserId, target.targetId);
                                                                    return (
                                                                        <div
                                                                            className={styles.targetRow}
                                                                            key={target.targetId}
                                                                        >
                                                                            <span className={styles.targetIcon}>
                                                                                <Icon aria-hidden="true" />
                                                                            </span>
                                                                            <span className={styles.targetCopy}>
                                                                                <strong>{target.targetName}</strong>
                                                                            </span>
                                                                            <button
                                                                                aria-checked={checked}
                                                                                aria-label={
                                                                                    `${selectedMember.nickname}` +
                                                                                    `${checked ? '可以' : '不可以'}` +
                                                                                    `编辑${target.targetName}`
                                                                                }
                                                                                className={styles.switch}
                                                                                disabled={!data.canManage || saving ||
                                                                                    selectedMember.role === 'OWNER'}
                                                                                role="switch"
                                                                                type="button"
                                                                                onClick={() => setUserTargetPermission(
                                                                                    selectedUserId,
                                                                                    target.targetId,
                                                                                    !checked
                                                                                )}
                                                                            >
                                                                                <span />
                                                                            </button>
                                                                        </div>
                                                                    );
                                                                })}
                                                            </div>
                                                        </section>
                                                    );
                                                })}
                                                {targets.length ? null : (
                                                    <div className={styles.empty}>{'暂无可分配内容'}</div>
                                                )}
                                            </div>
                                        </React.Fragment>
                                    ) : <div className={styles.empty}>{'请选择用户'}</div>}
                                </section>
                            </div>
                        )}
                    </React.Fragment>
                ) : null}
            </div>
            {data && data.canManage ? (
                <footer className={styles.footer}>
                    <button className={styles.saveButton} disabled={saving} type="button" onClick={save}>
                        {saving ? <LoaderCircleIcon aria-hidden="true" /> : <SaveIcon aria-hidden="true" />}
                        {saving ? '保存中' : '保存权限'}
                    </button>
                </footer>
            ) : null}
        </DockPanel>,
        document.body
    );
};

PlanetCollaborationPermissions.propTypes = {
    projectId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    targets: PropTypes.arrayOf(PropTypes.shape({
        kind: PropTypes.oneOf(['stage', 'sprite']).isRequired,
        targetId: PropTypes.string.isRequired,
        targetName: PropTypes.string.isRequired
    })).isRequired
};

const mapStateToProps = state => {
    const targets = state.scratchGui.targets;
    return {
        projectId: state.scratchGui.projectState.projectId,
        targets: listPermissionTargets(targets)
    };
};

const ProjectCollaborationPermissions = ({projectId, targets}) => {
    if (!isPlanetProjectRoute() || !collaborationEnabled() || !projectId || String(projectId) === '0') return null;
    return (
        <PlanetCollaborationPermissions
            key={String(projectId)}
            projectId={String(projectId)}
            targets={targets}
        />
    );
};

ProjectCollaborationPermissions.propTypes = PlanetCollaborationPermissions.propTypes;

export default connect(mapStateToProps)(ProjectCollaborationPermissions);
