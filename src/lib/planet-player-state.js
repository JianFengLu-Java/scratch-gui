// One trailing batch per interval, independent of the project's frame rate.
const interval = 100;
const numeric = value => typeof value === 'number' ||
    (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)));

const sample = (key, track, now) => {
    if (!numeric(track.value) || !numeric(track.from)) return track.value;
    const t = Math.min(1, Math.max(0, (now - track.time) / interval));
    if (t === 1) return track.value;
    const from = Number(track.from);
    const to = Number(track.value);
    if (key === '方向') {
        const delta = (to % 360) - (from % 360);
        const shortest = ((((delta + 180) % 360) + 360) % 360) - 180;
        return from + (shortest * t);
    }
    return (from * (1 - t)) + (to * t);
};

export class PlayerRealtimeState {
    constructor (send) {
        this.send = send;
        this.reset();
    }

    reset () {
        clearTimeout(this.timer);
        this.timer = null;
        this.local = new Map();
        this.pending = new Map();
        this.sessions = new Map();
    }

    publish (fields) {
        const keys = Object.keys(fields);
        if (keys.some(key => !key || key.length > 64)) return '状态名应为 1 到 64 个字符';
        if (this.local.size + keys.filter(key => !this.local.has(key)).length > 32) return '每位玩家最多 32 项状态';
        for (const value of Object.values(fields)) {
            if (typeof value === 'number' && !Number.isFinite(value)) return '状态数值必须有限';
            if (typeof value === 'string' && value.length > 256) return '状态文本最多 256 个字符';
        }
        for (const [key, value] of Object.entries(fields)) {
            if (this.local.has(key) && this.local.get(key) === value) continue;
            this.local.set(key, value);
            this.pending.set(key, value);
        }
        if (this.pending.size && this.timer === null) this.schedule();
        return '';
    }

    schedule () {
        this.timer = setTimeout(() => {
            this.timer = null;
            if (this.send(Object.fromEntries(this.pending))) this.pending.clear();
            else this.schedule();
        }, interval);
    }

    receive (session, fields, now = performance.now()) {
        const tracks = this.sessions.get(session) || new Map();
        for (const [key, value] of Object.entries(fields)) {
            const previous = tracks.get(key);
            if (previous && previous.value === value) continue;
            const from = previous ? sample(key, previous, now) : value;
            tracks.set(key, {value, from, time: now});
        }
        this.sessions.set(session, tracks);
    }

    read (session, key, smooth, now = performance.now()) {
        const track = this.sessions.get(session)?.get(key);
        if (!track) return '';
        return smooth ? sample(key, track, now) : track.value;
    }
}
