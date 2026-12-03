import React from 'react';
import {shallow} from 'enzyme';
import VM from 'scratch-vm';
import PlanetAiAssistant from '../../../src/components/planet-ai-assistant/planet-ai-assistant';
import {
    streamAssistantMessage, streamAssistantToolResults, loadAssistantMessages
} from '../../../src/lib/planet-ai-assistant-api';
import {
    buildAssistantEditorContext, executeAssistantTool, previewAssistantTool
} from '../../../src/lib/planet-ai-tools';

jest.mock('scratch-vm', () => function MockVM () {});
jest.mock('../../../src/lib/planet-ai-assistant-api', () => ({
    streamAssistantMessage: jest.fn(),
    streamAssistantToolResults: jest.fn(),
    loadAssistantMessages: jest.fn(),
    listAssistantImageJobs: jest.fn().mockResolvedValue([])
}));
jest.mock('../../../src/lib/planet-ai-tools', () => ({
    buildAssistantEditorContext: jest.fn(),
    executeAssistantTool: jest.fn(),
    previewAssistantTool: jest.fn(),
    installAssistantFloatingInterface: jest.fn()
}));

const plan = id => ({id: `message-${id}`,
    role: 'ASSISTANT',
    content: '操作已准备好',
    toolCalls: [{id, name: 'workspace.edit', arguments: {targetId: 'sprite', revision: 'revision'}}]});
const invalid = () => {
    throw new Error('第 5 项：KEY_OPTION 不是当前菜单中的值');
};
const valid = {title: '编辑角色', description: '更新相机'};
const deferred = () => {
    let resolve;
    const promise = new Promise(done => {
        resolve = done;
    });
    return {promise, resolve};
};

describe('assistant validation recovery', () => {
    let wrapper;
    let assistant;
    let vm;
    let context;

    beforeEach(() => {
        jest.clearAllMocks();
        global.location = {pathname: '/'};
        global.window = {addEventListener: jest.fn(), removeEventListener: jest.fn()};
        context = {selectedTarget: {id: 'sprite', name: '角色'},
            capabilityBoundary: {tools: ['workspace.edit'], writeScope: 'EDIT_SELECTED_TARGET_AND_DECLARE_DATA'}};
        buildAssistantEditorContext.mockReturnValue(context);
        previewAssistantTool.mockReturnValue(valid);
        vm = new VM();
        vm.editingTarget = {id: 'sprite'};
        wrapper = shallow(<PlanetAiAssistant vm={vm} />, {disableLifecycleMethods: true});
        wrapper.setState({open: true, conversationId: '42', selectedModel: 'same-model'});
        assistant = wrapper.instance();
        assistant.loadQuota = jest.fn();
        assistant.refreshConversationList = jest.fn();
    });

    afterEach(() => {
        if (wrapper.exists()) wrapper.unmount();
        delete global.location;
        delete global.window;
    });

    test('valid workspace edits remain pending approval without another request or any VM writes', async () => {
        await assistant.readRequestedDetails('42', plan('valid'));
        expect(streamAssistantToolResults).not.toHaveBeenCalled();
        expect(executeAssistantTool).not.toHaveBeenCalled();
        expect(wrapper.state('toolRecoveries')).toEqual({});
    });

    test('a rejected preview continues the same conversation with a fresh snapshot and no writes', async () => {
        const original = plan('invalid');
        wrapper.setState({messages: [original]});
        previewAssistantTool.mockImplementation((unused, call) => (call.id === 'invalid' ? invalid() : valid));
        streamAssistantToolResults.mockResolvedValueOnce({message: plan('corrected')});
        await assistant.readRequestedDetails('42', original);
        expect(streamAssistantToolResults.mock.calls[0].slice(0, 4)).toEqual(['42', original.id, [{
            toolCallId: 'invalid',
            name: 'workspace.edit',
            status: 'FAILED',
            result: {phase: 'validation', applied: false},
            error: expect.stringContaining('KEY_OPTION')
        }], context]);
        expect(executeAssistantTool).not.toHaveBeenCalled();
        expect(wrapper.state('messages').slice(-1)[0]).toMatchObject(plan('corrected'));
        expect(wrapper.state('toolRecoveries').invalid.status).toBe('continued');
        expect(wrapper.state('toolStates').corrected).toBeUndefined();
    });

    test('limits automatic repairs to two and retains the last invalid plan for explicit continuation', async () => {
        previewAssistantTool.mockImplementation(invalid);
        streamAssistantToolResults.mockResolvedValueOnce({message: plan('second')})
            .mockResolvedValueOnce({message: plan('third')});
        await assistant.readRequestedDetails('42', plan('first'));
        expect(streamAssistantToolResults).toHaveBeenCalledTimes(2);
        expect(executeAssistantTool).not.toHaveBeenCalled();
        expect(wrapper.state('toolRecoveries').third).toMatchObject({status: 'paused'});
        expect(wrapper.state('toolStates').third).toBeUndefined();
    });

    test.each(['different-target', 'read-only', 'not-ready'])(
        '%s does not silently start a repair using a different or unavailable workspace', async mode => {
            previewAssistantTool.mockImplementation(invalid);
            if (mode === 'different-target') vm.editingTarget.id = 'other';
            else context.capabilityBoundary.tools = [];
            await assistant.readRequestedDetails('42', plan('invalid'));
            expect(streamAssistantToolResults).not.toHaveBeenCalled();
            expect(executeAssistantTool).not.toHaveBeenCalled();
            expect(wrapper.state('toolRecoveries').invalid.status).toBe('paused');
        });

    test('keeps all three automatic reads available when a validation repair is interleaved', async () => {
        const read = id => ({id: `message-${id}`, toolCalls: [{id, name: 'workspace.inspect'}]});
        executeAssistantTool.mockResolvedValue({status: 'SUCCEEDED', blocks: []});
        previewAssistantTool.mockImplementation((unused, call) => (call.id === 'invalid' ? invalid() : valid));
        streamAssistantToolResults.mockResolvedValueOnce({message: plan('invalid')})
            .mockResolvedValueOnce({message: read('read-2')})
            .mockResolvedValueOnce({message: read('read-3')})
            .mockResolvedValueOnce({message: plan('valid')});
        await assistant.readRequestedDetails('42', read('read-1'));
        expect(executeAssistantTool.mock.calls.map(args => args[1].id)).toEqual(['read-1', 'read-2', 'read-3']);
        expect(streamAssistantToolResults).toHaveBeenCalledTimes(4);
    });

    test('a disconnected repair retains its task and manual continuation never duplicates the receipt', async () => {
        const original = plan('invalid');
        wrapper.setState({messages: [original], input: ''});
        previewAssistantTool.mockImplementation(invalid);
        streamAssistantToolResults.mockRejectedValueOnce(new Error('连接中断'));
        await expect(assistant.readRequestedDetails('42', original)).rejects.toThrow('连接中断');
        expect(wrapper.state('toolStates').invalid).toBe('failed');
        expect(wrapper.state('toolRecoveries').invalid).toEqual({status: 'paused', error: '连接中断'});
        expect(wrapper.state('messages')[1]).toMatchObject({interrupted: true, streaming: false});
        streamAssistantMessage.mockResolvedValueOnce({message: plan('valid')});
        previewAssistantTool.mockReturnValue(valid);
        await assistant.handleRepairTool(original, original.toolCalls[0]);
        expect(streamAssistantToolResults).toHaveBeenCalledTimes(1);
        expect(streamAssistantMessage.mock.calls[0].slice(0, 3)).toEqual([
            '42', expect.stringContaining('继续处理当前任务'), context
        ]);
        expect(streamAssistantMessage.mock.calls[0][6]).toBe('same-model');
        expect(executeAssistantTool).not.toHaveBeenCalled();
    });

    test.each(['abort', 'unmount'])('%s stops a pending repair without installing its new plan', async mode => {
        const pending = deferred();
        const controller = new AbortController();
        previewAssistantTool.mockImplementation(invalid);
        streamAssistantToolResults.mockReturnValueOnce(pending.promise);
        const operation = assistant.readRequestedDetails('42', plan('invalid'), controller.signal);
        if (mode === 'abort') controller.abort();
        else wrapper.unmount();
        pending.resolve({message: plan('later')});
        if (mode === 'abort') await expect(operation).rejects.toThrow('已停止生成');
        else await operation;
        expect(streamAssistantToolResults).toHaveBeenCalledTimes(1);
        expect(executeAssistantTool).not.toHaveBeenCalled();
        if (mode === 'abort') {
            expect(wrapper.state('messages').some(row => row.id === 'message-later')).toBe(false);
            expect(wrapper.state('messages')[0]).toMatchObject({streaming: false, interrupted: true, stopped: true});
            expect(wrapper.state('toolRecoveries').invalid.status).toBe('paused');
        }
    });

    test('failed validation at confirmation continues with a new plan without applying it', async () => {
        const original = plan('old');
        executeAssistantTool.mockImplementationOnce((unused, call, phase) => {
            phase('script');
            throw new Error('工作区已变化');
        });
        streamAssistantToolResults.mockResolvedValueOnce({message: plan('new')});
        await assistant.handleTool(original, original.toolCalls[0], true);
        expect(executeAssistantTool).toHaveBeenCalledTimes(1);
        expect(streamAssistantToolResults.mock.calls[0][2][0]).toMatchObject({
            status: 'FAILED', result: {phase: 'validation', applied: false}
        });
        expect(wrapper.state('toolStates').new).toBeUndefined();
        expect(wrapper.state('toolRecoveries').old.status).toBe('continued');
    });

    test.each(['different-target', 'read-only'])(
        'confirmation after %s does not request automatic planning in the new workspace', async mode => {
            const original = plan('old');
            executeAssistantTool.mockImplementationOnce((unused, call, phase) => {
                phase('script');
                if (mode === 'different-target') vm.editingTarget.id = 'other';
                else context.capabilityBoundary.tools = [];
                throw new Error('工作区不可写');
            });
            streamAssistantToolResults.mockResolvedValueOnce({message: {id: 'ack', toolCalls: []}});
            await assistant.handleTool(original, original.toolCalls[0], true);
            expect(streamAssistantToolResults.mock.calls[0][2][0]).toMatchObject({
                status: 'FAILED', result: {phase: 'script'}
            });
            expect(wrapper.state('toolRecoveries').old.status).toBe('paused');
            expect(assistant.validationRepairCount).toBe(0);
        });

    test('confirmation does not reset the repair budget already used by the same user request', async () => {
        previewAssistantTool.mockImplementation((unused, call) => (call.id === 'valid' ? valid : invalid()));
        streamAssistantToolResults.mockResolvedValueOnce({message: plan('second')})
            .mockResolvedValueOnce({message: plan('valid')});
        await assistant.readRequestedDetails('42', plan('first'));
        executeAssistantTool.mockImplementationOnce((unused, call, phase) => {
            phase('script');
            throw new Error('工作区已变化');
        });
        streamAssistantToolResults.mockResolvedValueOnce({message: {id: 'ack', toolCalls: []}});
        const original = plan('valid');
        await assistant.handleTool(original, original.toolCalls[0], true);
        const receipts = streamAssistantToolResults.mock.calls.map(args => args[2][0]);
        expect(receipts.filter(item => item.result.phase === 'validation')).toHaveLength(2);
        expect(receipts[2].result).toEqual({phase: 'script'});
        expect(assistant.validationRepairCount).toBe(2);
        expect(wrapper.state('toolRecoveries').valid.status).toBe('paused');
    });

    test('an execution error after entering apply is not misreported as a safe preflight failure', async () => {
        const original = plan('apply-error');
        executeAssistantTool.mockImplementationOnce((unused, call, phase) => {
            phase('apply');
            throw new Error('应用失败');
        });
        streamAssistantToolResults.mockResolvedValueOnce({message: {id: 'ack', toolCalls: []}});
        await assistant.handleTool(original, original.toolCalls[0], true);
        expect(streamAssistantToolResults.mock.calls[0][2][0]).toMatchObject({
            status: 'FAILED', result: {phase: 'apply'}
        });
        expect(wrapper.state('toolRecoveries')['apply-error']).toBeUndefined();
    });

    test('history restores an interrupted validation task without replaying receipts or requests', async () => {
        const original = plan('invalid');
        loadAssistantMessages.mockResolvedValueOnce([original, {role: 'TOOL',
            toolResult: [{
                toolCallId: 'invalid',
                name: 'workspace.edit',
                status: 'FAILED',
                result: {phase: 'validation', applied: false},
                error: '无效菜单'
            }]}]);
        assistant.rememberConversation = jest.fn();
        await assistant.selectConversation('42');
        expect(wrapper.state('toolRecoveries').invalid).toEqual({status: 'paused', error: '无效菜单'});
        expect(assistant.validationRepairCount).toBe(1);
        expect(streamAssistantToolResults).not.toHaveBeenCalled();
        expect(streamAssistantMessage).not.toHaveBeenCalled();
        expect(executeAssistantTool).not.toHaveBeenCalled();
    });
});
