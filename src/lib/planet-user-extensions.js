import dispatch from 'scratch-vm/src/dispatch/central-dispatch';
import {EXTENSION_STATE_CHANGED} from './planet-extension-management';
import {isExtensionPreview} from './planet-extension-preview-mode';
import {readPreviewExtension, registerSandboxExtension, startExtensionSandbox} from './planet-extension-preview';
import {
    fetchUserExtensionMetadata, fetchVerifiedUserExtensionCode, getUserExtensionReference, isUserExtensionAssetURL
} from './planet-user-extension-assets';

export const USER_EXTENSIONS_UPDATED = 'PLANET_USER_EXTENSIONS_UPDATED';
const sessions = new WeakMap();
const requestTimeout = 18000;
const invalidReferenceMessage = '请使用平台提供的扩展发布版本链接';
const securityMessages = {
    PENDING: '扩展正在等待自动安全检查。',
    BLOCKED: '扩展未通过安全检查，已暂停运行。',
    REVIEW_REQUIRED: '扩展正在等待人工安全复核。'
};
const securityMessage = status => securityMessages[status] || '暂无法确认扩展的安全检查状态。';

export const hasUserExtensionRuntime = vm => sessions.has(vm);
export const getLoadedUserExtension = (vm, extensionId) => {
    const release = sessions.get(vm)?.byExtensionId.get(extensionId);
    return release?.phase === 'ready' ? release.metadata : null;
};
export const getUserExtensionNotices = vm => {
    const session = sessions.get(vm);
    if (!session) return [];
    return Array.from(session.byReleaseId.values(), ({reference, phase, metadata, message}) => ({
        id: reference.id,
        phase,
        metadata,
        message
    }));
};

export const getUnavailableUserExtensionIds = vm => {
    const session = sessions.get(vm);
    const unavailable = new Set();
    if (session) {
        for (const [id, reference] of session.projectReferences) {
            if (session.byReleaseId.get(reference.id)?.phase !== 'ready') unavailable.add(id);
        }
    }
    return unavailable;
};

const notify = vm => vm.emit(USER_EXTENSIONS_UPDATED);

const removeRegistration = (vm, details) => {
    if (!details) return;
    const manager = vm.extensionManager;
    const runtime = vm.runtime;
    const id = details.id;
    const service = manager._loadedExtensions.get(id);
    if (service) delete dispatch.services[service];
    manager._loadedExtensions.delete(id);
    delete manager.builtinExtensions[id];
    delete runtime[`ext_${id}`];
    runtime._blockInfo = runtime._blockInfo.filter(category => category.id !== id);
    for (const block of details.blocks) {
        if (block !== '---') delete runtime._primitives[`${id}_${block.opcode}`];
    }
};

const assertActive = record => {
    if (record.controller.signal.aborted) throw new Error('用户扩展加载已停止');
};

const assertExpectedId = (metadata, expectedId) => {
    if (expectedId && metadata.extensionId !== expectedId) {
        throw new Error('作品中的扩展 ID 与发布版本不符');
    }
    return metadata;
};

const acquireRelease = (vm, session, reference, expectedId) => {
    const existing = session.byReleaseId.get(reference.id);
    if (existing && (existing.phase === 'ready' || existing.phase === 'loading')) {
        return existing.promise.then(metadata => assertExpectedId(metadata, expectedId));
    }
    const controller = new AbortController();
    const state = {reference, controller, phase: 'loading', metadata: null, sandbox: null, registration: null};
    session.byReleaseId.set(reference.id, state);
    const timer = setTimeout(() => controller.abort(), requestTimeout);

    state.promise = (async () => {
        try {
            const metadata = await fetchUserExtensionMetadata(reference, controller.signal);
            assertActive(state);
            assertExpectedId(metadata, expectedId);
            state.metadata = metadata;
            if (metadata.securityStatus !== 'PASSED') {
                state.phase = 'unavailable';
                state.message = securityMessage(metadata.securityStatus);
                notify(vm);
                return metadata;
            }
            notify(vm);
            const id = metadata.extensionId;
            const pinned = session.projectReferences.get(id);
            if (session.byExtensionId.has(id) || vm.extensionManager.isBuiltinExtension(id) ||
                vm.extensionManager.isExtensionLoaded(id) || (pinned && pinned.id !== reference.id)) {
                throw new Error('当前作品已加载同一扩展的其他版本');
            }
            session.byExtensionId.set(id, state);
            const source = await fetchVerifiedUserExtensionCode(metadata, controller.signal);
            clearTimeout(timer);
            assertActive(state);
            const sandbox = startExtensionSandbox(source);
            state.sandbox = sandbox;
            const details = readPreviewExtension(await sandbox.ready, id, metadata);
            assertActive(state);
            if (vm.extensionManager.isBuiltinExtension(id) || vm.extensionManager.isExtensionLoaded(id)) {
                throw new Error('当前作品已加载同一扩展的其他版本');
            }
            state.metadata = {...metadata, title: details.name};
            state.registration = details;
            await registerSandboxExtension(vm, details, sandbox, message => {
                if (session.byReleaseId.get(reference.id) === state && state.message !== message) {
                    state.message = message;
                    notify(vm);
                }
            });
            assertActive(state);
            state.phase = 'ready';
            notify(vm);
            return state.metadata;
        } catch (error) {
            if (session.byReleaseId.get(reference.id) === state) {
                state.sandbox?.dispose();
                removeRegistration(vm, state.registration);
                if (state.metadata && session.byExtensionId.get(state.metadata.extensionId) === state) {
                    session.byExtensionId.delete(state.metadata.extensionId);
                }
                state.phase = 'failed';
                state.message = controller.signal.aborted ? '用户扩展加载超时' : error.message;
                notify(vm);
            }
            throw new Error(state.message || '用户扩展加载已停止');
        } finally {
            clearTimeout(timer);
        }
    })();
    notify(vm);
    return state.promise;
};

const requireReference = url => {
    const reference = getUserExtensionReference(url);
    if (!reference) throw new Error(invalidReferenceMessage);
    return reference;
};

export const installUserExtensionRuntime = vm => {
    if (sessions.has(vm) || typeof window === 'undefined' || isExtensionPreview) return;

    const session = {byReleaseId: new Map(), byExtensionId: new Map(), projectReferences: new Map()};
    sessions.set(vm, session);
    const manager = vm.extensionManager;
    const loadExtensionURL = manager.loadExtensionURL.bind(manager);
    const isExtensionURLLoaded = manager.isExtensionURLLoaded.bind(manager);
    const getExtensionURLs = manager.getExtensionURLs.bind(manager);
    const loadProjectExtensions = vm._loadExtensions.bind(vm);

    manager.loadExtensionURL = url => {
        if (!isUserExtensionAssetURL(url)) return loadExtensionURL(url);
        const reference = getUserExtensionReference(url);
        if (!reference) return Promise.reject(new Error(invalidReferenceMessage));
        const wasUnavailable = getUnavailableUserExtensionIds(vm).size > 0;
        return acquireRelease(vm, session, reference).then(metadata => {
            if (metadata.securityStatus !== 'PASSED') throw new Error(securityMessage(metadata.securityStatus));
            if (wasUnavailable && vm.editingTarget && session.projectReferences.has(metadata.extensionId)) {
                vm.emitWorkspaceUpdate();
            }
            return metadata;
        });
    };
    manager.isExtensionURLLoaded = url => {
        if (!isUserExtensionAssetURL(url)) return isExtensionURLLoaded(url);
        const reference = getUserExtensionReference(url);
        return Boolean(reference && session.byReleaseId.get(reference.id)?.phase === 'ready');
    };
    manager.getExtensionURLs = () => {
        const urls = getExtensionURLs();
        for (const [id, record] of session.byExtensionId) {
            if (record.phase === 'ready') urls[id] = record.reference.jsUrl;
        }
        for (const [id, reference] of session.projectReferences) {
            urls[id] = reference.jsUrl;
        }
        return urls;
    };
    vm._loadExtensions = async (ids, urls = new Map()) => {
        const pinned = [];
        const ordinary = new Set();
        for (const id of ids) {
            const url = urls.get(id);
            if (isUserExtensionAssetURL(url)) {
                const reference = requireReference(url);
                const current = session.projectReferences.get(id) || getLoadedUserExtension(vm, id);
                if ((current && current.id !== reference.id) || (!current && manager.isExtensionLoaded(id))) {
                    throw new Error('当前作品已加载同一扩展的其他版本');
                }
                pinned.push([id, reference]);
            } else {
                if (url && (session.projectReferences.has(id) || getLoadedUserExtension(vm, id))) {
                    throw new Error('当前作品已加载同一扩展的其他版本');
                }
                ordinary.add(id);
            }
        }
        for (const [id, reference] of pinned) session.projectReferences.set(id, reference);
        await Promise.all(pinned.map(async ([id, reference]) => {
            try {
                await acquireRelease(vm, session, reference, id);
            } catch (error) {
                // Keep the project playable when a managed dependency can't be loaded.
                // The reference remains in the project and its failure appears in the status notice.
                if (session.byReleaseId.get(reference.id)?.phase !== 'failed') throw error;
            }
        }));
        return loadProjectExtensions(ordinary, urls);
    };

    // Surface version conflicts instead of allowing VM's loaded-ID shortcut
    // to bind imported blocks to a different immutable release.
    const shareBlocksToTarget = vm.shareBlocksToTarget.bind(vm);
    vm.shareBlocksToTarget = async (blocks, ...args) => {
        for (const [id, url] of Object.entries(blocks?.extensionURLs || {})) {
            const current = session.projectReferences.get(id) || getLoadedUserExtension(vm, id);
            if (!current && !manager.isExtensionLoaded(id)) continue;
            const incoming = isUserExtensionAssetURL(url) ? requireReference(url) : null;
            if ((current || incoming) && current?.id !== incoming?.id) {
                throw new Error('当前作品已加载同一扩展的其他版本，无法粘贴这些积木');
            }
        }
        await shareBlocksToTarget(blocks, ...args);
    };

    // Upstream keeps extensions when a complete project is opened in the
    // same editor VM. Clear only our own registrations and workers here.
    vm.runtime.on('RUNTIME_DISPOSED', () => {
        for (const record of session.byReleaseId.values()) {
            record.controller.abort();
            record.sandbox?.dispose();
            removeRegistration(vm, record.registration);
        }
        session.byReleaseId.clear();
        session.byExtensionId.clear();
        session.projectReferences.clear();
        notify(vm);
        vm.emit(EXTENSION_STATE_CHANGED);
    });
};
