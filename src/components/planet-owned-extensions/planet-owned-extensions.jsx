/* eslint-disable react/jsx-no-bind */
import PropTypes from 'prop-types';
import React, {useEffect, useRef, useState} from 'react';
import VM from 'scratch-vm';
import {enableExtension, isExtensionEnabled} from '../../lib/planet-extension-management';
import {getReleaseDisplayTitle} from '../../lib/planet-extension-title';
import {fetchWithPlanetSession, readPlanetEnvelope, refreshPlanetSession} from '../../lib/planet-session';
import {getUserExtensionSecurityLabel} from '../../lib/planet-user-extension-assets';
import {getLoadedUserExtension} from '../../lib/planet-user-extensions';
import styles from './planet-owned-extensions.css';

const statusFilters = [
    {value: '', label: '全部'},
    {value: 'APPROVED', label: '审核通过'},
    {value: 'NOT_APPROVED', label: '未通过'}
];
const reviewLabels = {PENDING: '待审核', APPROVED: '审核通过', REJECTED: '审核未通过'};
const formatDate = new Intl.DateTimeFormat('zh-CN', {dateStyle: 'medium', timeStyle: 'short'});
const pageSize = 20;

const ReleaseDetails = ({release, title}) => (
    <details className={styles.details}>
        <summary>{'插件元信息'}</summary>
        <dl>
            <dt>{'标题'}</dt><dd>{title}</dd>
            <dt>{'扩展 ID'}</dt><dd><code>{release.extensionId}</code></dd>
            <dt>{'发布 ID'}</dt><dd><code>{release.id}</code></dd>
            <dt>{'来源'}</dt><dd>{'用户上传'}</dd>
            <dt>{'内容审核'}</dt><dd>{reviewLabels[release.reviewStatus]}</dd>
            <dt>{'安全审核'}</dt><dd>{getUserExtensionSecurityLabel(release.securityStatus)}</dd>
            <dt>{'作者'}</dt><dd>{release.authorName || release.authorId}</dd>
            <dt>{'发布时间'}</dt>
            <dd><time dateTime={release.publishedAt}>{formatDate.format(new Date(release.publishedAt))}</time></dd>
            <dt>{'代码大小'}</dt><dd>{`${release.sizeBytes.toLocaleString()} 字节`}</dd>
            <dt>{'SHA-256'}</dt><dd><code>{release.sha256}</code></dd>
            <dt>{'引用链接'}</dt>
            <dd><code>{new URL(release.jsUrl, window.location.href).href}</code></dd>
            {release.reviewReason && <React.Fragment>
                <dt>{'审核说明'}</dt><dd>{release.reviewReason}</dd>
            </React.Fragment>}
        </dl>
    </details>
);

ReleaseDetails.propTypes = {
    release: PropTypes.shape({
        id: PropTypes.string.isRequired,
        extensionId: PropTypes.string.isRequired,
        authorName: PropTypes.string,
        authorId: PropTypes.string,
        publishedAt: PropTypes.string.isRequired,
        sizeBytes: PropTypes.number.isRequired,
        reviewStatus: PropTypes.oneOf(Object.keys(reviewLabels)).isRequired,
        securityStatus: PropTypes.string,
        sha256: PropTypes.string.isRequired,
        jsUrl: PropTypes.string.isRequired,
        reviewReason: PropTypes.string
    }).isRequired,
    title: PropTypes.string.isRequired
};

const PlanetOwnedExtensions = ({vm, onUse}) => {
    const [filter, setFilter] = useState('');
    const [page, setPage] = useState(1);
    const [attempt, setAttempt] = useState(0);
    const [result, setResult] = useState(null);
    const [error, setError] = useState(null);
    const [actionError, setActionError] = useState('');
    const [busyId, setBusyId] = useState(null);
    const action = useRef(null);
    useEffect(() => () => {
        action.current = null;
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        const readReleases = async () => {
            const session = await refreshPlanetSession();
            if (controller.signal.aborted) return;
            const params = new URLSearchParams({page, pageSize});
            if (filter) params.set('reviewStatus', filter);
            const response = await fetchWithPlanetSession(session, `/backend-api/me/extension-releases?${params}`, {
                headers: {Accept: 'application/json'},
                cache: 'no-store',
                signal: controller.signal
            });
            const data = await readPlanetEnvelope(response);
            if (!controller.signal.aborted) setResult(data);
        };
        readReleases().catch(failure => {
            if (!controller.signal.aborted) setError(failure);
        });
        return () => controller.abort();
    }, [attempt, filter, page]);

    const resetList = () => {
        setError(null);
        setActionError('');
        setResult(null);
    };
    const chooseFilter = event => {
        const value = event.currentTarget.value;
        if (value === filter) return;
        resetList();
        setFilter(value);
        setPage(1);
    };
    const changePage = next => {
        resetList();
        setPage(next);
    };
    const retry = () => {
        resetList();
        setAttempt(value => value + 1);
    };
    const previousPage = () => changePage(page - 1);
    const nextPage = () => changePage(page + 1);
    const useRelease = async event => {
        if (action.current) return;
        const release = result?.items.find(item => item.id === event.currentTarget.value);
        if (!release || release.securityStatus !== 'PASSED') return;
        action.current = release.id;
        setBusyId(release.id);
        setActionError('');
        try {
            const current = getLoadedUserExtension(vm, release.extensionId);
            if (vm.extensionManager.isExtensionLoaded(release.extensionId) && (!current || current.id !== release.id)) {
                throw new Error('作品正在使用同一扩展的其他版本。');
            }
            await enableExtension(vm, release.extensionId, new URL(release.jsUrl, window.location.href).href);
            if (action.current === release.id) onUse(release.extensionId);
        } catch (failure) {
            if (action.current === release.id) {
                setActionError(failure.message || '暂时无法加载插件，请重试。');
            }
        } finally {
            if (action.current === release.id) {
                action.current = null;
                setBusyId(null);
            }
        }
    };

    return (
        <section
            aria-label="我的插件"
            className={styles.panel}
        >
            <div
                aria-label="审核状态"
                className={styles.controls}
                role="group"
            >
                {statusFilters.map(status => (
                    <button
                        aria-pressed={filter === status.value}
                        key={status.value}
                        type="button"
                        value={status.value}
                        onClick={chooseFilter}
                    >
                        {status.label}
                    </button>
                ))}
            </div>
            {!result && !error && <p role="status">{'正在读取已发布插件…'}</p>}
            {error && <div className={styles.controls}>
                <p role="alert">{error.status === 401 ? '登录后可查看你发布的插件。' : '暂时无法读取插件。'}</p>
                <button
                    type="button"
                    onClick={retry}
                >{'重试'}</button>
            </div>}
            {actionError && <p role="alert">{actionError}</p>}
            {result?.items.length === 0 && <p role="status">{'这里没有符合条件的发布版本。'}</p>}
            {result?.items.map(release => {
                const loaded = getLoadedUserExtension(vm, release.extensionId);
                const title = loaded?.id === release.id ? loaded.title : getReleaseDisplayTitle(release);
                const canRun = release.securityStatus === 'PASSED';
                const conflict = vm.extensionManager.isExtensionLoaded(release.extensionId) &&
                    (!loaded || loaded.id !== release.id);
                const enabled = !conflict && isExtensionEnabled(vm, release.extensionId);
                let actionLabel = enabled ? '查看积木' : '添加到作品';
                if (!canRun) actionLabel = '暂不可添加';
                else if (conflict) actionLabel = '已使用其他版本';
                else if (busyId === release.id) actionLabel = '正在加载…';
                return (
                    <article
                        className={styles.release}
                        key={release.id}
                    >
                        <div className={styles.releaseHeader}>
                            <h3>
                                {title}{' '}
                                <span className={styles.version}>{`v${release.version}`}</span>
                            </h3>
                            <div className={styles.controls}>
                                <span className={styles.status}>{reviewLabels[release.reviewStatus]}</span>
                                <span
                                    className={styles.status}
                                    data-security-unavailable={!canRun}
                                >{getUserExtensionSecurityLabel(release.securityStatus)}</span>
                            </div>
                        </div>
                        <div className={styles.releaseHeader}>
                            <ReleaseDetails
                                release={release}
                                title={title}
                            />
                            <button
                                disabled={!canRun || busyId !== null || conflict}
                                type="button"
                                value={release.id}
                                onClick={useRelease}
                            >
                                {actionLabel}
                            </button>
                        </div>
                    </article>
                );
            })}
            {result && (page > 1 || result.hasMore) && (
                <nav
                    aria-label="插件版本分页"
                    className={styles.controls}
                >
                    <button
                        disabled={page === 1}
                        type="button"
                        onClick={previousPage}
                    >{'上一页'}</button>
                    <span>{`第 ${page} 页`}</span>
                    <button
                        disabled={!result.hasMore}
                        type="button"
                        onClick={nextPage}
                    >{'下一页'}</button>
                </nav>
            )}
        </section>
    );
};

PlanetOwnedExtensions.propTypes = {
    vm: PropTypes.instanceOf(VM).isRequired,
    onUse: PropTypes.func.isRequired
};

export default PlanetOwnedExtensions;
