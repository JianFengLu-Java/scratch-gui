import BlockType from 'scratch-vm/src/extension-support/block-type';
import ArgumentType from 'scratch-vm/src/extension-support/argument-type';

import {PlayerRealtimeState} from './planet-player-state';
import {ROOMS_EXTENSION_ID} from './planet-project-platform';

const roomUrl = (code, server) => {
    const url = new URL(window.location.href);
    const work = url.searchParams.get('achievementWork');
    const project = url.pathname.match(/^\/create\/(\d+)\/(?:editor|fullscreen)\/?$/);
    const scope = work && /^\d+$/.test(work) ? `work-${work}` : project ? `project-${project[1]}` : 'preview';
    if (url.protocol === 'http:' && ['3000', '5173', '5174'].includes(url.port)) url.port = '8080';
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.pathname = server ? `/api/v1/ws/game-servers/${scope}/${encodeURIComponent(server)}` :
        `/api/v1/ws/game-rooms/${scope}/${code}`;
    url.search = server ? '' : 'protocol=2';
    url.hash = '';
    return url.href;
};

export class GameRooms {
    constructor (runtime) {
        this.runtime = runtime;
        this.realtime = new PlayerRealtimeState(values => {
            if (this.socket?.readyState !== WebSocket.OPEN || this.socket.bufferedAmount > 65536) return false;
            this.socket.send(JSON.stringify({op: 'state', values}));
            return true;
        });
        this.eventContext = new WeakMap();
        this.eventThreads = new Map();
        runtime.on('BEFORE_EXECUTE', () => this.dispatchEvents());
        this.disconnect();
        runtime.on('PROJECT_STOP_ALL', () => this.disconnect());
        runtime.on('RUNTIME_DISPOSED', () => this.disconnect());
    }

    getInfo () {
        return {
            id: ROOMS_EXTENSION_ID,
            name: '多人联机',
            color1: '#246caa',
            // Saved SB3 files can still contain these menu shadow blocks.
            menus: {
                playerFields: {acceptReporters: true, items: ['会话 ID', '玩家编号', '名称', '自定义数据']},
                editableFields: {acceptReporters: true, items: ['名称', '自定义数据']},
                fields: {acceptReporters: true, items: ['房间号', '人数', '人数上限', '锁定状态']},
                access: {acceptReporters: true, items: ['锁定', '解锁']}
            },
            blocks: [
                {blockType: BlockType.LABEL, text: '服务器与大厅'},
                {opcode: 'openServer',
                    blockType: BlockType.COMMAND,
                    text: '创建或进入服务器 [NAME] 的大厅',
                    arguments: {NAME: {type: ArgumentType.STRING, defaultValue: ''}}},
                {opcode: 'serverId', blockType: BlockType.REPORTER, text: '当前服务器 ID'},
                {opcode: 'status', blockType: BlockType.REPORTER, text: '联机状态'},
                {opcode: 'directoryChanged',
                    blockType: BlockType.EVENT,
                    text: '当大厅下发游戏室列表',
                    isEdgeActivated: false},
                {opcode: 'totalRooms', blockType: BlockType.REPORTER, text: '大厅游戏室数量'},
                {opcode: 'roomField',
                    blockType: BlockType.REPORTER,
                    text: '第 [INDEX] 个游戏室的 [FIELD]',
                    arguments: {
                        INDEX: {type: ArgumentType.NUMBER, defaultValue: 1},
                        FIELD: {type: ArgumentType.STRING, defaultValue: '房间号'}
                    }},
                {opcode: 'disconnect', blockType: BlockType.COMMAND, text: '断开服务器连接'},
                {blockType: BlockType.LABEL, text: '建房与匹配'},
                {opcode: 'createMatch',
                    blockType: BlockType.COMMAND,
                    text: '在服务器创建 [MAX] 人游戏室',
                    arguments: {MAX: {type: ArgumentType.NUMBER, defaultValue: 2}}},
                {opcode: 'autoMatch',
                    blockType: BlockType.COMMAND,
                    text: '自动匹配 [MAX] 人游戏室',
                    arguments: {MAX: {type: ArgumentType.NUMBER, defaultValue: 2}}},
                {opcode: 'create', blockType: BlockType.COMMAND, text: '创建房间'},
                {opcode: 'join',
                    blockType: BlockType.COMMAND,
                    text: '加入房间 [CODE]',
                    arguments: {CODE: {type: ArgumentType.STRING, defaultValue: ''}}},
                {opcode: 'leave', blockType: BlockType.COMMAND, text: '离开房间'},
                {opcode: 'code', blockType: BlockType.REPORTER, text: '房间号'},
                {opcode: 'count', blockType: BlockType.REPORTER, text: '房间人数'},
                {opcode: 'hostPlayer', blockType: BlockType.REPORTER, text: '游戏室房主编号'},
                {opcode: 'setLock',
                    blockType: BlockType.COMMAND,
                    text: '将游戏室锁定状态设为 [ACCESS]',
                    arguments: {ACCESS: {type: ArgumentType.STRING, defaultValue: '1'}}},
                {blockType: BlockType.LABEL, text: '房间共享变量'},
                {opcode: 'isHost', blockType: BlockType.BOOLEAN, text: '我是房主？'},
                {opcode: 'setVariable',
                    blockType: BlockType.COMMAND,
                    text: '将房间变量 [KEY] 设为 [VALUE]',
                    arguments: {KEY: {type: ArgumentType.STRING}, VALUE: {type: ArgumentType.STRING}}},
                {opcode: 'roomVariable',
                    blockType: BlockType.REPORTER,
                    text: '房间变量 [KEY] 的值',
                    arguments: {KEY: {type: ArgumentType.STRING}}},
                {opcode: 'variableChanged', blockType: BlockType.EVENT, text: '当房间变量改变', isEdgeActivated: false},
                {opcode: 'changedKey', blockType: BlockType.REPORTER, text: '本次改变的变量名', disableMonitor: true},
                {opcode: 'changedValue', blockType: BlockType.REPORTER, text: '本次改变后的值', disableMonitor: true},
                {blockType: BlockType.LABEL, text: '玩家与会话'},
                {opcode: 'mySession', blockType: BlockType.REPORTER, text: '我的会话 ID'},
                {opcode: 'player', blockType: BlockType.REPORTER, text: '我的玩家编号'},
                {opcode: 'sessionAt',
                    blockType: BlockType.REPORTER,
                    text: '房间第 [INDEX] 位玩家的会话 ID',
                    arguments: {INDEX: {type: ArgumentType.NUMBER, defaultValue: 1}}},
                {opcode: 'playerField',
                    blockType: BlockType.REPORTER,
                    text: '会话 [SESSION] 的 [FIELD]',
                    arguments: {
                        SESSION: {type: ArgumentType.STRING},
                        FIELD: {type: ArgumentType.STRING, defaultValue: '名称'}
                    }},
                {opcode: 'setPlayerField',
                    blockType: BlockType.COMMAND,
                    text: '将我的 [FIELD] 设为 [VALUE]',
                    arguments: {
                        FIELD: {type: ArgumentType.STRING, defaultValue: '名称'},
                        VALUE: {type: ArgumentType.STRING, defaultValue: ''}
                    }},
                {blockType: BlockType.LABEL, text: '实时玩家状态'},
                {opcode: 'syncState',
                    blockType: BlockType.COMMAND,
                    text: '同步我的状态 [KEY] 为 [VALUE]',
                    arguments: {KEY: {type: ArgumentType.STRING}, VALUE: {type: ArgumentType.STRING}}},
                {opcode: 'syncPose',
                    blockType: BlockType.COMMAND,
                    text: '同步我的位置 x [X] y [Y] 方向 [D]',
                    arguments: {X: {type: ArgumentType.NUMBER},
                        Y: {type: ArgumentType.NUMBER},
                        D: {type: ArgumentType.NUMBER, defaultValue: 90}}},
                {opcode: 'latestState',
                    blockType: BlockType.REPORTER,
                    text: '会话 [SESSION] 的最新状态 [KEY]',
                    arguments: {SESSION: {type: ArgumentType.STRING}, KEY: {type: ArgumentType.STRING}}},
                {opcode: 'smoothState',
                    blockType: BlockType.REPORTER,
                    text: '会话 [SESSION] 的平滑状态 [KEY]',
                    arguments: {SESSION: {type: ArgumentType.STRING}, KEY: {type: ArgumentType.STRING}}},
                {blockType: BlockType.LABEL, text: '玩家事件'},
                {opcode: 'playerJoined', blockType: BlockType.EVENT, text: '当玩家加入游戏室', isEdgeActivated: false},
                {opcode: 'playerLeft', blockType: BlockType.EVENT, text: '当玩家离开游戏室', isEdgeActivated: false},
                {opcode: 'playerChanged', blockType: BlockType.EVENT, text: '当玩家资料更新', isEdgeActivated: false},
                {opcode: 'connectionLost', blockType: BlockType.EVENT, text: '当我的联机连接中断', isEdgeActivated: false},
                {opcode: 'eventField',
                    blockType: BlockType.REPORTER,
                    text: '本次事件玩家的 [FIELD]',
                    disableMonitor: true,
                    arguments: {FIELD: {type: ArgumentType.STRING, defaultValue: '会话 ID'}}},
                {blockType: BlockType.LABEL, text: '房间消息'},
                {opcode: 'sendSignal',
                    blockType: BlockType.COMMAND,
                    text: '向房间触发事件 [NAME] 携带 [VALUE]',
                    arguments: {NAME: {type: ArgumentType.STRING}, VALUE: {type: ArgumentType.STRING}}},
                {opcode: 'signalReceived', blockType: BlockType.EVENT, text: '当收到房间事件', isEdgeActivated: false},
                {opcode: 'signalName', blockType: BlockType.REPORTER, text: '本次房间事件名', disableMonitor: true},
                {opcode: 'signalValue', blockType: BlockType.REPORTER, text: '本次房间事件数据', disableMonitor: true},
                {opcode: 'signalSender', blockType: BlockType.REPORTER, text: '本次房间事件发送者会话 ID', disableMonitor: true},
                {opcode: 'send',
                    blockType: BlockType.COMMAND,
                    text: '向全房间发送 [VALUE]',
                    arguments: {VALUE: {type: ArgumentType.STRING, defaultValue: ''}}},
                {opcode: 'sendDirect',
                    blockType: BlockType.COMMAND,
                    text: '向会话 [SESSION] 发送 [VALUE]',
                    arguments: {SESSION: {type: ArgumentType.STRING}, VALUE: {type: ArgumentType.STRING}}},
                {opcode: 'available', blockType: BlockType.BOOLEAN, text: '有未读消息？'},
                {opcode: 'read', blockType: BlockType.COMMAND, text: '读取下一条消息'},
                {opcode: 'value', blockType: BlockType.REPORTER, text: '读到的消息'},
                {opcode: 'sender', blockType: BlockType.REPORTER, text: '消息发送者编号'},
                {opcode: 'senderSession', blockType: BlockType.REPORTER, text: '消息发送者会话 ID'}
            ]
        };
    }

    disconnect () {
        const socket = this.socket;
        this.socket = null;
        clearTimeout(this.timeout);
        clearInterval(this.heartbeat);
        this.heartbeat = null;
        if (socket) socket.close();
        if (this.settle) this.settle();
        this.settle = null;
        this.state = '未连接';
        this.server = '';
        this.rooms = [];
        this.resetRoom();
    }

    resetRoom () {
        this.realtime.reset();
        this.variables = new Map();
        this.session = '';
        this.structured = false;
        this.players = new Map();
        this.pendingEvents = new Map();
        this.host = 0;
        this.room = '';
        this.number = 0;
        this.size = 0;
        this.queue = [];
        this.current = null;
    }

    fail (reason) {
        this.disconnect();
        this.state = reason;
    }

    transportFailed (reason) {
        const member = this.players.get(this.session);
        const connected = this.room || this.server;
        this.fail(reason);
        if (connected) this.queueEvent('connectionLost', member);
    }

    connect (code, server = '') {
        this.disconnect();
        this.state = '连接中';
        let socket;
        try {
            socket = new WebSocket(roomUrl(code, server));
        } catch (e) {
            this.fail('连接失败');
            return;
        }
        this.socket = socket;
        return new Promise(resolve => {
            this.settle = resolve;
            this.timeout = setTimeout(() => this.fail('连接超时'), 10000);
            socket.onclose = event => {
                if (this.socket === socket) this.transportFailed(event.reason || '连接已断开');
            };
            socket.onerror = () => {
                if (this.socket === socket) this.transportFailed('连接失败');
            };
            socket.onmessage = event => {
                if (this.socket !== socket) return;
                const data = JSON.parse(event.data);
                if (data.type === 'server' || data.type === 'joined') {
                    if (data.type === 'server') {
                        this.server = data.name;
                        this.receiveDirectory(data.rooms);
                        this.state = '已进入大厅';
                    } else {
                        this.resetRoom();
                        this.rooms = [];
                        this.room = data.code;
                        this.number = data.player;
                        this.size = data.count;
                        this.host = data.host || 0;
                        this.state = '已加入房间';
                        this.variables = new Map(Object.entries(data.variables || {}));
                        this.session = data.sessionId || '';
                        this.structured = Boolean(data.structured);
                        this.players = new Map((data.players || []).map(member => [member.sessionId, member]));
                        for (const member of this.players.values()) {
                            this.realtime.receive(member.sessionId, member.state || {});
                        }
                        if (this.session) this.queueEvent('playerJoined', this.players.get(this.session));
                    }
                    if (!this.heartbeat) {
                        this.heartbeat = setInterval(() => {
                            if (socket.readyState === WebSocket.OPEN) socket.send('');
                        }, 20000);
                    }
                    this.finish();
                } else if (data.type === 'directory') {
                    this.receiveDirectory(data.rooms);
                } else if (data.type === 'lobby') {
                    this.resetRoom();
                    this.state = '已进入大厅';
                    this.rooms = data.rooms;
                    this.finish();
                } else if (data.type === 'error' || data.type === 'updated') {
                    this.state = data.reason || '已加入房间';
                    this.finish();
                } else if (data.type === 'count') {
                    this.size = data.count;
                    this.host = data.host || 0;
                    if (data.players) this.updatePlayers(data.players);
                } else if (data.type === 'state') {
                    if (this.players.has(data.sessionId)) this.realtime.receive(data.sessionId, data.values);
                } else if (data.type === 'signal') {
                    this.queueEvent('signalReceived', data);
                } else if (data.type === 'variable') {
                    this.variables.set(data.key, data.value);
                    this.queueEvent('variableChanged', data);
                } else if (data.type === 'profile') {
                    const member = data.member;
                    if (this.players.has(member.sessionId)) {
                        this.players.set(member.sessionId, member);
                        this.queueEvent('playerChanged', member);
                    }
                } else if (data.type === 'message') {
                    if (this.queue.length >= 256) this.fail('未读消息过多，已断开');
                    else this.queue.push(data);
                }
            };
        });
    }

    updatePlayers (members) {
        const previous = this.players;
        this.players = new Map(members.map(member => [member.sessionId, member]));
        for (const [session, member] of previous) {
            if (!this.players.has(session)) {
                this.realtime.sessions.delete(session);
                this.queueEvent('playerLeft', member);
            }
        }
        for (const member of members) {
            if (!previous.has(member.sessionId)) {
                this.realtime.receive(member.sessionId, member.state || {});
                this.queueEvent('playerJoined', member);
            }
        }
    }

    queueEvent (opcode, payload) {
        const pending = this.pendingEvents.get(opcode) || [];
        if (pending.length >= 256) {
            this.fail('事件积压过多，已断开');
            return;
        }
        pending.push(payload);
        this.pendingEvents.set(opcode, pending);
        this.dispatchEvents();
    }

    dispatchEvents () {
        for (const [opcode, pending] of this.pendingEvents) {
            while (pending.length) {
                const active = this.eventThreads.get(opcode) || [];
                if (active.some(thread => this.runtime.isActiveThread(thread))) break;
                const payload = pending.shift();
                const threads = this.runtime.startHats(`planetrooms_${opcode}`) || [];
                this.eventThreads.set(opcode, threads);
                for (const thread of threads) this.eventContext.set(thread, payload);
            }
            if (!pending.length) this.pendingEvents.delete(opcode);
        }
    }

    mySession () {
        return this.session;
    }

    sessionAt ({INDEX}) {
        return Array.from(this.players.keys())[Number(INDEX) - 1] || '';
    }

    memberField (member, field) {
        if (!member) return '';
        switch (String(field).trim()) {
        case '会话 ID': return member.sessionId;
        case '玩家编号': return member.player;
        case '名称': return member.name;
        case '自定义数据': return member.extra;
        default: return '';
        }
    }

    eventField ({FIELD}, util) {
        return this.memberField(this.eventContext.get(util.thread), FIELD);
    }

    playerField ({SESSION, FIELD}) {
        return this.memberField(this.players.get(String(SESSION)), FIELD);
    }

    setPlayerField ({FIELD, VALUE}) {
        if (!this.room) {
            this.state = '请先加入游戏室';
            return;
        }
        const field = String(FIELD).trim();
        if (field !== '名称' && field !== '自定义数据') {
            this.state = '可设置的玩家属性为名称或自定义数据';
            return;
        }
        return this.command('profile', {field: field === '名称' ? 'name' : 'extra', value: String(VALUE)});
    }

    senderSession () {
        return this.current ? this.current.sessionId || '' : '';
    }

    receiveDirectory (rooms) {
        this.rooms = rooms;
        this.runtime.startHats('planetrooms_directoryChanged');
    }

    finish () {
        clearTimeout(this.timeout);
        if (this.settle) this.settle();
        this.settle = null;
    }

    openServer ({NAME}) {
        const name = String(NAME).trim();
        if (!name) {
            this.state = '请输入服务器 ID';
            return;
        }
        return this.connect('', name);
    }

    command (op, args = {}) {
        const directRoomCommand = this.structured && ['profile', 'direct', 'setVariable'].includes(op);
        if (!(this.server || directRoomCommand) || !this.socket ||
            this.socket.readyState !== WebSocket.OPEN) {
            this.state = '请先进入服务器大厅';
            return;
        }
        if (this.settle) {
            this.state = '上一操作进行中';
            return;
        }
        return new Promise(resolve => {
            this.settle = resolve;
            this.timeout = setTimeout(() => this.fail('操作超时'), 10000);
            this.socket.send(JSON.stringify({op, ...args}));
        });
    }

    serverId () {
        return this.server;
    }

    totalRooms () {
        return this.rooms.length;
    }

    roomField ({INDEX, FIELD}) {
        const room = this.rooms[Number(INDEX) - 1];
        if (!room) return '';
        const keys = {房间号: 'code', 人数: 'count', 人数上限: 'capacity', 锁定状态: 'locked'};
        const key = String(FIELD).trim();
        return Object.prototype.hasOwnProperty.call(keys, key) ? room[keys[key]] : '';
    }

    createMatch ({MAX}) {
        return this.command('create', {capacity: Number(MAX)});
    }

    autoMatch ({MAX}) {
        return this.command('match', {capacity: Number(MAX)});
    }

    setLock ({ACCESS}) {
        const value = String(ACCESS).trim()
            .toLowerCase();
        if (['1', 'true', '锁定'].includes(value)) return this.command('lock');
        if (['0', 'false', '解锁'].includes(value)) return this.command('unlock');
        this.state = '锁定状态应为 1（锁定）或 0（解锁）';
    }

    isHost () {
        return Boolean(this.room && this.host === this.number);
    }

    canPublish () {
        if (this.room && (this.server || this.structured) && this.socket?.readyState === WebSocket.OPEN) return true;
        this.state = '请先加入支持实时同步的游戏室';
        return false;
    }

    publishState (fields) {
        if (!this.canPublish()) return;
        const problem = this.realtime.publish(fields);
        if (problem) this.state = problem;
    }

    syncState ({KEY, VALUE}) {
        this.publishState({[String(KEY).trim()]: VALUE});
    }

    syncPose ({X, Y, D}) {
        this.publishState({x: Number(X), y: Number(Y), 方向: Number(D)});
    }

    latestState ({SESSION, KEY}) {
        return this.realtime.read(String(SESSION), String(KEY).trim(), false);
    }

    smoothState ({SESSION, KEY}) {
        return this.realtime.read(String(SESSION), String(KEY).trim(), true);
    }

    sendSignal ({NAME, VALUE}) {
        if (!this.canPublish()) return;
        const name = String(NAME).trim();
        const value = String(VALUE);
        if (!name || name.length > 64 || value.length > 1024) {
            this.state = '事件名需 1 到 64 个字符，事件数据最多 1024 个字符';
            return;
        }
        this.socket.send(JSON.stringify({op: 'signal', name, value}));
    }

    receivedSignal (util) {
        const payload = this.eventContext.get(util.thread);
        return payload?.type === 'signal' ? payload : null;
    }

    signalName (args, util) {
        return this.receivedSignal(util)?.name ?? '';
    }

    signalValue (args, util) {
        return this.receivedSignal(util)?.value ?? '';
    }

    signalSender (args, util) {
        return this.receivedSignal(util)?.sessionId ?? '';
    }

    setVariable ({KEY, VALUE}) {
        if (!this.room) {
            this.state = '请先加入游戏室';
            return;
        }
        return this.command('setVariable', {key: String(KEY).trim(), value: String(VALUE)});
    }

    roomVariable ({KEY}) {
        return this.variables.get(String(KEY).trim()) ?? '';
    }

    changedKey (args, util) {
        return this.eventContext.get(util.thread)?.key ?? '';
    }

    changedValue (args, util) {
        return this.eventContext.get(util.thread)?.value ?? '';
    }

    sendDirect ({SESSION, VALUE}) {
        if (!this.room) {
            this.state = '请先加入游戏室';
            return;
        }
        return this.command('direct', {target: String(SESSION).trim(), value: String(VALUE)});
    }

    hostPlayer () {
        return this.host;
    }

    leave () {
        if (this.server) return this.command('leave');
        this.disconnect();
    }

    create () {
        if (this.server) return this.createMatch({MAX: 8});
        return this.connect('new');
    }

    join ({CODE}) {
        const code = String(CODE).trim();
        if (this.server) return this.command('join', {code});
        if (/^\d{8}$/.test(code)) return this.connect(code);
        this.fail('请输入八位房间号');
    }

    send ({VALUE}) {
        if (!this.room || this.socket.readyState !== WebSocket.OPEN) return;
        const text = String(VALUE);
        if (!text || new TextEncoder().encode(text).length > 8192) {
            this.state = '消息需为 1 到 8192 字节';
            return;
        }
        this.socket.send((this.server || this.structured) ? JSON.stringify({op: 'send', value: text}) : text);
        this.state = '已加入房间';
    }

    code () {
        return this.room;
    }
    player () {
        return this.number;
    }
    count () {
        return this.size;
    }
    status () {
        return this.state;
    }
    available () {
        return this.queue.length > 0;
    }
    read () {
        this.current = this.queue.shift();
    }
    value () {
        return this.current ? this.current.value : '';
    }
    sender () {
        return this.current ? this.current.player : 0;
    }
}

export const installGameRooms = vm => vm.extensionManager.addBuiltinExtension(ROOMS_EXTENSION_ID, GameRooms);
