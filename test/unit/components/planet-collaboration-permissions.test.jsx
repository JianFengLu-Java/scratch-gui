import React from 'react';
import {shallow} from 'enzyme';
import TestRenderer, {act} from 'react-test-renderer';

import {Avatar, PlanetCollaborationPermissions} from '../../../src/components/editor-dock/planet-collaboration-permissions';
import {PLANET_COLLABORATION_PERMISSION_EVENT} from '../../../src/lib/planet-collaboration';
import {
    fetchPlanetCollaborationPermissions,
    savePlanetCollaborationPermissions
} from '../../../src/lib/planet-collaboration-permissions';

jest.mock('react-dom', () => ({...jest.requireActual('react-dom'), createPortal: children => children}));
jest.mock('../../../src/components/editor-dock/dock-panel', () => 'DockPanel');
jest.mock('../../../src/lib/planet-collaboration-permissions');

describe('PlanetCollaborationPermissions avatar', () => {
    test('falls back to the member initial when the image cannot load', () => {
        const wrapper = shallow(
            <Avatar
                member={{
                    avatarUrl: '/api/v1/files/88',
                    nickname: '陆剑峰'
                }}
            />
        );

        expect(wrapper.find('img').prop('src')).toBe('/backend-api/files/88');
        wrapper.find('img').simulate('error');

        expect(wrapper.find('img')).toHaveLength(0);
        expect(wrapper.text()).toBe('陆');
    });
});

describe('PlanetCollaborationPermissions requests', () => {
    const permissions = {
        members: [{id: '1', nickname: '房主', role: 'OWNER'}],
        viewerUserId: '1',
        canManage: true,
        mode: 'FREE',
        restrictions: []
    };
    let renderer;
    let listeners;
    let previousGlobals;
    const deferred = () => {
        let resolve;
        const promise = new Promise(done => {
            resolve = done;
        });
        return {promise, resolve};
    };

    beforeEach(() => {
        listeners = new Map();
        previousGlobals = [global.window, global.document, global.CustomEvent];
        global.window = {
            addEventListener: (type, handler) => listeners.set(type, handler),
            removeEventListener: type => listeners.delete(type),
            dispatchEvent: event => {
                if (listeners.has(event.type)) listeners.get(event.type)(event);
            }
        };
        global.document = {body: {}};
        global.CustomEvent = class CustomEvent {
            constructor (type, {detail}) {
                this.type = type;
                this.detail = detail;
            }
        };
        fetchPlanetCollaborationPermissions.mockReset().mockResolvedValue(permissions);
        savePlanetCollaborationPermissions.mockReset();
        act(() => {
            renderer = TestRenderer.create(<PlanetCollaborationPermissions projectId="11" targets={[]} />);
        });
    });

    afterEach(() => {
        act(() => renderer.unmount());
        [global.window, global.document, global.CustomEvent] = previousGlobals;
    });

    const permissionChanged = (projectId = '11') => window.dispatchEvent({
        type: PLANET_COLLABORATION_PERMISSION_EVENT,
        detail: {type: 'collaboration-permissions-updated', projectId}
    });
    const open = () => act(async () => window.PlanetCollaborationPermissions.open());
    const close = () => act(() => window.PlanetCollaborationPermissions.close());
    const modeSwitch = () => renderer.root.findByProps({'aria-label': '房主分配'});
    const saveButton = () => renderer.root.findAllByType('button')
        .find(button => Array.isArray(button.props.children) && button.props.children.includes('保存权限'));

    test('ignores updates while closed and combines bursts into one follow-up read for the same project', async () => {
        const read = deferred();
        fetchPlanetCollaborationPermissions.mockReturnValueOnce(read.promise);
        permissionChanged();
        expect(fetchPlanetCollaborationPermissions).not.toHaveBeenCalled();

        await open();
        act(() => {
            permissionChanged('22');
            permissionChanged();
            permissionChanged();
        });
        expect(fetchPlanetCollaborationPermissions).toHaveBeenCalledTimes(1);
        await act(async () => read.resolve(permissions));
        expect(fetchPlanetCollaborationPermissions).toHaveBeenCalledTimes(2);
        close();
        permissionChanged();
        expect(fetchPlanetCollaborationPermissions).toHaveBeenCalledTimes(2);
    });

    test('cancels a read on close and ignores its late result after reopening', async () => {
        const first = deferred();
        fetchPlanetCollaborationPermissions.mockReturnValueOnce(first.promise);
        await open();
        const signal = fetchPlanetCollaborationPermissions.mock.calls[0][1];
        close();
        expect(signal.aborted).toBe(true);

        await open();
        await act(async () => first.resolve({...permissions, mode: 'ASSIGNED'}));
        expect(modeSwitch().props['aria-checked']).toBe(false);
    });

    test('keeps an unsaved draft and combines updates arriving during save', async () => {
        await open();
        act(() => modeSwitch().props.onClick());
        await act(async () => permissionChanged());
        expect(modeSwitch().props['aria-checked']).toBe(true);
        expect(fetchPlanetCollaborationPermissions).toHaveBeenCalledTimes(2);

        const write = deferred();
        savePlanetCollaborationPermissions.mockReturnValueOnce(write.promise);
        act(() => {
            saveButton().props.onClick();
            permissionChanged();
            permissionChanged();
        });
        expect(modeSwitch().props.disabled).toBe(true);
        expect(fetchPlanetCollaborationPermissions).toHaveBeenCalledTimes(2);
        expect(savePlanetCollaborationPermissions.mock.calls[0][1].mode).toBe('ASSIGNED');
        await act(async () => write.resolve({...permissions, mode: 'ASSIGNED'}));
        expect(fetchPlanetCollaborationPermissions).toHaveBeenCalledTimes(3);
    });
});
