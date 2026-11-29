import {readPlanetEnvelope, refreshPlanetSession} from './planet-session';

const API_ROOT = '/backend-api/ai-assistant';

const authorizedRequest = async (path, options = {}) => {
    const session = await refreshPlanetSession();
    return fetch(`${API_ROOT}${path}`, {
        ...options,
        credentials: 'include',
        headers: {
            Accept: 'application/json',
            Authorization: `${session.tokenType || 'Bearer'} ${session.accessToken}`,
            ...(options.body ? {'Content-Type': 'application/json'} : {}),
            ...options.headers
        }
    }).then(readPlanetEnvelope);
};

export const listAssistantModels = () => authorizedRequest('/models');

export const getAssistantQuota = () => authorizedRequest('/quota');

export const listAssistantConversations = projectId => {
    const query = projectId ? `?projectId=${encodeURIComponent(projectId)}&page=1&pageSize=50` :
        '?page=1&pageSize=50';
    return authorizedRequest(`/conversations${query}`);
};

export const createAssistantConversation = projectId => authorizedRequest('/conversations', {
    method: 'POST',
    body: JSON.stringify({
        projectId: projectId || null,
        title: '新对话'
    })
});

export const loadAssistantMessages = conversationId => authorizedRequest(
    `/conversations/${encodeURIComponent(conversationId)}/messages?pageSize=100`
);

export const sendAssistantMessage = (conversationId, content, editorContext, model) => authorizedRequest(
    `/conversations/${encodeURIComponent(conversationId)}/messages`, {
        method: 'POST',
        body: JSON.stringify({content, editorContext, model})
    }
);

export const submitAssistantToolResults = (
    conversationId,
    assistantMessageId,
    results,
    editorContext,
    signal
) => authorizedRequest(
    `/conversations/${encodeURIComponent(conversationId)}/tool-results`, {
        method: 'POST',
        signal,
        body: JSON.stringify({assistantMessageId, results, editorContext})
    }
);

export const archiveAssistantConversation = conversationId => authorizedRequest(
    `/conversations/${encodeURIComponent(conversationId)}`, {method: 'DELETE'}
);

const streamAssistantRequest = async (
    path, body, onText, signal, onReasoningStarted, onArtworkStarted, onReasoning
) => {
    const session = await refreshPlanetSession();
    const response = await fetch(`${API_ROOT}${path}`, {
        method: 'POST',
        credentials: 'include',
        headers: {
            'Authorization': `${session.tokenType || 'Bearer'} ${session.accessToken}`,
            'Accept': 'application/x-ndjson, application/json',
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(body),
        signal
    });
    if (!response.ok) await readPlanetEnvelope(response);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    const accept = line => {
        if (!line.trim()) return;
        const frame = JSON.parse(line);
        if (frame.type === 'error') {
            const error = new Error(typeof frame.data === 'string' ? frame.data : '生成失败，请重试');
            error.code = frame.code || 'ASSISTANT_GENERATION_FAILED';
            error.traceId = frame.traceId;
            throw error;
        }
        if (frame.type === 'text') onText(frame.data);
        if (frame.type === 'reasoning_started' && onReasoningStarted) onReasoningStarted();
        if (frame.type === 'reasoning' && onReasoning) onReasoning(frame.data);
        if (frame.type === 'artwork_started' && onArtworkStarted) onArtworkStarted(frame.data);
        return frame;
    };
    try {
        for (;;) {
            const {value, done} = await reader.read();
            pending += decoder.decode(value, {stream: !done});
            const frames = pending.split('\n');
            pending = frames.pop();
            for (const line of frames) {
                const frame = accept(line);
                if (frame && frame.type === 'done') return frame.data;
            }
            if (done) {
                const frame = accept(pending);
                if (frame && frame.type === 'done') return frame.data;
                const error = new Error('连接已中断，已保留收到的内容，请查看历史记录后重试');
                error.code = 'ASSISTANT_STREAM_INTERRUPTED';
                throw error;
            }
        }
    } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
    }
};

export const streamAssistantMessage = (
    conversationId, content, editorContext, onText, signal, onReasoningStarted, model,
    onArtworkStarted, referenceImage, onReasoning
) => streamAssistantRequest(
    `/conversations/${encodeURIComponent(conversationId)}/messages/stream`,
    {content, editorContext, model, referenceImage}, onText, signal, onReasoningStarted, onArtworkStarted, onReasoning
);

export const streamAssistantToolResults = (
    conversationId, assistantMessageId, results, editorContext, onText, signal,
    onReasoningStarted, onArtworkStarted, onReasoning
) => streamAssistantRequest(
    `/conversations/${encodeURIComponent(conversationId)}/tool-results/stream`,
    {assistantMessageId, results, editorContext}, onText, signal, onReasoningStarted, onArtworkStarted, onReasoning
);

const generateAssistantCostume = async args => {
    const session = await refreshPlanetSession();
    const request = async (method, params, id) => {
        const response = await fetch(`${API_ROOT}/mcp`, {
            method: 'POST',
            credentials: 'include',
            headers: {
                'Authorization': `${session.tokenType || 'Bearer'} ${session.accessToken}`,
                'Accept': 'application/json, text/event-stream',
                'Content-Type': 'application/json',
                'MCP-Protocol-Version': '2025-06-18'
            },
            body: JSON.stringify({jsonrpc: '2.0', method, params, id})
        });
        if (!response.ok) await readPlanetEnvelope(response);
        if (!id) return;
        const rpc = await response.json();
        if (rpc.error || rpc.id !== id) throw new Error((rpc.error && rpc.error.message) || '素材服务响应无效');
        return rpc.result;
    };
    const init = await request('initialize', {protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: {name: 'planet-editor', version: '1.0'}}, 1);
    if (init.protocolVersion !== '2025-06-18') throw new Error('素材服务协议版本不兼容');
    await request('notifications/initialized', {});
    const artwork = args.paths ? {paths: args.paths} : {shape: args.shape, color: args.color};
    if (args.width && args.height) Object.assign(artwork, {width: args.width, height: args.height});
    if (args.backgroundColor) artwork.backgroundColor = args.backgroundColor;
    const result = await request('tools/call', {name: 'generate_vector_costume', arguments: artwork}, 2);
    const image = result.content.find(item => item.type === 'image' && item.mimeType === 'image/svg+xml');
    if (!image || typeof image.data !== 'string' || !image.data) throw new Error('素材服务未返回 SVG');
    return image.data;
};

// Preview and VM import share the immutable bytes for this particular tool call.
const costumeRequests = new WeakMap();
export const loadAssistantArtwork = call => {
    if (!costumeRequests.has(call)) {
        costumeRequests.set(call, generateAssistantCostume(call.arguments).catch(error => {
            costumeRequests.delete(call);
            throw error;
        }));
    }
    return costumeRequests.get(call);
};

export const listAssistantImageModels = (format = 'svg', signal) => authorizedRequest(
    `/images/models?format=${encodeURIComponent(format)}`, {signal});

export const generateAssistantImage = async (prompt, model, reference, format = 'svg', width, height, signal) => {
    const session = await refreshPlanetSession();
    const body = new FormData();
    body.append('model', model);
    body.append('prompt', prompt);
    body.append('format', format);
    body.append('width', width);
    body.append('height', height);
    if (reference) body.append('reference', reference);
    const response = await fetch(`${API_ROOT}/images`, {
        method: 'POST',
        credentials: 'include',
        signal,
        body,
        headers: {Authorization: `${session.tokenType || 'Bearer'} ${session.accessToken}`}
    });
    if (!response.ok) await readPlanetEnvelope(response);
    const blob = await response.blob();
    if (blob.type.split(';')[0] !== (format === 'svg' ? 'image/svg+xml' : 'image/png') || !blob.size) {
        throw new Error('返回的素材格式与选择的格式不符');
    }
    return blob;
};

// Material generation is a durable server task. Retrying a transport must retain the key;
// only an explicit user request for a new attempt receives a new key.
const imageJobRequest = async (path, options = {}) => {
    const {binary, ...requestOptions} = options;
    const session = await refreshPlanetSession();
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (options.signal && options.signal.aborted) abort();
    if (options.signal) options.signal.addEventListener('abort', abort);
    const timer = setTimeout(abort, 15000);
    try {
        const response = await fetch(`${API_ROOT}/images/jobs${path}`, {
            ...requestOptions,
            signal: controller.signal,
            credentials: 'include',
            headers: {Accept: 'application/json',
                Authorization: `${session.tokenType || 'Bearer'} ${session.accessToken}`,
                ...options.headers}
        });
        if (!response.ok || !binary) return await readPlanetEnvelope(response);
        const blob = await response.blob();
        if (!['image/svg+xml', 'image/png'].includes(blob.type.split(';')[0]) || !blob.size) {
            throw new Error('素材任务返回了无效的图片');
        }
        return blob;
    } finally {
        clearTimeout(timer);
        if (options.signal) options.signal.removeEventListener('abort', abort);
    }
};

export const createAssistantImageJob = (options, key, signal) => {
    const body = new FormData();
    body.append('format', options.format || 'svg');
    for (const name of ['model', 'prompt', 'width', 'height', 'conversationId',
        'assistantMessageId', 'retryOfJobId']) {
        if (typeof options[name] !== 'undefined' && options[name] !== null) body.append(name, options[name]);
    }
    if (options.reference) body.append('reference', options.reference);
    return imageJobRequest('', {method: 'POST', body, signal, headers: {'Idempotency-Key': key}});
};

export const getAssistantImageJob = (id, signal) => imageJobRequest(`/${encodeURIComponent(id)}`, {signal});
export const listAssistantImageJobs = (conversationId, signal) => imageJobRequest(
    `?conversationId=${encodeURIComponent(conversationId)}`, {signal});
export const cancelAssistantImageJob = (id, signal) => imageJobRequest(
    `/${encodeURIComponent(id)}/cancel`, {method: 'POST', signal});
export const loadAssistantImageJobResult = (id, signal, draft = false) => imageJobRequest(
    `/${encodeURIComponent(id)}/${draft ? 'draft' : 'result'}`, {signal, binary: true});

export const waitForAssistantImageJob = (delay, signal) => new Promise((resolve, reject) => {
    const timer = {handle: null};
    const abort = () => {
        clearTimeout(timer.handle);
        if (signal) signal.removeEventListener('abort', abort);
        const error = new Error('已停止等待素材任务');
        error.name = 'AbortError';
        reject(error);
    };
    timer.handle = setTimeout(() => {
        if (signal) signal.removeEventListener('abort', abort);
        resolve();
    }, delay);
    if (signal) {
        signal.addEventListener('abort', abort);
        if (signal.aborted) abort();
    }
});
