import {fetchWithPlanetSession, readPlanetEnvelope, refreshPlanetSession} from './planet-session';
import sha256PlanetBlob from './sha256-blob';

export {sha256PlanetBlob};

const API_ROOT = '/backend-api';
const cloudStates = new Map();

export const PLANET_AUTOSAVE_STATUS_EVENT = 'planet-autosave-status';
export const PLANET_AUTOSAVE_REQUEST_EVENT = 'planet-autosave-request';

const authorizedRequest = (session, path, options = {}) => fetchWithPlanetSession(session, `${API_ROOT}${path}`, {
    ...options,
    credentials: 'include',
    headers: {
        Accept: 'application/json',
        ...(options.body ? {'Content-Type': 'application/json'} : {}),
        ...options.headers
    }
}).then(readPlanetEnvelope);

const publicUploadUrl = value => (value.startsWith('/api/v1/') ?
    `${API_ROOT}/${value.slice('/api/v1/'.length)}` : value);

const externalUrl = value => /^https?:\/\//i.test(value);

const normalizeEtag = value => value && value.replace(/^W\//i, '').replace(/^"|"$/g, '');

export const abortPlanetUpload = (session, objectId) => authorizedRequest(session,
    `/uploads/${encodeURIComponent(objectId)}`, {method: 'DELETE'});

const uploadPlanetFile = async (session, file, purpose, contentSha256, label) => {
    const presigned = await authorizedRequest(session, '/uploads/presign', {
        method: 'POST',
        body: JSON.stringify({
            purpose,
            fileName: file.name,
            mimeType: file.type,
            sizeBytes: file.size,
            sha256: contentSha256
        })
    });
    const uploadUrl = publicUploadUrl(presigned.uploadUrl);
    try {
        const response = await fetch(uploadUrl, {
            method: 'PUT',
            body: file,
            headers: presigned.headers || {}
        });
        if (!response.ok) throw new Error(`${label}上传失败（${response.status}）`);
        const etag = normalizeEtag(response.headers.get('ETag')) ||
            (externalUrl(uploadUrl) ? '' : contentSha256);
        if (!etag) throw new Error('OSS 未暴露 ETag，请在 Bucket CORS 的 Expose Headers 中加入 ETag。');
        await authorizedRequest(session, `/uploads/${presigned.objectId}/complete`, {
            method: 'POST',
            body: JSON.stringify({etag})
        });
        return presigned.objectId;
    } catch (error) {
        try {
            await abortPlanetUpload(session, presigned.objectId);
        } catch (cleanupError) {
            // The pending upload cleanup is best effort; the original error is more useful to the editor.
        }
        if (error instanceof TypeError && externalUrl(uploadUrl)) {
            throw new Error('无法连接 OSS，请检查 Bucket CORS 的来源、PUT、请求头和 ETag 暴露配置。');
        }
        throw error;
    }
};

export const uploadPlanetProjectFile = (session, file, contentSha256) =>
    uploadPlanetFile(session, file, 'PROJECT_FILE', contentSha256, '项目文件');

// The VM exposes immutable storage buffers and replaces the asset when a costume/sound is edited.
const assetHashes = new WeakMap();
const assetHash = async bytes => {
    if (!assetHashes.has(bytes)) assetHashes.set(bytes, await sha256PlanetBlob(new Blob([bytes])));
    return assetHashes.get(bytes);
};

export const rememberPlanetCloudState = (projectId, state) => {
    cloudStates.set(String(projectId), {
        assets: state.assets || null,
        stageCoverSha256: state.stageCoverSha256 || null,
        baseVersionId: state.baseVersionId || null,
        contentSha256: state.contentSha256 || null,
        revision: Number(state.revision) || 0
    });
};

export const planetCloudState = projectId => cloudStates.get(String(projectId)) || {
    baseVersionId: null,
    contentSha256: null,
    revision: 0
};

export const fetchPlanetAutosave = (session, projectId) => authorizedRequest(session,
    `/projects/${encodeURIComponent(projectId)}/autosave`);

export const openPlanetWriteSession = (session, projectId) => authorizedRequest(session,
    `/projects/${encodeURIComponent(projectId)}/editor-session`, {
        method: 'POST',
        body: JSON.stringify({mode: 'WRITE'})
    });

export const savePlanetCloudAutosave = async ({
    files,
    getEditorSessionToken,
    projectId,
    captureCover
}) => {
    const before = planetCloudState(projectId);
    const knownAssets = new Map((before.assets || []).map(asset => [asset.fileName, asset]));
    const names = Object.keys(files).filter(name => name !== 'project.json');
    const hashes = new Map();
    for (const name of names) hashes.set(name, await assetHash(files[name]));
    const sameAsset = name => knownAssets.has(name) && knownAssets.get(name).sha256 === hashes.get(name);
    const json = new File([files['project.json']], 'project.json', {type: 'application/json'});
    const contentSha256 = await sha256PlanetBlob(json);
    if (before.assets && before.contentSha256 === contentSha256 && names.length === knownAssets.size &&
        names.every(sameAsset)) return before;

    const cover = await captureCover();
    const coverHash = await sha256PlanetBlob(cover);
    const session = await refreshPlanetSession();
    const uploaded = [];
    const assetObjectIds = [];
    let objectId;
    let committing = false;
    try {
        for (const name of names) {
            let id = sameAsset(name) && knownAssets.get(name).objectId;
            if (!id) {
                const asset = new File([files[name]], name, {type: 'application/octet-stream'});
                id = await uploadPlanetFile(session, asset, 'DRAFT_ASSET', hashes.get(name), '项目素材');
                uploaded.push(id);
            }
            assetObjectIds.push(id);
        }
        objectId = await uploadPlanetFile(session, json, 'DRAFT_JSON', contentSha256, '项目描述');
        uploaded.push(objectId);
        let stageCoverObjectId = null;
        if (coverHash !== before.stageCoverSha256) {
            stageCoverObjectId = await uploadPlanetFile(session, cover, 'WORK_COVER', coverHash, '舞台封面');
            uploaded.push(stageCoverObjectId);
        }
        const editorSessionToken = await getEditorSessionToken();
        committing = true;
        const saved = await authorizedRequest(session,
            `/projects/${encodeURIComponent(projectId)}/autosave`, {
                method: 'PUT',
                headers: {'X-Editor-Session-Token': editorSessionToken},
                body: JSON.stringify({
                    fileObjectId: objectId,
                    assetObjectIds,
                    stageCoverObjectId,
                    baseVersionId: before.baseVersionId,
                    contentSha256,
                    expectedRevision: before.revision
                })
            });
        rememberPlanetCloudState(projectId, saved);
        if (saved.replacedFileObjectId) {
            abortPlanetUpload(session, saved.replacedFileObjectId).catch(() => {});
        }
        if (saved.replacedStageCoverObjectId) {
            abortPlanetUpload(session, saved.replacedStageCoverObjectId).catch(() => {});
        }
        const retained = new Set(assetObjectIds);
        for (const previous of knownAssets.values()) {
            if (!retained.has(previous.objectId)) abortPlanetUpload(session, previous.objectId).catch(() => {});
        }
        return saved;
    } catch (error) {
        if (committing && (!error.status || error.status >= 500 || error.status === 409)) {
            const remote = await fetchPlanetAutosave(session, projectId).catch(() => null);
            if (remote && remote.fileObjectId === String(objectId) &&
                remote.contentSha256 === contentSha256) {
                rememberPlanetCloudState(projectId, remote);
                return remote;
            }
            if (error.status === 409) error.autosaveConflict = true;
        }
        await Promise.all(uploaded.map(id => abortPlanetUpload(session, id).catch(() => {})));
        throw error;
    }
};

let lastSaveStatus;
export const getPlanetAutosaveStatus = () => (lastSaveStatus && lastSaveStatus.path === window.location.pathname ?
    lastSaveStatus.detail : null);

export const emitPlanetAutosaveStatus = detail => {
    lastSaveStatus = {path: window.location.pathname, detail};
    window.dispatchEvent(new CustomEvent(PLANET_AUTOSAVE_STATUS_EVENT, {detail}));
};
