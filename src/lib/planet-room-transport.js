const reconnectBase = 500;
const reconnectMax = 5000;
const heartbeatInterval = 10000;
const heartbeatTimeout = 15000;
const requestTimeout = 10000;
const fatalCodes = new Set(['SERVER_DELETED', 'RESUME_EXPIRED', 'RESUME_INVALID', 'SESSION_REPLACED']);
const revokedCodes = new Set(['SERVER_DELETED', 'RESUME_EXPIRED', 'RESUME_INVALID']);

export const roomScope = href => {
    const url = new URL(href);
    const work = url.searchParams.get('achievementWork');
    if (work && /^\d+$/.test(work)) return `work-${work}`;
    const project = url.pathname.match(/^\/create\/(\d+)(?:\/(?:editor|fullscreen|embed))?\/?$/);
    if (project) return `project-${project[1]}`;
    if (url.searchParams.get('assignment') === '1') {
        const channel = url.searchParams.get('channel');
        if (channel && /^[A-Za-z0-9_-]{1,64}$/.test(channel)) return `assignment-${channel}`;
        // An incomplete host bridge must not share another assignment's lobby.
        return null;
    }
    return 'preview';
};

export const roomSocketUrl = (target, resumeToken = '', href = window.location.href) => {
    const scope = roomScope(href);
    if (!scope) throw new Error('作业编辑器缺少独立联机通道');
    const url = new URL(href);
    if (url.protocol === 'http:' && ['3000', '5173', '5174'].includes(url.port)) url.port = '8080';
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.pathname = target.server ? `/api/v1/ws/game-servers/${scope}/${encodeURIComponent(target.server)}` :
        `/api/v1/ws/game-rooms/${scope}/${target.code}`;
    url.search = '';
    if (!target.server) url.searchParams.set('protocol', '2');
    if (target.connectNonce) url.searchParams.set('connectNonce', target.connectNonce);
    if (resumeToken) url.searchParams.set('resumeToken', resumeToken);
    if (target.mode === 'join') url.searchParams.set('mode', 'join');
    else if (!resumeToken && target.mode === 'create') url.searchParams.set('mode', 'create');
    url.hash = '';
    return url.href;
};

/** One resumable connection per VM. Tokens and commands are kept only in memory. */
export class RoomTransport {
    constructor ({onFrame, onStatus, onInterrupted, onReady}) {
        this.onFrame = onFrame;
        this.onStatus = onStatus;
        this.onInterrupted = onInterrupted;
        this.onReady = onReady;
        this.pending = new Map();
        this.sequence = 0;
        this.socket = null;
        this.target = null;
        this.resumeToken = '';
        this.ready = false;
        this.everReady = false;
        this.recovering = false;
        this.autoReconnect = false;
        this.attempt = 0;
        this.outage = false;
        this.owner = false;
        this.ownerTokens = new Map();
    }

    connect (target) {
        this.disconnect();
        const bytes = new Uint8Array(24);
        const crypto = window.crypto;
        if (!crypto?.getRandomValues) {
            this.onStatus('浏览器不支持安全联机会话');
            return Promise.resolve({ok: false});
        }
        crypto.getRandomValues(bytes);
        this.target = {...target,
            href: window.location.href,
            connectNonce: Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')};
        if (target.server && target.mode !== 'create') this.resumeToken = this.ownerTokens.get(this.ownerKey()) || '';
        this.autoReconnect = true;
        this.onStatus('连接中');
        const result = new Promise(resolve => {
            this.opening = resolve;
        });
        this.openSocket();
        return result;
    }

    clearSocket () {
        clearTimeout(this.handshake);
        clearTimeout(this.pongTimeout);
        clearInterval(this.heartbeat);
        this.handshake = null;
        this.pongTimeout = null;
        this.heartbeat = null;
        for (const request of this.pending.values()) clearTimeout(request.timer);
        const socket = this.socket;
        this.socket = null;
        this.ready = false;
        if (socket) socket.close();
    }

    disconnect (reason = '未连接') {
        this.autoReconnect = false;
        if (this.owner && this.resumeToken && this.target?.server) {
            this.ownerTokens.delete(this.ownerKey());
            this.ownerTokens.set(this.ownerKey(), this.resumeToken);
            while (this.ownerTokens.size > 16) this.ownerTokens.delete(this.ownerTokens.keys().next().value);
        }
        if (this.ready && this.socket?.readyState === WebSocket.OPEN) {
            try {
                this.socket.send(JSON.stringify({op: 'disconnect'}));
            } catch {
                // A manual stop never turns into a reconnect attempt.
            }
        }
        clearTimeout(this.retry);
        this.retry = null;
        this.clearSocket();
        for (const request of this.pending.values()) request.resolve({ok: false, reason});
        this.pending.clear();
        if (this.opening) this.opening({ok: false, reason});
        this.opening = null;
        this.target = null;
        this.resumeToken = '';
        this.everReady = false;
        this.recovering = false;
        this.attempt = 0;
        this.outage = false;
        this.owner = false;
    }

    terminal (reason, forgetOwner = false) {
        const notify = !this.outage && this.everReady;
        if (forgetOwner) this.forgetOwner();
        this.disconnect(reason);
        this.onInterrupted(reason, {reconnecting: false, notify});
        this.onStatus(reason);
    }

    interrupted (reason) {
        if (!this.target) return;
        // A legacy server without a resume token cannot safely repeat a write
        // under a fresh identity. Require an explicit re-entry in that case.
        if (!this.autoReconnect || (this.everReady && !this.resumeToken)) return this.terminal(reason);
        const notify = !this.outage && this.everReady;
        this.outage = true;
        this.recovering = this.everReady;
        this.clearSocket();
        this.onInterrupted(reason, {reconnecting: true, notify});
        this.onStatus('重连中');
        const delay = Math.min(reconnectMax, reconnectBase * Math.pow(2, Math.min(this.attempt++, 6)));
        clearTimeout(this.retry);
        this.retry = setTimeout(() => {
            this.retry = null;
            this.openSocket();
        }, Math.min(reconnectMax, Math.round(delay * (0.75 + (Math.random() * 0.5)))));
    }

    openSocket () {
        if (!this.target) return;
        let socket;
        try {
            socket = new WebSocket(roomSocketUrl(this.target, this.resumeToken, this.target.href));
        } catch (error) {
            return this.terminal(error.message || '连接失败');
        }
        this.socket = socket;
        this.handshake = setTimeout(() => {
            if (this.socket === socket) this.interrupted('连接超时');
        }, requestTimeout);
        socket.onclose = event => {
            if (this.socket !== socket) return;
            const reason = event.reason || '连接已断开';
            if ([1000, 1003, 1007, 1008].includes(event.code) || event.code >= 4000) this.terminal(reason);
            else this.interrupted(reason);
        };
        socket.onerror = () => {
            if (this.socket === socket) this.interrupted('连接失败');
        };
        socket.onmessage = event => {
            if (this.socket !== socket) return;
            let data;
            try {
                if (typeof event.data !== 'string' || event.data.length > 4194304) throw new Error('frame');
                data = JSON.parse(event.data);
                if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.type !== 'string') {
                    throw new Error('frame');
                }
            } catch {
                this.onStatus('忽略无效的联机数据');
                return;
            }
            if (data.type === 'error' && (fatalCodes.has(data.code) ||
                (!this.ready && data.retryable === false))) {
                return this.terminal(data.reason || '联机身份已失效', revokedCodes.has(data.code));
            }
            if (data.type === 'pong') {
                clearTimeout(this.pongTimeout);
                this.pongTimeout = null;
                return;
            }
            if (data.type === 'ack') {
                const request = this.pending.get(data.requestId);
                if (!request || typeof data.ok !== 'boolean') return;
                if (!data.ok && data.retryable === true) {
                    // The commit may have succeeded before its response failed.
                    // Recover and repeat the same deduplicated request ID.
                    this.interrupted(data.reason || '联机服务暂不可用');
                    return;
                }
                clearTimeout(request.timer);
                this.pending.delete(data.requestId);
                request.resolve(data);
                return;
            }
            let accepted;
            try {
                accepted = this.onFrame(data, {recovering: this.recovering,
                    resumed: data.resumed === true,
                    initial: !this.ready});
            } catch {
                this.onStatus('忽略无效的联机数据');
                return;
            }
            if (accepted === false) return;
            if (typeof data.resumeToken === 'string' && data.resumeToken.length <= 256) {
                this.resumeToken = data.resumeToken;
            }
            if (typeof data.isOwner === 'boolean') this.owner = data.isOwner;
            if (!this.ready && ['server', 'joined', 'snapshot'].includes(data.type) &&
                (!this.recovering || data.type !== 'server')) this.markReady();
        };
    }

    markReady () {
        clearTimeout(this.handshake);
        this.ready = true;
        const recovered = this.recovering;
        this.everReady = true;
        this.recovering = false;
        this.outage = false;
        this.attempt = 0;
        if (this.opening) this.opening({ok: true});
        this.opening = null;
        this.heartbeat = setInterval(() => this.ping(), heartbeatInterval);
        this.onReady({recovered});
        for (const request of this.pending.values()) this.sendRequest(request);
    }

    ownerKey () {
        return `${roomScope(this.target?.href || window.location.href)}:${this.target?.server || ''}`;
    }

    forgetOwner () {
        if (this.target?.server) this.ownerTokens.delete(this.ownerKey());
        this.owner = false;
    }

    ping () {
        if (!this.ready || this.pongTimeout) return;
        this.pongTimeout = setTimeout(() => this.interrupted('心跳响应超时'), heartbeatTimeout);
        this.send({op: 'ping'});
    }

    send (data) {
        return this.sendText(JSON.stringify(data));
    }

    sendText (data) {
        if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return false;
        try {
            this.socket.send(data);
            return true;
        } catch {
            this.interrupted('发送失败');
            return false;
        }
    }

    sendRequest (request) {
        if (!this.ready || !this.send(request.frame)) return;
        clearTimeout(request.timer);
        request.timer = setTimeout(() => {
            if (this.pending.get(request.frame.requestId) === request) this.interrupted('操作响应超时');
        }, requestTimeout);
    }

    command (op, args = {}) {
        if (!this.ready) return Promise.resolve({ok: false, reason: '连接尚未就绪'});
        if (this.pending.size) return Promise.resolve({ok: false, reason: '上一操作进行中'});
        const requestId = `tw-${Date.now().toString(36)}-${(++this.sequence).toString(36)}`;
        return new Promise(resolve => {
            const request = {frame: {...args, op, requestId}, resolve};
            this.pending.set(requestId, request);
            this.sendRequest(request);
        });
    }
}
