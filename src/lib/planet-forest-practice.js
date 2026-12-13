import {fetchWithPlanetSession, refreshPlanetSession, readPlanetEnvelope} from './planet-session';
import {
    planetCloudState, rememberPlanetCloudState, uploadPlanetProjectFile, sha256PlanetBlob
} from './planet-cloud-autosave';

export const forestRoute = location => {
    const stageId = new URLSearchParams(location.search).get('forestStage');
    const match = /^\/create\/([1-9]\d{0,18})\/editor\/?$/.exec(location.pathname);
    if (!match || !stageId || !/^[1-9]\d{0,18}$/.test(stageId)) return null;
    return {projectId: match[1], stageId};
};

// The regular TW loader has already restored this project's latest draft.
// Serialize the live VM instead of checking an older autosave or a project selected by the child.
export const saveForestSnapshot = async (route, vm, imported, freePractice = false) => {
    const {projectId, stageId} = route;
    const {baseVersionId} = planetCloudState(projectId);
    if (!baseVersionId && !freePractice) throw new Error('请等待项目加载完成');
    if (imported && !(imported instanceof ArrayBuffer)) throw new Error('请选择 SB3 文件');
    const blob = imported || await vm.saveProjectSb3();
    const file = new File([blob], 'practice.sb3', {type: 'application/x.scratch.sb3'});
    if (!file.size || file.size > 20 * 1024 * 1024) throw new Error('项目文件须在 20 MB 以内');
    const session = await refreshPlanetSession();
    const fileObjectId = await uploadPlanetProjectFile(session, file, await sha256PlanetBlob(file));
    const endpoint = `/backend-api/academy/challenge-path/stages/${stageId}/practice/versions`;
    const saved = await fetchWithPlanetSession(session, endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({projectId, baseVersionId, fileObjectId})
    }).then(readPlanetEnvelope);
    if (saved.projectId !== projectId) throw new Error('练习项目已变化，请从关卡重新打开');
    rememberPlanetCloudState(projectId, {baseVersionId: saved.versionId, revision: 0});
    if (imported) await vm.loadProject(imported);
    return saved.versionId;
};
