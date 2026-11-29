import React from 'react';
import {shallow} from 'enzyme';
import VM from 'scratch-vm';

import PlanetAiAssistant from '../../../src/components/planet-ai-assistant/planet-ai-assistant';
import AgentWorkspace from '../../../src/components/planet-ai-assistant/agent-workspace';
import {getAssistantQuota, listAssistantImageModels, listAssistantModels, streamAssistantMessage, streamAssistantToolResults, submitAssistantToolResults, createAssistantImageJob, getAssistantImageJob, listAssistantImageJobs, cancelAssistantImageJob, loadAssistantImageJobResult, waitForAssistantImageJob, loadAssistantMessages} from '../../../src/lib/planet-ai-assistant-api';
import {executeAssistantTool} from '../../../src/lib/planet-ai-tools';
import DockPanel from '../../../src/components/editor-dock/dock-panel';
import {costumeUpload, spriteUpload} from '../../../src/lib/file-uploader';

jest.mock('scratch-vm', () => function VM () {});
jest.mock('../../../src/lib/file-uploader', () => ({costumeUpload: jest.fn(), spriteUpload: jest.fn()}));
jest.mock('../../../src/lib/planet-ai-assistant-api', () => ({
    createAssistantConversation: jest.fn(),
    listAssistantConversations: jest.fn(),
    listAssistantModels: jest.fn(),
    getAssistantQuota: jest.fn(),
    listAssistantImageModels: jest.fn(),
    createAssistantImageJob: jest.fn(),
    getAssistantImageJob: jest.fn(),
    listAssistantImageJobs: jest.fn(),
    cancelAssistantImageJob: jest.fn(),
    loadAssistantImageJobResult: jest.fn(),
    waitForAssistantImageJob: jest.fn(),
    loadAssistantMessages: jest.fn(),
    streamAssistantMessage: jest.fn(),
    streamAssistantToolResults: jest.fn(),
    submitAssistantToolResults: jest.fn()
}));
jest.mock('../../../src/lib/planet-ai-tools', () => ({
    buildAssistantEditorContext: jest.fn(() => ({})),
    executeAssistantTool: jest.fn(),
    installAssistantFloatingInterface: jest.fn(() => jest.fn()),
    previewAssistantTool: jest.fn(() => ({
        title: '添加移动脚本',
        description: '为当前角色添加一组积木。'
    }))
}));

describe('PlanetAiAssistant workspace', () => {
    let wrapper;

    beforeEach(() => {
        jest.clearAllMocks();
        global.location = {pathname: '/'};
        global.window = {addEventListener: jest.fn(), removeEventListener: jest.fn()};
        wrapper = shallow(<PlanetAiAssistant vm={new VM()} />, {disableLifecycleMethods: true});
        wrapper.setState({open: true});
    });

    afterEach(() => {
        wrapper.unmount();
        delete global.location;
        delete global.window;
    });

    test('uses the shared conversation shell and lets starter prompts seed the composer', () => {
        expect(wrapper.find(DockPanel).prop('appearance')).toBe('conversation');
        const workspace = wrapper.find(AgentWorkspace).prop('workspace');
        workspace.onInput(workspace.prompts[0].prompt);
        expect(wrapper.state('input')).toBe(workspace.prompts[0].prompt);
    });

    test('refreshes the quota after returning from the exchange page and reports a failed refresh', async () => {
        const quota = {balanceCoins: 100, availableCoins: 100, reservedCoins: 0, remainingPercent: 100, enabled: true};
        getAssistantQuota.mockResolvedValueOnce(quota).mockRejectedValueOnce(new Error('无法读取额度'));
        await wrapper.instance().loadQuota();
        expect(wrapper.state('quota')).toEqual(quota);
        expect(wrapper.find(AgentWorkspace).prop('workspace').onRefreshQuota).toEqual(expect.any(Function));
        await wrapper.instance().loadQuota();
        expect(wrapper.state('quotaError')).toBe('无法读取额度');
        expect(wrapper.state('quotaLoading')).toBe(false);
    });

    test('projects live text before committing the final tool plan and retains previous turns', async () => {
        const previous = {id: 'local-user', role: 'USER', content: '上一步'};
        wrapper.setState({conversationId: '42', messages: [previous], input: '下一步'});
        const final = {id: '88', role: 'ASSISTANT', content: '滑行', toolCalls: []};
        streamAssistantMessage.mockImplementationOnce(async (id, content, context, onText) => {
            onText('滑');
            expect(wrapper.state('messages')[2]).toMatchObject({content: '滑', streaming: true, toolCalls: []});
            onText('行');
            return {message: final};
        });
        await wrapper.instance().handleSend();
        expect(wrapper.state('messages')).toEqual([previous, expect.objectContaining({content: '下一步'}),
            expect.objectContaining({...final, startedAt: expect.any(Number), finishedAt: expect.any(Number)})]);
        expect(wrapper.state('sending')).toBe(false);
    });

    test('retains streamed reasoning and timing when replacing the temporary reply with the saved message', async () => {
        wrapper.setState({conversationId: '42', input: '画一个角色'});
        streamAssistantMessage.mockImplementationOnce(async (...args) => {
            args[5]();
            args[9]('正在分析颜色。');
            args[9]('准备轮廓。');
            expect(wrapper.state('messages')[1]).toMatchObject({
                reasoningStarted: true, reasoningContent: '正在分析颜色。准备轮廓。', streaming: true
            });
            args[3]('请预览');
            return {message: {id: '88', role: 'ASSISTANT', content: '请预览', toolCalls: []}};
        });
        await wrapper.instance().handleSend();
        expect(wrapper.state('messages')[1]).toMatchObject({
            id: '88', reasoningContent: '正在分析颜色。准备轮廓。',
            reasoningStarted: true, startedAt: expect.any(Number), finishedAt: expect.any(Number)
        });
        expect(wrapper.state('messages')[1].streaming).toBeUndefined();
    });

    test.each([false, true])('preserves a partial reply and draft on interruption, stopped=%s', async stopped => {
        wrapper.setState({conversationId: '42', input: '复杂任务'});
        streamAssistantMessage.mockImplementationOnce(async (...args) => {
            args[9]('已收到的过程');
            args[3]('部分回复');
            if (stopped) wrapper.instance().pendingTurn.abort();
            throw new Error('模型响应超时');
        });
        await wrapper.instance().handleSend();
        expect(wrapper.state('messages')[1]).toMatchObject({
            content: '部分回复', reasoningContent: '已收到的过程', streaming: false,
            interrupted: true, stopped, finishedAt: expect.any(Number)
        });
        expect(wrapper.state('input')).toBe('复杂任务');
        expect(wrapper.state('error')).toBe(stopped ? '已停止生成' : '模型响应超时');
        expect(wrapper.state('sending')).toBe(false);
        expect(wrapper.instance().pendingTurn).toBeNull();
    });

    test('awaits network and extension results before presenting the next workspace edit', async () => {
        const plan = (id, name) => ({id, toolCalls: [{id, name}]});
        const network = plan('1', 'network.read_url');
        const extension = plan('2', 'extensions.import_url');
        const edit = plan('3', 'workspace.edit');
        executeAssistantTool.mockResolvedValueOnce({status: 'SUCCEEDED', text: 'extension docs'})
            .mockResolvedValueOnce({status: 'SUCCEEDED', extensionIds: ['demo']});
        streamAssistantToolResults.mockResolvedValueOnce({message: extension}).mockResolvedValueOnce({message: edit});
        await wrapper.instance().readRequestedDetails('42', network);
        expect(streamAssistantToolResults.mock.calls.slice(-2).map(call => call[2][0].result)).toEqual([
            {status: 'SUCCEEDED', text: 'extension docs'}, {status: 'SUCCEEDED', extensionIds: ['demo']}
        ]);
        expect(wrapper.state('toolStates')).toEqual({'1': 'succeeded', '2': 'succeeded'});
        expect(wrapper.state('messages').slice(-1)).toEqual([expect.objectContaining(edit)]);
    });

    test('shows and retains reasoning while a tool result is followed by another model response', async () => {
        const message = {id: '88', role: 'ASSISTANT', toolCalls: [{id: 'inspect', name: 'workspace.inspect'}]};
        wrapper.setState({messages: [message]});
        streamAssistantToolResults.mockImplementationOnce(async (...args) => {
            args[6]();
            args[8]('检查结果显示角色尺寸为40。');
            expect(wrapper.state('messages')[1]).toMatchObject({streaming: true,
                reasoningContent: '检查结果显示角色尺寸为40。'});
            return {message: {id: '89', role: 'ASSISTANT', content: '改为20', toolCalls: []}};
        });
        await wrapper.instance().continueWithToolResults('42', message, [], {});
        expect(wrapper.state('messages')[1]).toMatchObject({id: '89', clientId: expect.stringContaining('local-'),
            reasoningContent: '检查结果显示角色尺寸为40。', finishedAt: expect.any(Number)});
    });

    test('keeps a succeeded read succeeded when its subsequent model generation disconnects', async () => {
        const call = {id: 'inspect', name: 'workspace.inspect'};
        executeAssistantTool.mockResolvedValueOnce({status: 'SUCCEEDED', details: []});
        streamAssistantToolResults.mockImplementationOnce(async (...args) => {
            args[8]('已经读取角色。');
            throw new Error('连接中断');
        });
        await expect(wrapper.instance().readRequestedDetails('42', {id: '88', toolCalls: [call]})).rejects.toThrow('连接中断');
        expect(wrapper.state('toolStates').inspect).toBe('succeeded');
        expect(wrapper.state('messages')[0]).toMatchObject({interrupted: true, streaming: false,
            reasoningContent: '已经读取角色。'});
    });

    const imagePlan = () => ({id: '10', role: 'ASSISTANT', toolCalls: [{id: 'image-tool', name: 'assets.generate_image',
        model: 'drawing-model', arguments: {prompt: '红发女孩', format: 'svg', width: 512, height: 512,
            targetId: 'sprite', destination: 'sprite', name: '女孩'}}]});
    const setupImage = () => {
        const message = imagePlan();
        wrapper.setState({conversationId: '42', messages: [message]});
        return {assistant: wrapper.instance(), message, call: message.toolCalls[0]};
    };

    test('requires an explicit drawing model instead of silently taking the first available one', async () => {
        const {assistant, message, call} = setupImage();
        listAssistantImageModels.mockResolvedValueOnce(['different-model']);
        await assistant.generateRequestedMaterial('42', message, call);
        expect(createAssistantImageJob).not.toHaveBeenCalled();
        expect(wrapper.state('messages')[0].imageJob).toMatchObject({status: 'MODEL_REQUIRED', models: ['different-model']});
        createAssistantImageJob.mockResolvedValueOnce({id: 'job1', status: 'QUEUED', model: 'different-model'});
        assistant.observeImageJob = jest.fn();
        await assistant.startImageJob('10', 'different-model');
        expect(createAssistantImageJob).toHaveBeenCalledWith(expect.objectContaining({model: 'different-model',
            conversationId: '42', assistantMessageId: '10'}), 'image-job:10:image-tool', undefined);
        expect(assistant.observeImageJob).toHaveBeenCalledTimes(1);
    });

    test('defaults an unspecified material format to SVG without replacing its language model', async () => {
        const {assistant, message, call} = setupImage();
        delete call.arguments.format;
        listAssistantImageModels.mockResolvedValueOnce(['drawing-model', 'another-model']);
        createAssistantImageJob.mockResolvedValueOnce({id: 'svg-job', status: 'QUEUED', format: 'svg',
            model: 'drawing-model'});
        assistant.observeImageJob = jest.fn();
        await assistant.generateRequestedMaterial('42', message, call);
        expect(listAssistantImageModels).toHaveBeenCalledWith('svg', undefined);
        expect(createAssistantImageJob.mock.calls[0][0]).toMatchObject({format: 'svg', model: 'drawing-model'});
    });

    test('retries an unconfirmed submission with the same key and only explicit regeneration creates a fresh key', async () => {
        const {assistant, message, call} = setupImage();
        listAssistantImageModels.mockResolvedValueOnce(['drawing-model']);
        waitForAssistantImageJob.mockResolvedValue(undefined);
        createAssistantImageJob.mockRejectedValueOnce(new TypeError('connection lost'))
            .mockResolvedValue({id: 'job1', status: 'QUEUED', model: 'drawing-model'});
        assistant.observeImageJob = jest.fn();
        await assistant.generateRequestedMaterial('42', message, call);
        const keys = createAssistantImageJob.mock.calls.map(args => args[1]);
        expect(keys).toEqual(['image-job:10:image-tool', 'image-job:10:image-tool']);
        wrapper.setState({messages: [{...message, imageJob: {id: 'job1', status: 'FAILED',
            reviewStatus: 'FAILED', provider: 'BAILIAN'}}]});
        await assistant.startImageJob('10', undefined, undefined, true);
        expect(createAssistantImageJob.mock.calls[2][1]).not.toBe(keys[0]);
        expect(wrapper.state('messages')[0].imageJob).toMatchObject({reviewStatus: 'PENDING', provider: null});
        expect(createAssistantImageJob.mock.calls[2][0].retryOfJobId).toBe('job1');
    });

    test('restores a durable task from conversation history without creating another generation', async () => {
        const {assistant, message} = setupImage();
        listAssistantImageJobs.mockResolvedValueOnce([{id: 'saved-job', assistantMessageId: '10',
            status: 'RUNNING', stage: 'REVIEWING', progress: 75, model: 'drawing-model'}]);
        assistant.observeImageJob = jest.fn();
        await assistant.restoreImageJobs('42', [message]);
        expect(wrapper.state('messages')[0].imageJob).toMatchObject({id: 'saved-job', stage: 'REVIEWING', progress: 75});
        expect(assistant.observeImageJob).toHaveBeenCalledWith(expect.objectContaining({id: 'saved-job'}), expect.anything());
        expect(createAssistantImageJob).not.toHaveBeenCalled();
    });

    test('detaches observers on unmount but sends cancellation only for an explicit stop', async () => {
        const {assistant} = setupImage();
        const observer = new AbortController();
        assistant.imagePollers.set('job1', observer);
        wrapper.unmount();
        expect(observer.signal.aborted).toBe(true);
        expect(cancelAssistantImageJob).not.toHaveBeenCalled();
        wrapper = shallow(<PlanetAiAssistant vm={new VM()} />, {disableLifecycleMethods: true});
        const next = setupImage();
        wrapper.setState({messages: [{...next.message, imageJob: {id: 'job2', status: 'RUNNING'}}]});
        next.assistant.imageRequests.set('10', {call: next.call});
        cancelAssistantImageJob.mockResolvedValueOnce({id: 'job2', status: 'CANCELLED'});
        await next.assistant.cancelImageJob('10');
        expect(cancelAssistantImageJob).toHaveBeenCalledWith('job2');
        expect(wrapper.state('messages')[0].imageJob.status).toBe('CANCELLED');
    });

    test('keeps the saved draft and precise error when a visual revision fails', async () => {
        const {assistant, message, call} = setupImage();
        const draft = new Blob(['<svg/>'], {type: 'image/svg+xml'});
        loadAssistantImageJobResult.mockResolvedValueOnce(draft);
        await assistant.observeImageJob({id: 'job1', status: 'FAILED', stage: 'REFINING', progress: 80,
            hasDraft: true, errorCode: 'ASSISTANT_OUTPUT_LIMIT', errorMessage: '输出达到预算上限'},
        {conversationId: '42', message, call});
        expect(loadAssistantImageJobResult).toHaveBeenCalledWith('job1', expect.anything(), true);
        expect(wrapper.state('messages')[0].imageJob).toMatchObject({draft, errorCode: 'ASSISTANT_OUTPUT_LIMIT'});
        expect(submitAssistantToolResults).not.toHaveBeenCalled();
    });

    test('pauses after bounded reconnect attempts and never recreates the interrupted task', async () => {
        const {assistant, message, call} = setupImage();
        waitForAssistantImageJob.mockResolvedValue(undefined);
        getAssistantImageJob.mockRejectedValue(new TypeError('offline'));
        await assistant.observeImageJob({id: 'job1', status: 'RUNNING', stage: 'DRAWING', progress: 40},
            {conversationId: '42', message, call});
        expect(getAssistantImageJob).toHaveBeenCalledTimes(5);
        expect(wrapper.state('messages')[0].imageJob).toMatchObject({status: 'RUNNING', connectionState: 'offline'});
        expect(createAssistantImageJob).not.toHaveBeenCalled();
    });

    test('restores completed material and reports the same successful task once', async () => {
        const {assistant, message, call} = setupImage();
        const image = {blob: new Blob(['svg']), destination: '新角色', apply: jest.fn().mockResolvedValue(undefined)};
        assistant.materialFromBlob = jest.fn(() => image);
        loadAssistantImageJobResult.mockResolvedValue(image.blob);
        submitAssistantToolResults.mockResolvedValue({});
        const job = {id: 'job1', status: 'SUCCEEDED', format: 'svg', model: 'drawing-model', hasResult: true,
            provider: 'BAILIAN', reviewStatus: 'SKIPPED'};
        const request = {conversationId: '42', message, call};
        await assistant.observeImageJob(job, request);
        await assistant.observeImageJob(job, request);
        expect(submitAssistantToolResults).toHaveBeenCalledTimes(1);
        expect(submitAssistantToolResults.mock.calls[0][2][0].result).toMatchObject({
            provider: 'BAILIAN', reviewStatus: 'SKIPPED', generated: true
        });
        expect(wrapper.state('messages')[0].material).toMatchObject({image, format: 'svg', jobId: 'job1'});
        await assistant.applyImage('10');
        await assistant.applyImage('10');
        expect(image.apply).toHaveBeenCalledTimes(1);
    });

    test('does not mistake local material success for a persisted tool receipt on restore', async () => {
        const {assistant, message, call} = setupImage();
        wrapper.setState({toolStates: {[call.id]: 'succeeded'}});
        listAssistantImageJobs.mockResolvedValueOnce([{id: 'job1', assistantMessageId: '10', status: 'SUCCEEDED',
            format: 'svg', model: 'drawing-model'}]);
        assistant.observeImageJob = jest.fn();
        await assistant.restoreImageJobs('42', [message]);
        expect(assistant.reportedImageJobs.has('job1')).toBe(false);
    });

    test('recovers a successful tool receipt whose response was lost by verifying saved history', async () => {
        const {assistant, message, call} = setupImage();
        assistant.materialFromBlob = jest.fn(() => ({blob: new Blob(['svg']), destination: '新角色'}));
        loadAssistantImageJobResult.mockResolvedValue(new Blob(['svg']));
        submitAssistantToolResults.mockRejectedValueOnce(Object.assign(new Error('已提交'), {status: 409}));
        loadAssistantMessages.mockResolvedValueOnce([{role: 'TOOL', toolResult: [{toolCallId: call.id,
            status: 'SUCCEEDED', result: {jobId: 'job1'}}]}]);
        await assistant.observeImageJob({id: 'job1', status: 'SUCCEEDED', format: 'svg'},
            {conversationId: '42', message, call});
        expect(assistant.reportedImageJobs.has('job1')).toBe(true);
        expect(wrapper.state('messages')[0].imageJob.connectionState).toBeNull();
    });

    test('keeps receipt submission recoverable when history does not confirm the completed job', async () => {
        const {assistant, message, call} = setupImage();
        assistant.materialFromBlob = jest.fn(() => ({blob: new Blob(['svg']), destination: '新角色'}));
        loadAssistantImageJobResult.mockResolvedValue(new Blob(['svg']));
        submitAssistantToolResults.mockRejectedValueOnce(new TypeError('offline'));
        loadAssistantMessages.mockResolvedValueOnce([]);
        await assistant.observeImageJob({id: 'job1', status: 'SUCCEEDED', format: 'svg'},
            {conversationId: '42', message, call});
        expect(assistant.reportedImageJobs.has('job1')).toBe(false);
        expect(wrapper.state('messages')[0].imageJob.connectionState).toBe('offline');
        expect(wrapper.state('messages')[0].material).toBeDefined();
    });

    test('adds a generated backdrop to the stage even when a sprite is selected', async () => {
        const {assistant} = setupImage();
        const stage = {id: 'stage', isStage: true, getName: () => '舞台'};
        const sprite = {id: 'sprite'};
        const vm = assistant.props.vm;
        vm.runtime = {targets: [stage, sprite]};
        vm.editingTarget = sprite;
        vm.addBackdrop = jest.fn(async () => {});
        vm.addCostume = jest.fn(async () => {});
        costumeUpload.mockImplementationOnce((data, mime, instance, resolve) => resolve([{md5: 'svg-id'}]));
        const blob = {type: 'image/svg+xml', arrayBuffer: async () => new ArrayBuffer(0)};
        const image = assistant.materialFromBlob(blob, {targetId: 'stage', destination: 'backdrop', name: '森林'});
        await image.apply();
        expect(vm.addBackdrop).toHaveBeenCalledWith('svg-id', expect.objectContaining({name: '森林'}));
        expect(vm.addCostume).not.toHaveBeenCalled();
    });

    test('imports a generated image as a new named sprite only after applying', async () => {
        const {assistant} = setupImage();
        const vm = assistant.props.vm;
        vm.runtime = {targets: []};
        vm.addSprite = jest.fn(async () => {});
        spriteUpload.mockImplementationOnce((data, mime, name, instance, resolve) => resolve('{"name":"女孩"}'));
        const blob = {type: 'image/svg+xml', arrayBuffer: async () => new ArrayBuffer(0)};
        const image = assistant.materialFromBlob(blob, {destination: 'sprite', name: '女孩'});
        expect(vm.addSprite).not.toHaveBeenCalled();
        await image.apply();
        expect(spriteUpload).toHaveBeenCalledWith(expect.any(ArrayBuffer), 'image/svg+xml', '女孩', vm,
            expect.any(Function), expect.any(Function));
        expect(vm.addSprite).toHaveBeenCalledWith('{"name":"女孩"}');
    });

    test('replaces an unavailable selection and sends the newly chosen model with the draft', async () => {
        wrapper.setState({conversationId: '42', input: '当前角色是谁？', selectedModel: 'retired'});
        listAssistantModels.mockResolvedValueOnce({defaultModel: 'first', models: ['first', 'second']});
        await wrapper.instance().loadModels();
        expect(wrapper.state('selectedModel')).toBe('first');
        const workspace = wrapper.find(AgentWorkspace).prop('workspace');
        workspace.onModelChange('second');
        expect(wrapper.state('input')).toBe('当前角色是谁？');
        streamAssistantMessage.mockResolvedValueOnce({message: {id: '89', role: 'ASSISTANT', toolCalls: []}});
        await workspace.onSend(wrapper.state('input'));
        const request = streamAssistantMessage.mock.calls[streamAssistantMessage.mock.calls.length - 1];
        expect(request[1]).toBe('当前角色是谁？');
        expect(request[6]).toBe('second');
    });

    test('retains authoritative model capabilities without guessing from an SVG model list', async () => {
        const details = [{id: 'deepseek-text', provider: 'BAILIAN', imageInput: false}];
        listAssistantModels.mockResolvedValueOnce({defaultModel: 'deepseek-text', models: ['deepseek-text'],
            modelDetails: details});
        await wrapper.instance().loadModels();
        expect(wrapper.find(AgentWorkspace).prop('workspace').modelDetails).toEqual(details);
        wrapper.setState({conversationId: '42', input: '参考这张图片'});
        await wrapper.instance().handleSend(undefined, 'deepseek-text', {name: 'reference.png'});
        expect(wrapper.state('errorCode')).toBe('AI_REFERENCE_MODEL_UNSUPPORTED');
        expect(wrapper.state('error')).toContain('选择支持图片输入的模型或移除参考图');
        expect(streamAssistantMessage).not.toHaveBeenCalled();
        expect(listAssistantImageModels).not.toHaveBeenCalled();
    });

    test('preserves a model directory failure rather than replacing it with a generic empty list', async () => {
        listAssistantModels.mockRejectedValueOnce(Object.assign(new Error('百炼业务空间无访问权限'),
            {code: 'AI_PROVIDER_FORBIDDEN', traceId: 'trace-catalog'}));
        await wrapper.instance().loadModels();
        expect(wrapper.state()).toMatchObject({modelError: '百炼业务空间无访问权限',
            modelErrorCode: 'AI_PROVIDER_FORBIDDEN', modelErrorTraceId: 'trace-catalog'});
    });

    test('does not dispatch an unpriced selected model or silently replace it', async () => {
        wrapper.setState({conversationId: '42', input: '保留这份描述', selectedModel: 'unpriced-model',
            modelDetails: [{id: 'unpriced-model', provider: 'BAILIAN', imageInput: true,
                billingStatus: 'MISSING_PRICE'}]});
        await expect(wrapper.instance().handleSend()).resolves.toBe(false);
        expect(wrapper.state('input')).toBe('保留这份描述');
        expect(wrapper.state('selectedModel')).toBe('unpriced-model');
        expect(wrapper.state('errorCode')).toBe('AI_PRICE_UNAVAILABLE');
        expect(streamAssistantMessage).not.toHaveBeenCalled();
    });
});
