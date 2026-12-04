// This program runs only in the worker of an opaque-origin iframe. The outer
// editor never evaluates source and revalidates every value leaving the worker.
const workerBootstrap = String.raw`
'use strict';
const reply = self.postMessage.bind(self);
let extension;
const Scratch = Object.freeze({
    ArgumentType: Object.freeze({
        STRING: 'string', NUMBER: 'number', BOOLEAN: 'Boolean', ANGLE: 'angle', COLOR: 'color'
    }),
    BlockType: Object.freeze({COMMAND: 'command', REPORTER: 'reporter', BOOLEAN: 'Boolean'}),
    TargetType: Object.freeze({SPRITE: 'sprite', STAGE: 'stage'}),
    Cast: Object.freeze({
        toNumber(value) {
            const n = Number(value);
            return Number.isNaN(n) ? 0 : n;
        },
        toString: String,
        toBoolean(value) {
            return typeof value === 'string' ?
                value !== '' && value !== '0' && value.toLowerCase() !== 'false' : Boolean(value);
        }
    }),
    translate: message => typeof message === 'string' ? message : message.default,
    canFetch: async () => false,
    extensions: Object.freeze({
        unsandboxed: false,
        register(value) {
            if (extension) throw new Error('预览仅支持注册一个扩展');
            extension = value;
        }
    })
});

const start = async code => {
    try {
        await code(Scratch);
        if (!extension || typeof extension.getInfo !== 'function') {
            throw new Error('请使用 Scratch.extensions.register 注册扩展，并实现 getInfo()');
        }
        const info = await extension.getInfo();
        const blocks = Array.isArray(info && info.blocks) ? info.blocks : [];
        const methods = new Map();
        for (const block of blocks) {
            if (!block || typeof block !== 'object') continue;
            const handler = block.func || block.opcode;
            if (typeof handler !== 'string' || typeof extension[handler] !== 'function') {
                throw new Error('请为积木 ' + block.opcode + ' 定义方法');
            }
            methods.set(block.opcode, extension[handler].bind(extension));
        }
        self.addEventListener('message', async event => {
            const {id, opcode, args} = event.data || {};
            const handler = methods.get(opcode);
            if (!handler) return;
            try {
                const value = await handler(args);
                reply({type: 'block', id, value});
            } catch (error) {
                reply({type: 'block', id, error: String(error && error.message || error).slice(0, 240)});
            }
        });
        reply({type: 'ready', info});
    } catch (error) {
        reply({type: 'failed', error: String(error && error.message || error).slice(0, 240)});
    }
};
`;

// The worker inherits the CSP of the sandboxed document that creates its
// blob. The document has no cookies or storage on the platform's origin.
export const makeSandboxDocument = origin => `<!doctype html>
<meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; script-src 'unsafe-inline' blob:;
        worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<script>
const editorOrigin = ${JSON.stringify(origin)};
window.addEventListener('message', function accept(event) {
    if (event.source !== window.parent || event.origin !== editorOrigin || event.ports.length !== 1 ||
        !event.data || event.data.type !== 'PLANET_EXTENSION_PREVIEW_SANDBOX' ||
        typeof event.data.program !== 'string') return;
    window.removeEventListener('message', accept);
    const port = event.ports[0];
    const url = URL.createObjectURL(new Blob([event.data.program], {type: 'text/javascript'}));
    const worker = new Worker(url);
    URL.revokeObjectURL(url);
    port.onmessage = message => worker.postMessage(message.data);
    worker.onmessage = message => port.postMessage(message.data);
    worker.onerror = event => port.postMessage({type: 'failed', error: event.message});
}, false);
</script>`;

export const makeSandboxProgram = source => `${workerBootstrap}\nstart(function(Scratch) {\n${source}\n});`;
