import PropTypes from 'prop-types';
import React, {useCallback, useEffect, useState} from 'react';
import {ShieldAlertIcon, ShieldCheckIcon} from 'lucide-react';
import Modal from '../modal/modal.jsx';
import {getReleaseDisplayTitle} from '../../lib/planet-extension-title';
import {getUserExtensionSecurityLabel} from '../../lib/planet-user-extension-assets';
import {getUserExtensionNotices, USER_EXTENSIONS_UPDATED} from '../../lib/planet-user-extensions';
import styles from './planet-user-extension-notice.css';

const reviewLabels = {
    PENDING: '待审核',
    APPROVED: '审核通过',
    REJECTED: '审核未通过'
};
const displayDate = new Intl.DateTimeFormat('zh-CN', {dateStyle: 'medium', timeStyle: 'short'});
const displayNumber = new Intl.NumberFormat('zh-CN');

const ReleaseNotice = ({entry}) => {
    const {metadata, phase, id, message} = entry;
    let stateLabel = null;
    if (phase === 'loading') stateLabel = '正在加载';
    if (phase === 'failed') stateLabel = '加载失败';
    if (phase === 'unavailable') stateLabel = '未运行';
    const title = metadata && (phase === 'ready' ? metadata.title : getReleaseDisplayTitle(metadata));
    return (
        <li className={styles.release}>
            <div className={styles.releaseTitle}>
                <strong>{title || `发布版本 ${id}`}</strong>
                {metadata && (
                    <span
                        className={styles.tag}
                        data-approved={metadata.reviewStatus === 'APPROVED'}
                    >
                        {reviewLabels[metadata.reviewStatus]}
                    </span>
                )}
            </div>
            {metadata && (
                <dl className={styles.metadata}>
                    <dt>{'作者'}</dt>
                    <dd>{metadata.authorName}</dd>
                    <dt>{'版本'}</dt>
                    <dd>{`v${metadata.version}`}</dd>
                    <dt>{'安全检查'}</dt>
                    <dd>{getUserExtensionSecurityLabel(metadata.securityStatus)}</dd>
                    <dt>{'扩展 ID'}</dt>
                    <dd><code>{metadata.extensionId}</code></dd>
                    <dt>{'发布版本 ID'}</dt>
                    <dd><code>{metadata.id}</code></dd>
                    <dt>{'发布时间'}</dt>
                    <dd>
                        <time dateTime={metadata.publishedAt}>
                            {displayDate.format(new Date(metadata.publishedAt))}
                        </time>
                    </dd>
                    <dt>{'代码大小'}</dt>
                    <dd>{`${displayNumber.format(metadata.sizeBytes)} 字节`}</dd>
                    <dt>{'SHA-256'}</dt>
                    <dd><code>{metadata.sha256}</code></dd>
                </dl>
            )}
            {stateLabel && <div className={styles.meta}>{stateLabel}</div>}
            {message && phase !== 'loading' && <div className={styles.error}>{message}</div>}
        </li>
    );
};

ReleaseNotice.propTypes = {
    entry: PropTypes.shape({
        id: PropTypes.string.isRequired,
        metadata: PropTypes.shape({
            authorName: PropTypes.string.isRequired,
            extensionId: PropTypes.string.isRequired,
            id: PropTypes.string.isRequired,
            name: PropTypes.string.isRequired,
            title: PropTypes.string,
            publishedAt: PropTypes.string.isRequired,
            reviewStatus: PropTypes.string.isRequired,
            securityStatus: PropTypes.string,
            sha256: PropTypes.string.isRequired,
            sizeBytes: PropTypes.number.isRequired,
            version: PropTypes.number.isRequired
        }),
        message: PropTypes.string,
        phase: PropTypes.string.isRequired
    }).isRequired
};

const PlanetUserExtensionNotice = ({vm}) => {
    const [entries, setEntries] = useState(() => getUserExtensionNotices(vm));
    const [open, setOpen] = useState(false);
    const show = useCallback(() => setOpen(true), []);
    const close = useCallback(() => setOpen(false), []);
    useEffect(() => {
        const update = () => {
            const notices = getUserExtensionNotices(vm);
            if (!notices.length) setOpen(false);
            setEntries(notices);
        };
        vm.on(USER_EXTENSIONS_UPDATED, update);
        update();
        return () => vm.removeListener(USER_EXTENSIONS_UPDATED, update);
    }, [vm]);
    if (!entries.length) return null;

    const unavailable = entries.some(entry => ['unavailable', 'failed'].includes(entry.phase));
    const failedRuntime = entries.some(entry => entry.phase === 'ready' && entry.message);
    let status = '扩展已加载';
    if (entries.some(entry => entry.phase === 'loading')) status = '扩展加载中';
    if (failedRuntime) status = '扩展运行异常';
    if (unavailable) status = '有扩展未运行';
    const label = `用户自制扩展（${entries.length}），${status}`;
    const StatusIcon = unavailable || failedRuntime ? ShieldAlertIcon : ShieldCheckIcon;
    return (
        <React.Fragment>
            <button
                aria-haspopup="dialog"
                aria-label={label}
                className={styles.trigger}
                data-user-extension-status={unavailable ? 'unavailable' : 'normal'}
                title={label}
                type="button"
                onClick={show}
            >
                <StatusIcon
                    aria-hidden="true"
                    size={16}
                />
                <span className={styles.triggerText}>{status}</span>
            </button>
            <span
                className={styles.announcement}
                role="status"
            >{status}</span>
            {open && (
                <Modal
                    className={styles.dialog}
                    contentLabel="用户自制扩展"
                    overlayClassName={styles.overlay}
                    onRequestClose={close}
                >
                    <p className={styles.description}>
                        {unavailable ? '受影响的脚本暂时不显示，积木仍随作品保存。' : '用户发布的扩展在隔离沙箱中运行。'}
                    </p>
                    <ul
                        aria-label="用户自制扩展版本"
                        className={styles.releaseList}
                    >
                        {entries.map(entry => (
                            <ReleaseNotice
                                key={entry.id}
                                entry={entry}
                            />
                        ))}
                    </ul>
                </Modal>
            )}
        </React.Fragment>
    );
};
PlanetUserExtensionNotice.propTypes = {vm: PropTypes.object.isRequired};

export default PlanetUserExtensionNotice;
