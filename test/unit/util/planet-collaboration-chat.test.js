import {
    getPlanetCollaborationChatState,
    getPlanetCollaborationPresence,
    getPlanetCollaborationVoiceState,
    PlanetYjsCollaboration
} from '../../../src/lib/planet-collaboration';

describe('planet collaboration chat state', () => {
    let collaboration;

    beforeEach(() => {
        global.CustomEvent = class CustomEvent {
            constructor (type, options) {
                this.type = type;
                this.detail = options && options.detail;
            }
        };
        global.window = {
            addEventListener: jest.fn(),
            dispatchEvent: jest.fn(),
            removeEventListener: jest.fn()
        };
        collaboration = new PlanetYjsCollaboration({
            onRemoteProject: jest.fn(),
            onStatus: jest.fn(),
            projectId: '8',
            serializeProject: jest.fn()
        });
    });

    afterEach(() => {
        collaboration.destroy();
        delete global.CustomEvent;
        delete global.window;
    });

    test('keeps the current project roster through sync and clears it on departure or disconnect', async () => {
        collaboration.sessionId = 'ours';
        const receive = participants => collaboration.handleMessage({
            data: JSON.stringify({type: 'presence', participants, participantCount: participants.length})
        });
        await receive([{userId: '7', sessionId: 'ours'}, {userId: '9', avatarUrl: '/api/v1/files/88'}]);
        collaboration.status({status: 'connected'});
        expect(getPlanetCollaborationPresence('8').participants[1].avatarUrl).toBe('/backend-api/files/88');
        expect(getPlanetCollaborationPresence('9')).toBeNull();
        await receive([{userId: '7', sessionId: 'ours'}]);
        expect(getPlanetCollaborationPresence('8').participants).toHaveLength(1);
        collaboration.destroy();
        expect(getPlanetCollaborationPresence('8')).toBeNull();
    });

    test('keeps one role request pending and ignores replies for the previous sprite', async () => {
        global.WebSocket = {OPEN: 1};
        collaboration.socket = {readyState: 1, send: jest.fn(), close: jest.fn()};
        collaboration.sessionId = 'ours';
        const receive = data => collaboration.handleMessage({data: JSON.stringify(data)});
        try {
            collaboration.requestRoleLock('sprite:A', 'A');
            collaboration.requestRoleLock('sprite:A', 'A renamed');
            await receive({type: 'role-locks', locks: []});
            expect(collaboration.socket.send).toHaveBeenCalledTimes(1);
            collaboration.requestRoleLock('sprite:B', 'B');
            await receive({type: 'role-lock-denied', reason: 'NOT_ASSIGNED', targetId: 'sprite:B'});
            const count = collaboration.socket.send.mock.calls.length;
            await receive({type: 'role-lock-granted', lock: {targetId: 'sprite:A', sessionId: 'ours'}});
            await receive({type: 'role-locks', locks: []});
            expect(collaboration.roleLockGranted).toBe(false);
            expect(collaboration.socket.send).toHaveBeenCalledTimes(count);
            await receive({type: 'collaboration-permissions-updated'});
            expect(collaboration.socket.send).toHaveBeenCalledTimes(count + 1);
        } finally {
            collaboration.socket = null;
            delete global.WebSocket;
        }
    });

    test('keeps session and authoritative history for chat panels mounted later', async () => {
        await collaboration.handleMessage({
            data: JSON.stringify({type: 'session-ready', sessionId: 'session-1', userId: '7'})
        });
        await collaboration.handleMessage({
            data: JSON.stringify({
                type: 'chat-history',
                messages: [{
                    avatarUrl: '/api/v1/files/88',
                    messageId: 'message-1',
                    content: '一起调试吧'
                }]
            })
        });
        collaboration.status({status: 'connected'});

        const snapshot = getPlanetCollaborationChatState();
        expect(snapshot).toEqual({
            connected: true,
            hasMore: false,
            historyLoaded: false,
            messages: [{
                avatarUrl: '/backend-api/files/88',
                messageId: 'message-1',
                content: '一起调试吧'
            }],
            nextCursor: null,
            ownUserId: '7',
            projectId: '8'
        });

        snapshot.messages.push({messageId: 'local-mutation'});
        expect(getPlanetCollaborationChatState().messages).toHaveLength(1);
    });

    test('deduplicates live messages without discarding already loaded history', async () => {
        const history = Array.from({length: 50}, (unused, index) => ({
            messageId: `message-${index}`,
            content: String(index)
        }));
        await collaboration.handleMessage({
            data: JSON.stringify({type: 'chat-history', messages: history})
        });
        await collaboration.handleMessage({
            data: JSON.stringify({
                type: 'chat-message',
                message: {messageId: 'message-50', content: '50'}
            })
        });
        await collaboration.handleMessage({
            data: JSON.stringify({
                type: 'chat-message',
                message: {messageId: 'message-50', content: '50'}
            })
        });

        const messages = getPlanetCollaborationChatState().messages;
        expect(messages).toHaveLength(51);
        expect(messages[0].messageId).toBe('message-0');
        expect(messages[50].messageId).toBe('message-50');
    });

    test('normalizes voice participant avatars before publishing room state', async () => {
        await collaboration.handleMessage({
            data: JSON.stringify({type: 'session-ready', sessionId: 'session-1', userId: '7'})
        });
        await collaboration.handleMessage({
            data: JSON.stringify({
                active: true,
                participants: [{
                    avatarUrl: '/api/v1/files/99',
                    nickname: '协作者',
                    sessionId: 'session-1'
                }],
                type: 'voice-room'
            })
        });

        expect(getPlanetCollaborationVoiceState().participants[0].avatarUrl)
            .toBe('/backend-api/files/99');
    });

    test('invalidates appearance without adding or mutating chat messages', async () => {
        await collaboration.handleMessage({data: JSON.stringify({type: 'chat-history', messages: []})});
        const before = getPlanetCollaborationChatState().messages;
        for (const type of ['BUBBLE_APPEARANCE_CHANGED', 'BUBBLE_CATALOG_CHANGED']) {
            const data = {userId: '7', appearanceRevision: 3};
            await collaboration.handleMessage({data: JSON.stringify({type, data})});
            expect(window.dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({
                type: 'programming-planet:bubble-appearance-changed', detail: data
            }));
        }
        expect(getPlanetCollaborationChatState().messages).toEqual(before);
        window.dispatchEvent.mockClear();
        await collaboration.handleMessage({
            data: JSON.stringify({type: 'session-ready', sessionId: 'reconnected', userId: '7'})
        });
        expect(window.dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({
            type: 'programming-planet:bubble-appearance-changed'
        }));
    });
});
