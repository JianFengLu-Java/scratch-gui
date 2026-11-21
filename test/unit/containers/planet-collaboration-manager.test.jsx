import ConnectedManager from '../../../src/containers/planet-collaboration-manager';
import {PlanetYjsCollaboration} from '../../../src/lib/planet-collaboration';

jest.mock('scratch-vm', () => class VM {});
jest.mock('../../../src/lib/planet-remote-costumes', () => ({applyRemoteCostumes: jest.fn()}));
jest.mock('../../../src/lib/planet-project-loader', () => ({isPlanetProjectRoute: () => true}));
jest.mock('../../../src/lib/planet-collaboration', () => ({
    collaborationEnabled: () => true,
    emitPlanetCollaborationStatus: jest.fn(),
    PlanetYjsCollaboration: jest.fn().mockImplementation(() => ({
        connect: jest.fn().mockResolvedValue(),
        destroy: jest.fn(),
        requestRoleLock: jest.fn()
    }))
}));

describe('collaboration connection retries', () => {
    let manager;

    beforeEach(() => {
        jest.useFakeTimers();
        jest.clearAllMocks();
        manager = new ConnectedManager.WrappedComponent({
            editingTargetKey: 'sprite:cat',
            editingTargetName: '小猫',
            isShowingProject: true,
            projectId: '8',
            vm: {}
        });
        manager.mounted = true;
    });

    afterEach(() => {
        manager.mounted = false;
        manager.disconnect();
        jest.clearAllTimers();
        jest.useRealTimers();
    });

    const connectAndDisconnect = async () => {
        manager.ensureConnection();
        await Promise.resolve();
        await Promise.resolve();
        manager.handleStatus({status: 'disconnected'});
    };

    test('editor updates respect the retry delay instead of repeatedly requesting edit access', async () => {
        await connectAndDisconnect();
        manager.componentDidUpdate(manager.props);
        manager.componentDidUpdate(manager.props);
        expect(PlanetYjsCollaboration).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(999);
        expect(PlanetYjsCollaboration).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(1);
        expect(PlanetYjsCollaboration).toHaveBeenCalledTimes(2);
    });

    test('changing project cancels the old retry and connects immediately', async () => {
        await connectAndDisconnect();
        const previous = manager.props;
        manager.props = {...previous, projectId: '9'};
        manager.componentDidUpdate(previous);
        expect(PlanetYjsCollaboration).toHaveBeenCalledTimes(2);
        expect(PlanetYjsCollaboration).toHaveBeenLastCalledWith(expect.objectContaining({projectId: '9'}));
        jest.advanceTimersByTime(1000);
        expect(PlanetYjsCollaboration).toHaveBeenCalledTimes(2);
    });
});
