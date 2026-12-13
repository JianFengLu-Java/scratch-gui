import {forestRoute, saveForestSnapshot} from '../../../src/lib/planet-forest-practice';
import {fetchWithPlanetSession} from '../../../src/lib/planet-session';
import {planetCloudState, rememberPlanetCloudState, uploadPlanetProjectFile} from '../../../src/lib/planet-cloud-autosave';

jest.mock('../../../src/lib/planet-session', () => ({
    refreshPlanetSession: async () => ({user: {id: '7'}}),
    fetchWithPlanetSession: jest.fn(),
    readPlanetEnvelope: result => result
}));
jest.mock('../../../src/lib/planet-cloud-autosave', () => ({
    planetCloudState: jest.fn(),
    rememberPlanetCloudState: jest.fn(),
    uploadPlanetProjectFile: jest.fn(),
    sha256PlanetBlob: async () => 'hash'
}));

const route = {projectId: '123412341234123412', stageId: '65'};
let vm;
beforeEach(() => {
    jest.clearAllMocks();
    vm = {
        saveProjectSb3: jest.fn(async () => new Blob(['current'])),
        loadProject: jest.fn()
    };
    planetCloudState.mockReturnValue({baseVersionId: '101'});
    uploadPlanetProjectFile.mockResolvedValue('407');
    fetchWithPlanetSession.mockResolvedValue({projectId: route.projectId, versionId: '102'});
});

test('only activates from a project editor carrying a valid stage ID', () => {
    const location = {pathname: `/create/${route.projectId}/editor`, search: '?forestStage=65'};
    expect(forestRoute(location)).toEqual(route);
    expect(forestRoute({...location, search: '?forestStage=65a'})).toBeNull();
    expect(forestRoute({...location, search: ''})).toBeNull();
    expect(forestRoute({...location, pathname: '/create/63/embed'})).toBeNull();
});

test('saves the live VM as a version of the active project before checking', async () => {
    expect(await saveForestSnapshot(route, vm)).toBe('102');
    expect(vm.saveProjectSb3).toHaveBeenCalledTimes(1);
    expect(vm.loadProject).not.toHaveBeenCalled();
    expect(uploadPlanetProjectFile.mock.calls[0][1].size).toBe(7);
    const [, path, options] = fetchWithPlanetSession.mock.calls[0];
    expect(path).toBe('/backend-api/academy/challenge-path/stages/65/practice/versions');
    expect(JSON.parse(options.body)).toEqual({projectId: route.projectId, baseVersionId: '101', fileObjectId: '407'});
    expect(rememberPlanetCloudState).toHaveBeenCalledWith(route.projectId, {baseVersionId: '102', revision: 0});
});

test('only updates the canvas on a successful local import', async () => {
    const imported = new ArrayBuffer(16);
    fetchWithPlanetSession.mockRejectedValueOnce(new Error('stale'));
    await expect(saveForestSnapshot(route, vm, imported)).rejects.toThrow('stale');
    expect(vm.loadProject).not.toHaveBeenCalled();
    expect(rememberPlanetCloudState).not.toHaveBeenCalled();
    await saveForestSnapshot(route, vm, imported);
    expect(vm.loadProject).toHaveBeenCalledWith(imported);
    expect(vm.saveProjectSb3).not.toHaveBeenCalled();
});

test('allows saving a new blank practice project without inventing a version', async () => {
    planetCloudState.mockReturnValueOnce({baseVersionId: null});
    await saveForestSnapshot(route, vm, undefined, true);
    expect(JSON.parse(fetchWithPlanetSession.mock.calls[0][2].body).baseVersionId).toBeNull();
});

test('does not upload during initialization or on invalid input', async () => {
    planetCloudState.mockReturnValueOnce({});
    await expect(saveForestSnapshot(route, vm)).rejects.toThrow('请等待项目加载完成');
    await expect(saveForestSnapshot(route, vm, new ArrayBuffer(0))).rejects.toThrow('20 MB');
    expect(uploadPlanetProjectFile).not.toHaveBeenCalled();
});
