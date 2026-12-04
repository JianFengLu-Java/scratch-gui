import {webcrypto} from 'crypto';
import {GameRooms} from '../../../src/lib/planet-game-rooms';
import {roomScope, roomSocketUrl} from '../../../src/lib/planet-room-transport';

class Socket {
    static OPEN = 1;
    static instances = [];
    constructor (url) {
        this.url = url;
        this.readyState = 1;
        this.bufferedAmount = 0;
        this.sent = [];
        Socket.instances.push(this);
    }
    send (value) {
        if (this.readyState !== Socket.OPEN) throw new Error('closed');
        this.sent.push(value);
    }
    close () { this.readyState = 3; }
    frame (data) { this.onmessage({data: JSON.stringify(data)}); }
    drop (code = 1006, reason = 'network lost') {
        this.readyState = 3;
        this.onclose({code, reason});
    }
    commands (op) { return this.sent.map(value => JSON.parse(value)).filter(frame => frame.op === op); }
}
const server = {id: '一区', name: '一区', title: '游戏区', description: '', maxRooms: 16, roomCount: 1, connections: 2};
const players = [
    {sessionId: 'me', player: 1, name: '我', extra: 'red', state: {x: 1}},
    {sessionId: 'other', player: 2, name: '伙伴', extra: 'blue', state: {x: 2}}
];
const snapshot = (extra = {}) => ({type: 'snapshot', revision: 1, server, rooms: [], inRoom: true,
    code: '12345678', player: 1, count: 2, host: 1, sessionId: 'me', players,
    variables: {board: 'saved'}, isOwner: true, resumeToken: 'private-token', ...extra});
const lobby = (socket, extra = {}) => socket.frame({type: 'server', name: '一区', server, rooms: [],
    resumeToken: 'private-token', isOwner: true, ...extra});
const lastSocket = () => Socket.instances[Socket.instances.length - 1];
const fixture = (joined = true) => {
    const events = new Map();
    const runtime = {on: (name, handler) => events.set(name, handler), startHats: jest.fn(() => []),
        isActiveThread: () => false};
    const rooms = new GameRooms(runtime);
    rooms.openServer({NAME: '一区'});
    const socket = lastSocket();
    lobby(socket);
    if (joined) socket.frame({...snapshot(), type: 'joined', structured: true});
    const hats = opcode => runtime.startHats.mock.calls.filter(([name]) => name === `planetrooms_${opcode}`).length;
    return {rooms, socket, runtime, hats, events};
};
const tick = async ms => { jest.advanceTimersByTime(ms); await Promise.resolve(); await Promise.resolve(); };

beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
    Socket.instances = [];
    global.WebSocket = Socket;
    global.window = {location: {href: 'https://example.com/create/12/editor'}, crypto: webcrypto};
});
afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
    delete global.window;
    delete global.WebSocket;
});

test.each(['', '/editor', '/fullscreen', '/embed', '/embed/'])(
    'isolates the numeric project route /create/12%s', suffix => {
        expect(roomScope(`https://example.com/create/12${suffix}`)).toBe('project-12');
    }
);

test('keeps work precedence and independently scopes assignment bridges without changing generic previews', () => {
    expect(roomScope('https://example.com/create/12/embed?achievementWork=9&achievementVersion=1')).toBe('work-9');
    expect(roomScope('https://example.com/create/embed.html?achievementWork=9&achievementVersion=2')).toBe('work-9');
    expect(roomScope('https://example.com/create/editor.html?assignment=1&channel=alpha-123')).toBe('assignment-alpha-123');
    expect(roomScope('https://example.com/create/editor.html?assignment=1&channel=beta-123')).toBe('assignment-beta-123');
    expect(roomScope('https://example.com/create/editor.html?assignment=1')).toBeNull();
    expect(roomScope('https://example.com/create/editor.html')).toBe('preview');
    expect(() => roomSocketUrl({server: 'a'}, '', 'https://example.com/create/editor.html?assignment=1')).toThrow();
    const url = new URL(roomSocketUrl({server: '一区', connectNonce: 'secret'}, 'token',
        'http://localhost:3000/create/12/embed#project'));
    expect(url.origin).toBe('ws://localhost:8080');
    expect(url.pathname).toBe('/api/v1/ws/game-servers/project-12/%E4%B8%80%E5%8C%BA');
    expect(url.searchParams.get('resumeToken')).toBe('token');
    expect(url.searchParams.get('connectNonce')).toBe('secret');
    expect(url.hash).toBe('');
});

test('keeps old block opcodes and adds explicit CRUD/owner/recovery blocks whose reporters do not fetch', () => {
    const {rooms, socket} = fixture();
    const opcodes = rooms.getInfo().blocks.filter(block => block.opcode).map(block => block.opcode);
    for (const opcode of ['openServer', 'create', 'join', 'leave', 'createMatch', 'autoMatch', 'setLock',
        'createServer', 'enterServer', 'refreshServers', 'serverCount', 'listedServerField', 'refreshServerInfo',
        'currentServerField', 'setServerField', 'deleteServer', 'isServerOwner', 'refreshRooms',
        'queryRoom', 'queriedRoomField', 'setRoomField', 'deleteRoom', 'connectionRestored']) {
        expect(opcodes).toContain(opcode);
        if (opcode !== 'connectionRestored') expect(typeof rooms[opcode]).toBe('function');
    }
    const before = socket.sent.length;
    expect(rooms.currentServerField({FIELD: '标题'})).toBe('游戏区');
    expect(rooms.isServerOwner()).toBe(true);
    for (let i = 0; i < 100; i++) rooms.currentServerField({FIELD: '游戏室数量'});
    expect(socket.sent).toHaveLength(before);
    expect(rooms.getInfo().blocks.find(block => block.opcode === 'openServer').hideFromPalette).toBe(true);
    expect(rooms.getInfo().blocks.find(block => block.opcode === 'enterServer').hideFromPalette).not.toBe(true);
    expect(rooms.getInfo().blocks.find(block => block.opcode === 'createServer').hideFromPalette).not.toBe(true);
});

test('uses a high-entropy nonce for an explicit creation and reuses it after losing the initial token frame', async () => {
    const {rooms} = fixture(false);
    const pending = rooms.createServer({NAME: 'new-server'});
    const first = lastSocket();
    const url = new URL(first.url);
    expect(url.searchParams.get('mode')).toBe('create');
    expect(url.searchParams.get('connectNonce')).toMatch(/^[a-f0-9]{48}$/);
    first.drop();
    await tick(500);
    const second = lastSocket();
    const retried = new URL(second.url);
    expect(retried.searchParams.get('connectNonce')).toBe(url.searchParams.get('connectNonce'));
    expect(retried.searchParams.get('mode')).toBe('create');
    lobby(second, {name: 'new-server', server: {...server, id: 'new-server'}});
    await expect(pending).resolves.toMatchObject({ok: true});
    second.drop();
    await tick(500);
    const restored = new URL(lastSocket().url);
    expect(restored.searchParams.get('resumeToken')).toBe('private-token');
    expect(restored.searchParams.has('mode')).toBe(false); // Resume, rather than issue another explicit creation.
    expect(restored.searchParams.get('connectNonce')).toBe(url.searchParams.get('connectNonce'));
});

test('an explicit enter never creates a missing server or falls back after a terminal not-found response', async () => {
    const {rooms} = fixture(false);
    const entered = rooms.enterServer({NAME: 'missing'});
    const enterSocket = lastSocket();
    expect(new URL(enterSocket.url).searchParams.get('mode')).toBe('join');
    enterSocket.frame({type: 'error', code: 'SERVER_NOT_FOUND', reason: '服务器不存在', retryable: false});
    await expect(entered).resolves.toMatchObject({ok: false, reason: '服务器不存在'});
    await tick(60000);
    expect(Socket.instances).toHaveLength(2);
    expect(rooms.status()).toBe('服务器不存在');

    const created = rooms.createServer({NAME: 'missing'});
    const createSocket = lastSocket();
    expect(new URL(createSocket.url).searchParams.get('mode')).toBe('create');
    createSocket.frame({type: 'error', code: 'SERVER_EXISTS', reason: '服务器已存在', retryable: false});
    await expect(created).resolves.toMatchObject({ok: false, reason: '服务器已存在'});
    await tick(60000);
    expect(Socket.instances).toHaveLength(3);
    expect(Socket.instances.slice(1).map(socket => new URL(socket.url).searchParams.get('mode')))
        .toEqual(['join', 'create']);
});

test('manual owner entry and its automatic recovery retain join mode even with a resume token', async () => {
    const {rooms, socket} = fixture(false);
    rooms.disconnect();
    expect(socket.commands('disconnect')).toHaveLength(1);
    const entered = rooms.enterServer({NAME: '一区'});
    const manual = lastSocket();
    const manualUrl = new URL(manual.url);
    expect(manualUrl.searchParams.get('mode')).toBe('join');
    expect(manualUrl.searchParams.get('resumeToken')).toBe('private-token');
    lobby(manual, {resumed: true});
    await expect(entered).resolves.toMatchObject({ok: true});
    manual.drop();
    await tick(500);
    const automatic = lastSocket();
    const restoredUrl = new URL(automatic.url);
    expect(restoredUrl.searchParams.get('mode')).toBe('join');
    expect(restoredUrl.searchParams.get('resumeToken')).toBe('private-token');
    expect(restoredUrl.searchParams.get('connectNonce')).toBe(manualUrl.searchParams.get('connectNonce'));
    automatic.frame(snapshot({inRoom: false, resumed: true, revision: 2}));
    expect(rooms.status()).toBe('已进入大厅');
    expect(rooms.isServerOwner()).toBe(true);
});

test('reconnects with the same identity, restores snapshots and latest local state without replaying joins', async () => {
    const {rooms, socket, hats} = fixture();
    rooms.syncPose({X: 10, Y: 20, D: 90});
    await tick(100);
    expect(socket.commands('state')[0].values).toEqual({x: 10, y: 20, 方向: 90});
    socket.drop();
    expect(rooms.status()).toBe('重连中');
    expect(rooms.mySession()).toBe('me');
    expect(rooms.roomVariable({KEY: 'board'})).toBe('saved');
    expect(hats('connectionLost')).toBe(1);
    rooms.syncPose({X: 50, Y: 60, D: 100});
    await tick(500);
    const replacement = lastSocket();
    expect(new URL(replacement.url).searchParams.get('resumeToken')).toBe('private-token');
    expect(new URL(replacement.url).searchParams.get('connectNonce'))
        .toBe(new URL(socket.url).searchParams.get('connectNonce'));
    lobby(replacement, {resumed: true});
    expect(rooms.transport.ready).toBe(false); // Wait for the authoritative room snapshot.
    replacement.frame(snapshot({resumed: true, revision: 2, variables: {board: 'restored'}}));
    expect(rooms.status()).toBe('已加入房间');
    expect(rooms.player()).toBe(1);
    expect(rooms.mySession()).toBe('me');
    expect(rooms.roomVariable({KEY: 'board'})).toBe('restored');
    expect(hats('playerJoined')).toBe(1);
    expect(hats('connectionRestored')).toBe(1);
    await tick(100);
    expect(replacement.commands('state')[0].values).toEqual({x: 50, y: 60, 方向: 100});
    replacement.frame(snapshot({resumed: true, revision: 2, variables: {board: 'restored'}}));
    expect(hats('playerJoined')).toBe(1);
    expect(hats('connectionRestored')).toBe(1);
    // The server retains resumed=true for this connection's later heartbeats.
    replacement.frame(snapshot({resumed: true, revision: 3, variables: {board: 'later change'}}));
    expect(hats('variableChanged')).toBe(1);
});

test('detects a silent half-open connection with heartbeat deadlines, while pong keeps a healthy socket', async () => {
    const {rooms, socket} = fixture();
    await tick(10000);
    expect(socket.commands('ping')).toHaveLength(1);
    socket.frame({type: 'pong', revision: 1});
    await tick(10000);
    expect(socket.commands('ping')).toHaveLength(2);
    await tick(15000);
    expect(rooms.status()).toBe('重连中');
    expect(rooms.socket).toBeNull();
    await tick(500);
    expect(Socket.instances).toHaveLength(2);
});

test('periodic snapshots repair missed state/profile/variables and discard an older revision', () => {
    const {rooms, socket, hats} = fixture();
    socket.frame(snapshot({revision: 5, players: [players[0], {...players[1], name: '新名称', state: {x: 99}}],
        variables: {board: 'new'}}));
    expect(rooms.latestState({SESSION: 'other', KEY: 'x'})).toBe(99);
    expect(rooms.playerField({SESSION: 'other', FIELD: '名称'})).toBe('新名称');
    expect(rooms.roomVariable({KEY: 'board'})).toBe('new');
    expect(hats('playerChanged')).toBe(1);
    expect(hats('variableChanged')).toBe(1);
    expect(hats('playerJoined')).toBe(1);
    socket.frame(snapshot({revision: 4}));
    expect(rooms.latestState({SESSION: 'other', KEY: 'x'})).toBe(99);
    socket.frame({type: 'state', revision: 7, sessionId: 'other', values: {x: 120}});
    socket.frame(snapshot({revision: 6}));
    expect(rooms.latestState({SESSION: 'other', KEY: 'x'})).toBe(120);
    socket.frame(snapshot({revision: 8, inRoom: false, players: [], variables: {}}));
    expect(rooms.code()).toBe('');
    expect(rooms.status()).toBe('已进入大厅');
});

test('waits for the matching ACK, ignores legacy updates and safely repeats an unacknowledged command', async () => {
    const {rooms, socket} = fixture(false);
    const operation = rooms.setServerField({FIELD: '标题', VALUE: '新标题'});
    const frame = socket.commands('updateServer')[0];
    expect(frame).toMatchObject({title: '新标题', requestId: expect.any(String)});
    socket.frame({type: 'updated'});
    socket.frame({type: 'error', reason: 'unrelated update'});
    expect(rooms.transport.pending.size).toBe(1);
    socket.frame({type: 'ack', requestId: 'wrong', ok: true});
    expect(rooms.transport.pending.size).toBe(1);
    socket.drop();
    await tick(500);
    const replacement = lastSocket();
    replacement.frame(snapshot({inRoom: false, resumed: true, revision: 2}));
    expect(replacement.commands('updateServer')).toEqual([frame]);
    replacement.frame({type: 'ack', requestId: frame.requestId, ok: true, result: {server: {...server, title: '新标题'}}});
    await operation;
    expect(rooms.currentServerField({FIELD: '标题'})).toBe('新标题');
    expect(rooms.transport.pending.size).toBe(0);
    socket.frame({type: 'ack', requestId: frame.requestId, ok: false, reason: 'late old socket'});
    expect(rooms.status()).toBe('已进入大厅');
});

test('correlates denial ACKs without disconnecting or retrying a policy-rejected operation', async () => {
    const {rooms, socket} = fixture(false);
    const operation = rooms.deleteServer();
    const frame = socket.commands('deleteServer')[0];
    socket.frame({type: 'error', requestId: frame.requestId, reason: 'not owner', retryable: false});
    expect(rooms.transport.pending.size).toBe(1);
    socket.frame({type: 'ack', requestId: frame.requestId, ok: false, reason: 'not owner'});
    await operation;
    expect(rooms.status()).toBe('not owner');
    expect(rooms.transport.ready).toBe(true);
    expect(rooms.transport.pending.size).toBe(0);
});

test('retains a retryable unavailable ACK and replays the same request ID after recovery', async () => {
    const {rooms, socket} = fixture(false);
    const operation = rooms.setServerField({FIELD: '标题', VALUE: '只提交一次'});
    const frame = socket.commands('updateServer')[0];
    let settled = false;
    operation.then(() => { settled = true; });
    socket.frame({type: 'ack', requestId: frame.requestId, ok: false, code: 'GAME_UNAVAILABLE',
        reason: 'service unavailable', retryable: true});
    await tick(0);
    expect(settled).toBe(false);
    expect(rooms.transport.pending.size).toBe(1);
    expect(rooms.status()).toBe('重连中');
    socket.frame({type: 'error', code: 'GAME_UNAVAILABLE', reason: 'late old error', retryable: true});
    await tick(500);
    const replacement = lastSocket();
    replacement.frame(snapshot({inRoom: false, resumed: true, revision: 2}));
    expect(replacement.commands('updateServer')).toEqual([frame]);
    replacement.frame({type: 'ack', requestId: frame.requestId, ok: true,
        result: {server: {...server, title: '只提交一次'}}});
    await operation;
    expect(settled).toBe(true);
    expect(rooms.transport.pending.size).toBe(0);
    expect(rooms.currentServerField({FIELD: '标题'})).toBe('只提交一次');
});

test.each(['RESUME_EXPIRED', 'RESUME_INVALID', 'SERVER_DELETED'])(
    'stops reconnecting and forgets an invalid owner capability after %s', async code => {
        const {rooms, socket} = fixture();
        rooms.disconnect();
        rooms.openServer({NAME: '一区'});
        const resumed = lastSocket();
        expect(new URL(resumed.url).searchParams.get('resumeToken')).toBe('private-token');
        resumed.frame({type: 'error', code, reason: code, retryable: false});
        await tick(60000);
        expect(Socket.instances).toHaveLength(2);
        expect(rooms.mySession()).toBe('');
        rooms.openServer({NAME: '一区'});
        expect(new URL(lastSocket().url).searchParams.has('resumeToken')).toBe(false);
        expect(socket.commands('disconnect')).toHaveLength(1);
    }
);

test.each(['RATE_LIMITED', 'SESSION_REPLACED'])(
    'stops automatic reconnect on %s while retaining the still-valid owner capability', async code => {
        const {rooms, socket} = fixture();
        if (code === 'SESSION_REPLACED') socket.frame({type: 'error', code, reason: code, retryable: false});
        else socket.drop(1008, code);
        await tick(60000);
        expect(Socket.instances).toHaveLength(1);
        rooms.openServer({NAME: '一区'});
        expect(new URL(lastSocket().url).searchParams.get('resumeToken')).toBe('private-token');
    }
);

test('releases seats on stop/switch, only explicitly reuses owner tokens, and keeps explicit create conflicts', () => {
    const {rooms, socket, events} = fixture();
    events.get('PROJECT_STOP_ALL')();
    expect(socket.commands('disconnect')).toHaveLength(1);
    expect(rooms.status()).toBe('未连接');
    expect(jest.getTimerCount()).toBe(0);
    rooms.openServer({NAME: '一区'});
    const opened = lastSocket();
    expect(new URL(opened.url).searchParams.get('resumeToken')).toBe('private-token');
    lobby(opened);
    rooms.openServer({NAME: '二区'});
    expect(opened.commands('disconnect')).toHaveLength(1);
    expect(new URL(lastSocket().url).searchParams.has('resumeToken')).toBe(false);
    rooms.createServer({NAME: '一区'});
    expect(new URL(lastSocket().url).searchParams.get('mode')).toBe('create');
    expect(new URL(lastSocket().url).searchParams.has('resumeToken')).toBe(false);
});

test('does not automatically reconnect after an explicit leave, including a leave during backoff', async () => {
    const {rooms, socket} = fixture();
    const operation = rooms.leave();
    expect(socket.commands('leave')).toHaveLength(1);
    socket.drop();
    await operation;
    await tick(60000);
    expect(Socket.instances).toHaveLength(1);
    expect(rooms.code()).toBe('');
    rooms.openServer({NAME: '一区'});
    const again = lastSocket();
    lobby(again);
    again.drop();
    rooms.leave();
    await tick(60000);
    expect(Socket.instances).toHaveLength(2);
    expect(rooms.status()).toBe('未连接');
});

test('settles pending operations on manual disconnect and cannot let an old response change a new target', async () => {
    const {rooms, socket} = fixture(false);
    const operation = rooms.refreshServerInfo();
    const oldId = socket.commands('serverInfo')[0].requestId;
    rooms.openServer({NAME: 'other'});
    const next = lastSocket();
    lobby(next, {name: 'other', server: {...server, id: 'other'}});
    socket.frame({type: 'ack', requestId: oldId, ok: true, result: {server: {...server, title: 'old'}}});
    await operation;
    expect(rooms.serverId()).toBe('other');
    expect(rooms.currentServerField({FIELD: '标题'})).toBe('游戏区');
    expect(rooms.status()).toBe('已进入大厅');
    expect(rooms.transport.pending.size).toBe(0);
});

test('ignores malformed JSON and invalid payload shapes without partially destroying a healthy room', () => {
    const {rooms, socket} = fixture();
    expect(() => socket.onmessage({data: 'not-json'})).not.toThrow();
    expect(() => socket.onmessage({data: JSON.stringify(null)})).not.toThrow();
    socket.frame(snapshot({players: [{sessionId: 'bad'}], variables: null}));
    socket.frame({type: 'count', players: 'invalid', count: 99});
    socket.frame({type: 'profile', member: null});
    socket.frame({type: 'state', sessionId: 'other', values: null});
    expect(rooms.code()).toBe('12345678');
    expect(rooms.count()).toBe(2);
    expect(rooms.mySession()).toBe('me');
    expect(rooms.roomVariable({KEY: 'board'})).toBe('saved');
    socket.frame(snapshot({revision: 2}));
    expect(rooms.status()).toBe('已加入房间');
});

test('exposes cached CRUD results and validates editable fields before sending', async () => {
    const {rooms, socket} = fixture();
    const perform = async (promise, op, result) => {
        const frames = socket.commands(op);
        socket.frame({type: 'ack', requestId: frames[frames.length - 1].requestId, ok: true, result});
        await promise;
    };
    await perform(rooms.refreshServers(), 'listServers', {servers: [server]});
    expect(rooms.serverCount()).toBe(1);
    expect(rooms.listedServerField({INDEX: 1, FIELD: '服务器 ID'})).toBe('一区');
    const room = {code: '12345678', title: '棋局', capacity: 4, locked: false, count: 2, host: 1};
    await perform(rooms.refreshRooms(), 'listRooms', {rooms: [room]});
    await perform(rooms.queryRoom({CODE: '12345678'}), 'getRoom', {room});
    expect(rooms.queriedRoomField({FIELD: '标题'})).toBe('棋局');
    expect(rooms.roomField({INDEX: 1, FIELD: '人数上限'})).toBe(4);
    await perform(rooms.setRoomField({CODE: '', FIELD: '锁定状态', VALUE: '1'}), 'updateRoom',
        {room: {...room, locked: true}});
    expect(socket.commands('updateRoom')[0]).toMatchObject({code: '12345678', locked: true});
    expect(rooms.queriedRoomField({FIELD: '锁定状态'})).toBe(true);
    const sent = socket.sent.length;
    rooms.setRoomField({CODE: '', FIELD: '人数上限', VALUE: 9});
    rooms.setServerField({FIELD: '游戏室上限', VALUE: 1.5});
    rooms.setServerField({FIELD: '服务器 ID', VALUE: 'not editable'});
    rooms.setRoomField({CODE: '', FIELD: '__proto__', VALUE: 'not editable'});
    expect(socket.sent).toHaveLength(sent);
    await perform(rooms.deleteRoom({CODE: ''}), 'deleteRoom', {deleted: true});
    expect(rooms.code()).toBe('');
    expect(rooms.totalRooms()).toBe(0);
});

test('new room terminology and saved legacy server-property values resolve to the same counters and updates', async () => {
    const {rooms, socket} = fixture(false);
    for (const label of ['房间上限', '游戏室上限']) {
        expect(rooms.currentServerField({FIELD: label})).toBe(16);
    }
    for (const label of ['房间数量', '游戏室数量']) {
        expect(rooms.currentServerField({FIELD: label})).toBe(1);
    }
    for (const [label, maxRooms] of [['房间上限', 24], ['游戏室上限', 32]]) {
        const operation = rooms.setServerField({FIELD: label, VALUE: maxRooms});
        const frames = socket.commands('updateServer');
        const frame = frames[frames.length - 1];
        expect(frame).toMatchObject({maxRooms});
        socket.frame({type: 'ack', requestId: frame.requestId, ok: true,
            result: {server: {...server, maxRooms}}});
        await operation;
        expect(rooms.currentServerField({FIELD: '房间上限'})).toBe(maxRooms);
        expect(rooms.currentServerField({FIELD: '游戏室上限'})).toBe(maxRooms);
    }
    const listing = rooms.refreshServers();
    const frame = socket.commands('listServers')[0];
    socket.frame({type: 'ack', requestId: frame.requestId, ok: true, result: {servers: [server]}});
    await listing;
    expect(rooms.listedServerField({INDEX: 1, FIELD: '房间上限'})).toBe(16);
    expect(rooms.listedServerField({INDEX: 1, FIELD: '房间数量'})).toBe(1);
    rooms.setServerField({FIELD: '不存在的属性', VALUE: 'x'});
    expect(rooms.status()).not.toContain('游戏室');
});

test('does not announce an early pubsub count before the joined snapshot and keeps direct-room compatibility', () => {
    const {rooms, socket, hats} = fixture(false);
    socket.frame({type: 'count', revision: 2, count: 2, host: 1, players, room: {code: '12345678'}});
    expect(hats('playerJoined')).toBe(0);
    socket.frame({...snapshot(), type: 'joined', structured: true});
    expect(hats('playerJoined')).toBe(1);
    rooms.create(); // Existing server semantics remain an 8-player room command.
    expect(socket.commands('create')[0]).toMatchObject({capacity: 8});
    rooms.disconnect();
    rooms.create();
    const direct = lastSocket();
    expect(new URL(direct.url).pathname).toBe('/api/v1/ws/game-rooms/project-12/new');
    expect(new URL(direct.url).searchParams.get('protocol')).toBe('2');
    direct.frame({...snapshot({server: {...server, id: '@direct'}, isOwner: false}), type: 'joined', structured: true});
    expect(rooms.serverId()).toBe('');
    expect(rooms.code()).toBe('12345678');
    rooms.leave();
    expect(direct.commands('disconnect')).toHaveLength(1);
    expect(direct.commands('leave')).toHaveLength(0);
    expect(rooms.status()).toBe('未连接');
});

test('deleting a server clears its cached owner token before an explicit future create-or-enter', async () => {
    const {rooms, socket} = fixture(false);
    const operation = rooms.deleteServer();
    const request = socket.commands('deleteServer')[0];
    socket.frame({type: 'ack', requestId: request.requestId, ok: true, result: {deleted: true}});
    await operation;
    expect(rooms.status()).toBe('服务器已删除');
    expect(rooms.transport.ownerTokens.size).toBe(0);
    rooms.openServer({NAME: '一区'});
    expect(new URL(lastSocket().url).searchParams.has('resumeToken')).toBe(false);
});

test('binds reconnects and cached owner capabilities to the scope chosen when the connection opened', async () => {
    const {rooms, socket} = fixture();
    window.location.href = 'https://example.com/create/99/embed';
    socket.drop();
    await tick(500);
    const replacement = lastSocket();
    expect(new URL(replacement.url).pathname).toContain('/project-12/');
    replacement.frame(snapshot({resumed: true}));
    rooms.disconnect();
    rooms.openServer({NAME: '一区'});
    const next = new URL(lastSocket().url);
    expect(next.pathname).toContain('/project-99/');
    expect(next.searchParams.has('resumeToken')).toBe(false);
});
