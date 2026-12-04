import sha256Blob from './sha256-blob';
import {normalizeExtensionTitle} from './planet-extension-title';

const endpoint = '/backend-api/editor-assets/user-extensions';
const namespace = /^(?:\/(?:backend-api|api\/v1)\/editor-assets\/user-extensions)(?:\/|$)/i;
const releaseObjectNamespace = /(?:^|\/)user-extension-releases(?:\/|$)/i;
const releasePath = /^\/(?:backend-api|api\/v1)\/editor-assets\/user-extensions\/([1-9][0-9]{0,18})\/extension\.js$/;
const extensionIdPattern = /^[a-z][a-z0-9]{0,63}$/;
const sha256Pattern = /^[a-f0-9]{64}$/;
const reviewStatuses = ['PENDING', 'APPROVED', 'REJECTED'];
const securityStatuses = ['PENDING', 'PASSED', 'BLOCKED', 'REVIEW_REQUIRED'];
const securityLabels = {
    PENDING: '安全审核中',
    PASSED: '安全审核通过',
    BLOCKED: '已拦截',
    REVIEW_REQUIRED: '待安全复核'
};
const maxSourceBytes = 256 * 1024;
const platformAliases = ['https://letcu.com', 'https://www.letcu.com', 'https://test.letcu.com'];
const currentPageURL = () => (typeof window === 'undefined' ? 'https://platform.invalid/' : window.location.href);
export const getUserExtensionSecurityLabel = status => (
    securityStatuses.includes(status) ? securityLabels[status] : '安全状态待确认'
);
const isDesktopBridge = url => !url.username && !url.password && !url.port && (
    (url.protocol === 'tw-editor:' && url.hostname === 'localhost') ||
    (['http:', 'https:'].includes(url.protocol) && url.hostname === 'tw-editor.localhost')
);

const parseAssetURL = (value, base) => {
    if (typeof value !== 'string') return null;
    try {
        return new URL(value, base);
    } catch (error) {
        return null;
    }
};

const isReservedPath = path => namespace.test(path) || releaseObjectNamespace.test(path);

export const isUserExtensionAssetURL = (value, base = currentPageURL()) => {
    const url = parseAssetURL(value, base);
    if (!url) return false;
    try {
        return isReservedPath(decodeURIComponent(url.pathname));
    } catch (error) {
        return isReservedPath(url.pathname);
    }
};

export const getUserExtensionReference = (value, base = currentPageURL()) => {
    const url = parseAssetURL(value, base);
    const current = parseAssetURL(base);
    if (!url || !current || url.username || url.password || url.search || url.hash) return null;
    const isPlatformAlias = platformAliases.includes(url.origin);
    if (isDesktopBridge(current)) {
        // Custom schemes can have opaque origins. Match the bridge by protocol and host instead.
        if (!isPlatformAlias && (url.protocol !== current.protocol || url.host !== current.host)) return null;
    } else if (!['https:', 'http:'].includes(url.protocol) || (url.origin !== current.origin &&
        !(isPlatformAlias && platformAliases.includes(current.origin)))) return null;
    const match = releasePath.exec(url.pathname);
    if (!match) return null;
    // Keep saved references portable between platform aliases by resolving
    // valid version links through the current platform's backend.
    const id = match[1];
    const metadataUrl = `${endpoint}/${id}`;
    return {id, metadataUrl, jsUrl: `${metadataUrl}/extension.js`};
};

const validText = (value, max) => typeof value === 'string' && value.trim() && value.length <= max;
const requireReleaseMetadata = (envelope, reference) => {
    const data = envelope?.data;
    if (envelope?.code !== 'OK' || !data || data.id !== reference.id ||
        typeof data.extensionId !== 'string' || !extensionIdPattern.test(data.extensionId) ||
        !validText(data.name, 80) || !(validText(data.authorName, 80) || validText(data.authorId, 30)) ||
        !(Number.isSafeInteger(data.version) && data.version >= 1) ||
        !validText(data.publishedAt, 40) || !Number.isFinite(Date.parse(data.publishedAt)) ||
        !reviewStatuses.includes(data.reviewStatus) || typeof data.sha256 !== 'string' ||
        !sha256Pattern.test(data.sha256) ||
        !(Number.isSafeInteger(data.sizeBytes) && data.sizeBytes > 0 && data.sizeBytes <= maxSourceBytes)) {
        throw new Error('用户扩展版本信息无效');
    }
    const resultReference = getUserExtensionReference(data.jsUrl);
    if (!resultReference || resultReference.id !== reference.id) {
        throw new Error('用户扩展版本地址不一致');
    }
    const title = normalizeExtensionTitle(data.title);
    if (data.title !== null && typeof data.title !== 'undefined' && !title) {
        throw new Error('用户扩展发布标题无效');
    }
    return {
        id: data.id,
        extensionId: data.extensionId,
        name: data.name,
        title,
        authorName: validText(data.authorName, 80) ? data.authorName : `作者 #${data.authorId}`,
        publishedAt: data.publishedAt,
        version: data.version,
        sha256: data.sha256,
        sizeBytes: data.sizeBytes,
        reviewStatus: data.reviewStatus,
        securityStatus: securityStatuses.includes(data.securityStatus) ? data.securityStatus : null,
        jsUrl: reference.jsUrl
    };
};

export const fetchUserExtensionMetadata = async (reference, signal) => {
    const response = await fetch(reference.metadataUrl, {
        signal, credentials: 'omit', redirect: 'error', cache: 'no-store'
    });
    if (!response.ok) throw new Error('无法读取用户扩展版本信息');
    return requireReleaseMetadata(await response.json(), reference);
};

const readSourceBytes = async (response, expectedSize) => {
    if (!response.ok) throw new Error('无法下载用户扩展代码');
    const reader = response.body?.getReader();
    if (!reader) {
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength !== expectedSize) throw new Error('用户扩展代码大小与发布记录不符');
        return buffer;
    }
    const bytes = new Uint8Array(expectedSize);
    let offset = 0;
    try {
        for (;;) {
            const {done, value} = await reader.read();
            if (done) break;
            if (offset + value.length > expectedSize) {
                await reader.cancel();
                throw new Error('用户扩展代码大小与发布记录不符');
            }
            bytes.set(value, offset);
            offset += value.length;
        }
    } finally {
        reader.releaseLock();
    }
    if (offset !== expectedSize) throw new Error('用户扩展代码大小与发布记录不符');
    return bytes;
};

export const fetchVerifiedUserExtensionCode = async (metadata, signal) => {
    if (metadata.securityStatus !== 'PASSED') throw new Error('用户扩展尚未通过安全检查');
    let bytes;
    try {
        const response = await fetch(metadata.jsUrl, {signal, credentials: 'omit', redirect: 'follow'});
        bytes = await readSourceBytes(response, metadata.sizeBytes);
    } catch (error) {
        // The immutable asset may redirect to a signed CDN URL. Some CDN
        // deployments do not permit browser CORS; the origin can stream it.
        // Never substitute a failed integrity or authorization response.
        if (!(error instanceof TypeError) || signal.aborted) throw error;
        const response = await fetch(`${metadata.jsUrl}?delivery=proxy`, {
            signal,
            credentials: 'omit',
            redirect: 'error'
        });
        bytes = await readSourceBytes(response, metadata.sizeBytes);
    }
    const hash = await sha256Blob(new Blob([bytes]));
    if (hash !== metadata.sha256) throw new Error('用户扩展代码校验失败');
    return new TextDecoder('utf-8', {fatal: true}).decode(bytes);
};
