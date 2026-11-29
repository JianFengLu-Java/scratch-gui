import {TextDecoder, TextEncoder} from 'util';
import {streamAssistantMessage, streamAssistantToolResults, createAssistantImageJob, getAssistantImageJob, cancelAssistantImageJob, loadAssistantImageJobResult, listAssistantImageJobs, listAssistantImageModels, waitForAssistantImageJob} from '../../../src/lib/planet-ai-assistant-api';
import {refreshPlanetSession, readPlanetEnvelope} from '../../../src/lib/planet-session';

jest.mock('../../../src/lib/planet-session', () => ({
    refreshPlanetSession: jest.fn(), readPlanetEnvelope: jest.fn()
}));

const encoder = new TextEncoder();
const frame = (type, data) => `${JSON.stringify({type, data})}\n`;
let reader;

beforeEach(() => {
    global.TextDecoder = TextDecoder;
    refreshPlanetSession.mockResolvedValue({accessToken: 'test-token'});
});

afterEach(() => {
    delete global.fetch;
    delete global.TextDecoder;
    jest.clearAllMocks();
});

const respond = chunks => {
    reader = {
        read: jest.fn(async () => chunks.length ? {value: chunks.shift(), done: false} : {done: true}),
        cancel: jest.fn(async () => {}), releaseLock: jest.fn()
    };
    global.fetch = jest.fn(async () => ({ok: true, body: {getReader: () => reader}}));
};

test('decodes fragmented Chinese reasoning and ignores keepalive frames without mixing reply text', async () => {
    const turn = {message: {id: '88', content: '完成'}};
    const bytes = encoder.encode(frame('heartbeat', true) + frame('reasoning_started', true) +
        frame('reasoning', '正在绘制') + frame('text', '完成') + frame('done', turn));
    respond(Array.from(bytes, byte => new Uint8Array([byte])));
    const text = jest.fn();
    const started = jest.fn();
    const reasoning = jest.fn();
    const signal = new AbortController().signal;
    await expect(streamAssistantMessage('42', '画一只猫', {}, text, signal, started,
        'model', undefined, undefined, reasoning)).resolves.toEqual(turn);
    expect(reasoning.mock.calls).toEqual([['正在绘制']]);
    expect(text.mock.calls).toEqual([['完成']]);
    expect(started).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({signal}));
    expect(reader.cancel).toHaveBeenCalledTimes(1);
    expect(reader.releaseLock).toHaveBeenCalledTimes(1);
});

test('accepts a final done frame without a trailing newline', async () => {
    respond([encoder.encode('{"type":"done","data":{"message":{"id":"88"}}}')]);
    await expect(streamAssistantMessage('42', 'hello', {}, jest.fn())).resolves.toEqual({message: {id: '88'}});
});

test('streams tool continuations using the same reasoning and heartbeat protocol', async () => {
    const turn = {message: {id: '89', content: '继续编辑'}};
    respond([encoder.encode(frame('heartbeat', true) + frame('reasoning', '根据工作区检查结果规划') +
        frame('done', turn))]);
    const reasoning = jest.fn();
    const results = [{toolCallId: 'inspect', name: 'workspace.inspect', status: 'SUCCEEDED'}];
    await expect(streamAssistantToolResults('42', '88', results, {}, jest.fn(), undefined,
        undefined, undefined, reasoning)).resolves.toEqual(turn);
    expect(reasoning).toHaveBeenCalledWith('根据工作区检查结果规划');
    expect(global.fetch).toHaveBeenCalledWith('/backend-api/ai-assistant/conversations/42/tool-results/stream',
        expect.objectContaining({body: JSON.stringify({assistantMessageId: '88', results, editorContext: {}})}));
});

test('reports a provider timeout after preserving received reasoning', async () => {
    respond([encoder.encode(frame('reasoning', '已收到的过程') + frame('error', '模型响应超时，请稍后重试'))]);
    const reasoning = jest.fn();
    await expect(streamAssistantMessage('42', 'hello', {}, jest.fn(), undefined, undefined,
        undefined, undefined, undefined, reasoning)).rejects.toThrow('模型响应超时');
    expect(reasoning).toHaveBeenCalledWith('已收到的过程');
    expect(reader.cancel).toHaveBeenCalledTimes(1);
    expect(reader.releaseLock).toHaveBeenCalledTimes(1);
});

test('does not treat an unexpected EOF after a heartbeat as successful completion', async () => {
    respond([encoder.encode(frame('heartbeat', true))]);
    await expect(streamAssistantMessage('42', 'hello', {}, jest.fn())).rejects.toThrow('连接已中断');
});

test('cancels and unlocks a reader that fails during a network interruption', async () => {
    respond([]);
    reader.read.mockRejectedValueOnce(new TypeError('network error'));
    await expect(streamAssistantMessage('42', 'hello', {}, jest.fn())).rejects.toThrow('network error');
    expect(reader.cancel).toHaveBeenCalledTimes(1);
    expect(reader.releaseLock).toHaveBeenCalledTimes(1);
});


test('preserves typed errors and the trace identifier from streamed error frames', async () => {
    respond([encoder.encode(JSON.stringify({type: 'error', data: '输出达到预算上限',
        code: 'ASSISTANT_OUTPUT_LIMIT', traceId: 'trace-123'}) + '\n')]);
    await expect(streamAssistantMessage('42', 'draw', {}, jest.fn())).rejects.toMatchObject({
        message: '输出达到预算上限', code: 'ASSISTANT_OUTPUT_LIMIT', traceId: 'trace-123'
    });
});

test('creates a durable material task with an explicit model and the callers idempotency key', async () => {
    readPlanetEnvelope.mockImplementation(async response => response.payload);
    global.fetch = jest.fn(async () => ({ok: true, payload: {id: 'job1', status: 'QUEUED'}}));
    const options = {model: 'drawing-model', format: 'svg', prompt: '红发女孩', width: 512, height: 512,
        conversationId: '42', assistantMessageId: '88'};
    await expect(createAssistantImageJob(options, 'same-key')).resolves.toEqual({id: 'job1', status: 'QUEUED'});
    const [url, request] = global.fetch.mock.calls[0];
    expect(url).toBe('/backend-api/ai-assistant/images/jobs');
    expect(request.headers['Idempotency-Key']).toBe('same-key');
    expect(request.headers['Content-Type']).toBeUndefined();
    expect(request.body.get('model')).toBe('drawing-model');
    expect(request.body.get('assistantMessageId')).toBe('88');
});

test('uses read-only status and result requests when reconnecting and explicit POST only when cancelling', async () => {
    const blob = new Blob(['<svg/>'], {type: 'image/svg+xml'});
    global.fetch = jest.fn(async () => ({ok: true, payload: {id: 'job1'}, blob: async () => blob}));
    await getAssistantImageJob('job1');
    await listAssistantImageJobs('42');
    await expect(loadAssistantImageJobResult('job1', undefined, true)).resolves.toBe(blob);
    await cancelAssistantImageJob('job1');
    expect(global.fetch.mock.calls.map(([url, options]) => [url, options.method || 'GET'])).toEqual([
        ['/backend-api/ai-assistant/images/jobs/job1', 'GET'],
        ['/backend-api/ai-assistant/images/jobs?conversationId=42', 'GET'],
        ['/backend-api/ai-assistant/images/jobs/job1/draft', 'GET'],
        ['/backend-api/ai-assistant/images/jobs/job1/cancel', 'POST']
    ]);
});

test('defaults material model lookup and new task format to SVG while preserving explicit PNG', async () => {
    global.fetch = jest.fn(async () => ({ok: true}));
    readPlanetEnvelope.mockResolvedValue({id: 'svg-job', status: 'QUEUED'});
    await listAssistantImageModels();
    expect(global.fetch.mock.calls[0][0]).toBe('/backend-api/ai-assistant/images/models?format=svg');
    await createAssistantImageJob({model: 'vector-model', prompt: '小女孩'}, 'svg-key');
    expect(global.fetch.mock.calls[1][1].body.get('format')).toBe('svg');
    await createAssistantImageJob({format: 'png', model: 'image-model', prompt: '小女孩'}, 'png-key');
    expect(global.fetch.mock.calls[2][1].body.get('format')).toBe('png');
});

test('detaches polling immediately when the local observer aborts without cancelling the remote task', async () => {
    global.fetch = jest.fn();
    const controller = new AbortController();
    const wait = waitForAssistantImageJob(10000, controller.signal);
    controller.abort();
    await expect(wait).rejects.toMatchObject({name: 'AbortError'});
    expect(global.fetch).not.toHaveBeenCalled();
});
