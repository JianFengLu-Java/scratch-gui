import BlockType from 'scratch-vm/src/extension-support/block-type';
import ArgumentType from 'scratch-vm/src/extension-support/argument-type';

import {PlayerRealtimeState} from './planet-player-state';
import {ROOMS_EXTENSION_ID} from './planet-project-platform';
import {RoomTransport} from './planet-room-transport';

const record = value => value && typeof value === 'object' && !Array.isArray(value);
const validMembers = value => Array.isArray(value) && value.length <= 128 && value.every(member =>
    record(member) && typeof member.sessionId === 'string' && Number.isFinite(member.player) &&
    (!member.state || record(member.state)));
const directory = value => Array.isArray(value) && value.length <= 4096 && value.every(record);
const versioned = new Set(['snapshot', 'joined', 'count', 'profile', 'state', 'variable', 'directory',
    'server-updated']);
const fieldKey = (fields, field) => (Object.prototype.hasOwnProperty.call(fields, String(field).trim()) ?
    fields[String(field).trim()] : null);

export class GameRooms {
    constructor (runtime) {
        this.runtime = runtime;
        this.realtime = new PlayerRealtimeState(values => {
            if (this.socket?.readyState !== WebSocket.OPEN || this.socket.bufferedAmount > 65536) return false;
            return this.transport.send({op: 'state', values});
        });
        this.eventContext = new WeakMap();
        this.eventThreads = new Map();
        this.transport = new RoomTransport({
            onFrame: (data, context) => this.receiveFrame(data, context),
            onStatus: status => {
                this.state = status;
            },
            onInterrupted: (reason, {reconnecting, notify}) => {
                const member = this.players.get(this.session);
                if (!reconnecting) this.resetConnection();
                this.state = reconnecting ? '重连中' : reason;
                if (notify) this.queueEvent('connectionLost', member);
            },
            onReady: ({recovered}) => {
                if (!recovered) return;
                // A successful socket.send is not a delivery acknowledgement.
                // Re-send the latest local state once after the restored snapshot.
                if (this.room && this.realtime.local.size) {
                    this.realtime.pending = new Map(this.realtime.local);
                    if (this.realtime.timer === null) this.realtime.schedule();
                }
                this.queueEvent('connectionRestored', this.players.get(this.session));
            }
        });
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
            // Keep legacy menu IDs and values so saved SB3 menu shadows remain valid.
            menus: {
                serverFields: {acceptReporters: true,
                    items: ['服务器 ID', '标题', '说明',
                        {text: '房间上限', value: '游戏室上限'},
                        {text: '房间数量', value: '游戏室数量'}, '连接人数']},
                editableServerFields: {acceptReporters: true,
                    items: ['标题', '说明', {text: '房间上限', value: '游戏室上限'}]},
                playerFields: {acceptReporters: true, items: ['会话 ID', '玩家编号', '名称', '自定义数据']},
                editableFields: {acceptReporters: true, items: ['名称', '自定义数据']},
                fields: {acceptReporters: true,
                    items: ['房间号', '标题', '人数', '人数上限', '锁定状态', '房主编号', '房主会话']},
                editableRoomFields: {acceptReporters: true, items: ['标题', '人数上限', '锁定状态']},
                access: {acceptReporters: true, items: ['锁定', '解锁']}
            },
            blocks: [
                {blockType: BlockType.LABEL, text: '服务器与大厅'},
                {opcode: 'openServer',
                    blockType: BlockType.COMMAND,
                    text: '创建或进入服务器 [NAME] 的大厅',
                    hideFromPalette: true,
                    arguments: {NAME: {type: ArgumentType.STRING, defaultValue: ''}}},
                {opcode: 'createServer',
                    blockType: BlockType.COMMAND,
                    text: '创建服务器 [NAME]',
                    arguments: {NAME: {type: ArgumentType.STRING, defaultValue: ''}}},
                {opcode: 'enterServer',
                    blockType: BlockType.COMMAND,
                    text: '进入服务器 [NAME] 的大厅',
                    arguments: {NAME: {type: ArgumentType.STRING, defaultValue: ''}}},
                {opcode: 'serverId', blockType: BlockType.REPORTER, text: '当前服务器 ID'},
                {opcode: 'isServerOwner', blockType: BlockType.BOOLEAN, text: '我是服务器创建者？'},
                {opcode: 'status', blockType: BlockType.REPORTER, text: '联机状态'},
                {opcode: 'refreshServers', blockType: BlockType.COMMAND, text: '查询服务器列表'},
                {opcode: 'serverCount', blockType: BlockType.REPORTER, text: '查询到的服务器数量'},
                {opcode: 'listedServerField',
                    blockType: BlockType.REPORTER,
                    text: '第 [INDEX] 个服务器的 [FIELD]',
                    arguments: {
                        INDEX: {type: ArgumentType.NUMBER, defaultValue: 1},
                        FIELD: {type: ArgumentType.STRING, menu: 'serverFields', defaultValue: '服务器 ID'}
                    }},
                {opcode: 'refreshServerInfo', blockType: BlockType.COMMAND, text: '刷新当前服务器信息'},
                {opcode: 'currentServerField',
                    blockType: BlockType.REPORTER,
                    text: '当前服务器的 [FIELD]',
                    arguments: {FIELD: {type: ArgumentType.STRING, menu: 'serverFields', defaultValue: '标题'}}},
                {opcode: 'setServerField',
                    blockType: BlockType.COMMAND,
                    text: '将服务器的 [FIELD] 设为 [VALUE]',
                    arguments: {
                        FIELD: {type: ArgumentType.STRING, menu: 'editableServerFields', defaultValue: '标题'},
                        VALUE: {type: ArgumentType.STRING, defaultValue: ''}
                    }},
                {opcode: 'deleteServer', blockType: BlockType.COMMAND, text: '删除当前服务器'},
                {opcode: 'directoryChanged',
                    blockType: BlockType.EVENT,
                    text: '当大厅下发房间列表',
                    isEdgeActivated: false},
                {opcode: 'totalRooms', blockType: BlockType.REPORTER, text: '大厅房间数量'},
                {opcode: 'refreshRooms', blockType: BlockType.COMMAND, text: '刷新房间列表'},
                {opcode: 'roomField',
                    blockType: BlockType.REPORTER,
                    text: '第 [INDEX] 个房间的 [FIELD]',
                    arguments: {
                        INDEX: {type: ArgumentType.NUMBER, defaultValue: 1},
                        FIELD: {type: ArgumentType.STRING, menu: 'fields', defaultValue: '房间号'}
                    }},
                {opcode: 'queryRoom',
                    blockType: BlockType.COMMAND,
                    text: '查询房间 [CODE] 信息',
                    arguments: {CODE: {type: ArgumentType.STRING, defaultValue: ''}}},
                {opcode: 'queriedRoomField',
                    blockType: BlockType.REPORTER,
                    text: '查询到的房间的 [FIELD]',
                    arguments: {FIELD: {type: ArgumentType.STRING, menu: 'fields', defaultValue: '标题'}}},
                {opcode: 'setRoomField',
                    blockType: BlockType.COMMAND,
                    text: '将房间 [CODE] 的 [FIELD] 设为 [VALUE]',
                    arguments: {
                        CODE: {type: ArgumentType.STRING, defaultValue: ''},
                        FIELD: {type: ArgumentType.STRING, menu: 'editableRoomFields', defaultValue: '标题'},
                        VALUE: {type: ArgumentType.STRING, defaultValue: ''}
                    }},
                {opcode: 'deleteRoom',
                    blockType: BlockType.COMMAND,
                    text: '解散房间 [CODE]',
                    arguments: {CODE: {type: ArgumentType.STRING, defaultValue: ''}}},
                {opcode: 'disconnect', blockType: BlockType.COMMAND, text: '断开服务器连接'},
                {blockType: BlockType.LABEL, text: '建房与匹配'},
                {opcode: 'createMatch',
                    blockType: BlockType.COMMAND,
                    text: '在服务器创建 [MAX] 人房间',
                    arguments: {MAX: {type: ArgumentType.NUMBER, defaultValue: 2}}},
                {opcode: 'autoMatch',
                    blockType: BlockType.COMMAND,
                    text: '自动匹配 [MAX] 人房间',
                    arguments: {MAX: {type: ArgumentType.NUMBER, defaultValue: 2}}},
                {opcode: 'create', blockType: BlockType.COMMAND, text: '创建房间'},
                {opcode: 'join',
                    blockType: BlockType.COMMAND,
                    text: '加入房间 [CODE]',
                    arguments: {CODE: {type: ArgumentType.STRING, defaultValue: ''}}},
                {opcode: 'leave', blockType: BlockType.COMMAND, text: '离开房间'},
                {opcode: 'code', blockType: BlockType.REPORTER, text: '房间号'},
                {opcode: 'count', blockType: BlockType.REPORTER, text: '房间人数'},
                {opcode: 'hostPlayer', blockType: BlockType.REPORTER, text: '房间房主编号'},
                {opcode: 'setLock',
                    blockType: BlockType.COMMAND,
                    text: '将房间锁定状态设为 [ACCESS]',
                    arguments: {ACCESS: {type: ArgumentType.STRING, menu: 'access', defaultValue: '锁定'}}},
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
                        FIELD: {type: ArgumentType.STRING, menu: 'playerFields', defaultValue: '名称'}
                    }},
                {opcode: 'setPlayerField',
                    blockType: BlockType.COMMAND,
                    text: '将我的 [FIELD] 设为 [VALUE]',
                    arguments: {
                        FIELD: {type: ArgumentType.STRING, menu: 'editableFields', defaultValue: '名称'},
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
                {opcode: 'playerJoined', blockType: BlockType.EVENT, text: '当玩家加入房间', isEdgeActivated: false},
                {opcode: 'playerLeft', blockType: BlockType.EVENT, text: '当玩家离开房间', isEdgeActivated: false},
                {opcode: 'playerChanged', blockType: BlockType.EVENT, text: '当玩家资料更新', isEdgeActivated: false},
                {opcode: 'connectionLost', blockType: BlockType.EVENT, text: '当我的联机连接中断', isEdgeActivated: false},
                {opcode: 'connectionRestored',
                    blockType: BlockType.EVENT,
                    text: '当我的联机连接恢复',
                    isEdgeActivated: false},
                {opcode: 'eventField',
                    blockType: BlockType.REPORTER,
                    text: '本次事件玩家的 [FIELD]',
                    disableMonitor: true,
                    arguments: {FIELD: {type: ArgumentType.STRING, menu: 'playerFields', defaultValue: '会话 ID'}}},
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
        this.transport.disconnect();
        this.resetConnection();
        this.state = '未连接';
    }

    get socket () {
        return this.transport.socket;
    }

    resetConnection () {
        this.server = '';
        this.serverInfo = null;
        this.owner = false;
        this.servers = [];
        this.rooms = [];
        this.queriedRoom = null;
        this.revision = -1;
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

    connect (code, server = '', mode = '') {
        this.disconnect();
        return this.transport.connect({code, server, mode});
    }

    receiveFrame (data, context = {}) {
        if (['server', 'directory', 'lobby', 'snapshot'].includes(data.type) && !directory(data.rooms)) return false;
        if (['joined', 'snapshot'].includes(data.type) && data.players && !validMembers(data.players)) return false;
        if (versioned.has(data.type) &&
            Number.isFinite(data.revision) && data.revision < this.revision) return true;
        if (data.type === 'snapshot') {
            if (typeof data.inRoom !== 'boolean' || !Number.isFinite(data.revision) ||
                (data.inRoom && (typeof data.code !== 'string' || !validMembers(data.players) ||
                    !Number.isFinite(data.player) || !Number.isFinite(data.count) || !record(data.variables)))) {
                return false;
            }
            this.revision = data.revision;
            this.updateServerInfo(data.server, data.isOwner);
            if (this.server && JSON.stringify(this.rooms) !== JSON.stringify(data.rooms)) {
                this.receiveDirectory(data.rooms);
            }
            if (data.inRoom) this.applyRoomSnapshot(data, context);
            else {
                this.resetRoom();
                this.state = this.server ? '已进入大厅' : '未加入房间';
            }
        } else if (data.type === 'server') {
            if (typeof data.name !== 'string') return false;
            if (this.transport.target?.server) this.server = data.name;
            this.updateServerInfo(data.server, data.isOwner);
            if (this.server) this.receiveDirectory(data.rooms);
            if (!context.recovering) this.state = '已进入大厅';
        } else if (data.type === 'joined') {
            if (typeof data.code !== 'string' || !Number.isFinite(data.player) ||
                !Number.isFinite(data.count) || (data.variables && !record(data.variables))) return false;
            this.updateServerInfo(data.server, data.isOwner);
            this.applyRoomSnapshot(data, context);
        } else if (data.type === 'directory') {
            if (this.server) this.receiveDirectory(data.rooms);
        } else if (data.type === 'lobby') {
            this.resetRoom();
            this.state = '已进入大厅';
            this.receiveDirectory(data.rooms);
        } else if (data.type === 'error' || data.type === 'updated') {
            this.state = data.reason || (this.room ? '已加入房间' : '已进入大厅');
        } else if (data.type === 'count') {
            if (!Number.isFinite(data.count) || (data.players && !validMembers(data.players))) return false;
            if (!this.room || (record(data.room) && data.room.code !== this.room)) return true;
            this.size = data.count;
            this.host = data.host || 0;
            if (record(data.room)) this.queriedRoom = data.room;
            if (data.players) this.updatePlayers(data.players);
        } else if (data.type === 'server-updated') {
            if (!record(data.server)) return false;
            this.updateServerInfo(data.server, data.isOwner);
        } else if (data.type === 'state') {
            if (typeof data.sessionId !== 'string' || !record(data.values)) return false;
            if (this.players.has(data.sessionId)) this.realtime.receive(data.sessionId, data.values);
        } else if (data.type === 'signal') {
            if (typeof data.name !== 'string' || typeof data.value !== 'string' ||
                typeof data.sessionId !== 'string') return false;
            this.queueEvent('signalReceived', data);
        } else if (data.type === 'variable') {
            if (typeof data.key !== 'string' || typeof data.value !== 'string') return false;
            if (this.variables.get(data.key) !== data.value) {
                this.variables.set(data.key, data.value);
                this.queueEvent('variableChanged', data);
            }
        } else if (data.type === 'profile') {
            if (!validMembers([data.member])) return false;
            const member = data.member;
            if (this.players.has(member.sessionId)) {
                const old = this.players.get(member.sessionId);
                this.players.set(member.sessionId, member);
                if (old.name !== member.name || old.extra !== member.extra) this.queueEvent('playerChanged', member);
            }
        } else if (data.type === 'message') {
            if (typeof data.value !== 'string') return false;
            if (this.queue.length >= 256) this.fail('未读消息过多，已断开');
            else this.queue.push(data);
        }
        if (versioned.has(data.type) && Number.isFinite(data.revision)) this.revision = data.revision;
        return true;
    }

    updateServerInfo (server, isOwner) {
        if (record(server)) {
            this.serverInfo = server;
            if (this.transport.target?.server) this.server = server.id || server.name || this.server;
        }
        if (typeof isOwner === 'boolean') this.owner = isOwner;
    }

    applyRoomSnapshot (data, context) {
        const same = this.room === data.code && this.session === (data.sessionId || '');
        const announce = !context.recovering && !(context.initial && context.resumed);
        const variables = this.variables;
        if (!same) this.resetRoom();
        this.room = data.code;
        this.number = data.player;
        this.size = data.count;
        this.host = data.host || 0;
        this.session = data.sessionId || '';
        this.structured = data.structured !== false;
        this.variables = new Map(Object.entries(data.variables || {}));
        this.queriedRoom = record(data.room) ? data.room : this.rooms.find(room => room.code === this.room) || null;
        this.updatePlayers(data.players || [], same && announce);
        if (!same && announce && this.session) this.queueEvent('playerJoined', this.players.get(this.session));
        if (same && announce) {
            for (const [key, value] of this.variables) {
                if (variables.get(key) !== value) this.queueEvent('variableChanged', {key, value});
            }
        }
        this.state = '已加入房间';
    }

    updatePlayers (members, announce = true) {
        const previous = this.players;
        this.players = new Map(members.map(member => [member.sessionId, member]));
        for (const [session, member] of previous) {
            if (!this.players.has(session)) {
                this.realtime.sessions.delete(session);
                if (announce) this.queueEvent('playerLeft', member);
            }
        }
        for (const member of members) {
            // Full snapshots also repair a missed update for an existing player.
            this.realtime.receive(member.sessionId, member.state || {});
            if (!previous.has(member.sessionId) && announce) this.queueEvent('playerJoined', member);
            const old = previous.get(member.sessionId);
            if (old && announce && (old.name !== member.name || old.extra !== member.extra)) {
                this.queueEvent('playerChanged', member);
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
            this.state = '请先加入房间';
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

    openServer ({NAME}) {
        const name = String(NAME).trim();
        if (!name) {
            this.state = '请输入服务器 ID';
            return;
        }
        return this.connect('', name);
    }

    createServer ({NAME}) {
        const name = String(NAME).trim();
        if (!name) {
            this.state = '请输入服务器 ID'; return;
        }
        return this.connect('', name, 'create');
    }

    enterServer ({NAME}) {
        const name = String(NAME).trim();
        if (!name) {
            this.state = '请输入服务器 ID'; return;
        }
        return this.connect('', name, 'join');
    }

    async command (op, args = {}) {
        const directRoomCommand = this.structured &&
            ['profile', 'direct', 'setVariable', 'getRoom', 'updateRoom', 'deleteRoom'].includes(op);
        if (!(this.server || directRoomCommand) || !this.socket ||
            !this.transport.ready || this.socket.readyState !== WebSocket.OPEN) {
            if (this.transport.recovering) return;
            this.state = '请先进入服务器大厅';
            return;
        }
        const target = this.transport.target;
        const reply = await this.transport.command(op, args);
        if (target !== this.transport.target) return reply;
        if (!reply.ok) {
            this.state = reply.reason || '操作失败'; return reply;
        }
        const result = reply.result || {};
        if (directory(result.servers)) this.servers = result.servers;
        if (record(result.server)) this.updateServerInfo(result.server, result.isOwner);
        if (directory(result.rooms)) this.receiveDirectory(result.rooms);
        if (record(result.room)) {
            this.queriedRoom = result.room;
            this.rooms = this.rooms.map(room => (room.code === result.room.code ? result.room : room));
        }
        if (op === 'deleteRoom' && result.deleted) {
            const code = args.code || this.room;
            this.rooms = this.rooms.filter(room => room.code !== code);
            if (this.queriedRoom?.code === code) this.queriedRoom = null;
            if (this.room === code) this.resetRoom();
        }
        if (op === 'deleteServer' && result.deleted) {
            this.transport.forgetOwner();
            this.disconnect();
            this.state = '服务器已删除';
        } else this.state = this.room ? '已加入房间' : '已进入大厅';
        return reply;
    }

    serverId () {
        return this.server;
    }

    totalRooms () {
        return this.rooms.length;
    }

    roomField ({INDEX, FIELD}) {
        const room = this.rooms[Number(INDEX) - 1];
        return this.readRoomField(room, FIELD);
    }

    readRoomField (room, field) {
        if (!room) return '';
        const keys = {房间号: 'code',
            标题: 'title',
            人数: 'count',
            人数上限: 'capacity',
            锁定状态: 'locked',
            房主编号: 'host',
            房主会话: 'hostSessionId'};
        const key = String(field).trim();
        return Object.prototype.hasOwnProperty.call(keys, key) ? room[keys[key]] ?? '' : '';
    }

    refreshServers () {
        return this.command('listServers');
    }
    serverCount () {
        return this.servers.length;
    }
    refreshServerInfo () {
        return this.command('serverInfo');
    }
    refreshRooms () {
        return this.command('listRooms');
    }
    isServerOwner () {
        return this.owner === true;
    }
    deleteServer () {
        return this.command('deleteServer');
    }
    queryRoom ({CODE}) {
        return this.command('getRoom', {code: String(CODE).trim() || this.room});
    }
    queriedRoomField ({FIELD}) {
        return this.readRoomField(this.queriedRoom, FIELD);
    }
    deleteRoom ({CODE}) {
        return this.command('deleteRoom', {code: String(CODE).trim() || this.room});
    }

    readServerField (server, field) {
        if (!server) return '';
        const keys = {'服务器 ID': 'id',
            '标题': 'title',
            '说明': 'description',
            '房间上限': 'maxRooms',
            '游戏室上限': 'maxRooms',
            '房间数量': 'roomCount',
            '游戏室数量': 'roomCount',
            '连接人数': 'connections'};
        const key = String(field).trim();
        return Object.prototype.hasOwnProperty.call(keys, key) ? server[keys[key]] ?? '' : '';
    }

    listedServerField ({INDEX, FIELD}) {
        return this.readServerField(this.servers[Number(INDEX) - 1], FIELD);
    }

    currentServerField ({FIELD}) {
        return this.readServerField(this.serverInfo, FIELD);
    }

    setServerField ({FIELD, VALUE}) {
        const key = fieldKey({标题: 'title', 说明: 'description', 房间上限: 'maxRooms', 游戏室上限: 'maxRooms'}, FIELD);
        if (!key) {
            this.state = '服务器可设置标题、说明或房间上限'; return;
        }
        const value = key === 'maxRooms' ? Number(VALUE) : String(VALUE);
        if (key === 'maxRooms' && (!Number.isInteger(value) || value < 1)) {
            this.state = '房间上限需要正整数'; return;
        }
        return this.command('updateServer', {[key]: value});
    }

    setRoomField ({CODE, FIELD, VALUE}) {
        const key = fieldKey({标题: 'title', 人数上限: 'capacity', 锁定状态: 'locked'}, FIELD);
        if (!key) {
            this.state = '房间可设置标题、人数上限或锁定状态'; return;
        }
        let value = key === 'capacity' ? Number(VALUE) : String(VALUE);
        if (key === 'capacity' && (!Number.isInteger(value) || value < 1 || value > 8)) {
            this.state = '人数上限需要 1 到 8 的整数'; return;
        }
        if (key === 'locked') {
            const normalized = value.trim().toLowerCase();
            if (!['1', 'true', '锁定', '0', 'false', '解锁'].includes(normalized)) {
                this.state = '锁定状态应为 1（锁定）或 0（解锁）'; return;
            }
            value = ['1', 'true', '锁定'].includes(normalized);
        }
        return this.command('updateRoom', {code: String(CODE).trim() || this.room, [key]: value});
    }

    createMatch ({MAX}) {
        this.transport.autoReconnect = true;
        return this.command('create', {capacity: Number(MAX)});
    }

    autoMatch ({MAX}) {
        this.transport.autoReconnect = true;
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

    canPublish (whileRecovering = false) {
        if (this.room && (this.server || this.structured) &&
            (this.transport.ready || (whileRecovering && this.transport.recovering))) return true;
        if (this.transport.recovering) return false;
        this.state = '请先加入支持实时同步的房间';
        return false;
    }

    publishState (fields) {
        if (!this.canPublish(true)) return;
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
        this.transport.send({op: 'signal', name, value});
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
            this.state = '请先加入房间';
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
            this.state = '请先加入房间';
            return;
        }
        return this.command('direct', {target: String(SESSION).trim(), value: String(VALUE)});
    }

    hostPlayer () {
        return this.host;
    }

    leave () {
        if (this.transport.recovering || !this.transport.ready) {
            this.disconnect();
            return;
        }
        this.transport.autoReconnect = false;
        if (this.server) return this.command('leave');
        this.disconnect();
    }

    create () {
        if (this.server) return this.createMatch({MAX: 8});
        return this.connect('new');
    }

    join ({CODE}) {
        const code = String(CODE).trim();
        if (this.server) {
            this.transport.autoReconnect = true; return this.command('join', {code});
        }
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
        this.transport.sendText((this.server || this.structured) ? JSON.stringify({op: 'send', value: text}) : text);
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
