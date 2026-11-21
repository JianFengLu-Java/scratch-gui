import React from 'react';
import {shallow} from 'enzyme';
import VM from 'scratch-vm';

import PlanetAiAssistant from '../../../src/components/planet-ai-assistant/planet-ai-assistant';
import AgentWorkspace from '../../../src/components/planet-ai-assistant/agent-workspace';
import {listAssistantModels, streamAssistantMessage, submitAssistantToolResults} from '../../../src/lib/planet-ai-assistant-api';
import {executeAssistantTool} from '../../../src/lib/planet-ai-tools';
import DockPanel from '../../../src/components/editor-dock/dock-panel';

jest.mock('scratch-vm', () => function VM () {});
jest.mock('../../../src/lib/planet-ai-assistant-api', () => ({
    createAssistantConversation: jest.fn(),
    listAssistantConversations: jest.fn(),
    listAssistantModels: jest.fn(),
    loadAssistantMessages: jest.fn(),
    streamAssistantMessage: jest.fn(),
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
        global.location = {pathname: '/'};
        wrapper = shallow(<PlanetAiAssistant vm={new VM()} />, {disableLifecycleMethods: true});
        wrapper.setState({open: true});
    });

    afterEach(() => {
        wrapper.unmount();
        delete global.location;
    });

    test('uses the shared conversation shell and lets starter prompts seed the composer', () => {
        expect(wrapper.find(DockPanel).prop('appearance')).toBe('conversation');
        const workspace = wrapper.find(AgentWorkspace).prop('workspace');
        workspace.onInput(workspace.prompts[0].prompt);
        expect(wrapper.state('input')).toBe(workspace.prompts[0].prompt);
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
        expect(wrapper.state('messages')).toEqual([previous, expect.objectContaining({content: '下一步'}), final]);
        expect(wrapper.state('sending')).toBe(false);
    });

    test('awaits network and extension results before presenting the next workspace edit', async () => {
        const plan = (id, name) => ({id, toolCalls: [{id, name}]});
        const network = plan('1', 'network.read_url');
        const extension = plan('2', 'extensions.import_url');
        const edit = plan('3', 'workspace.edit');
        executeAssistantTool.mockResolvedValueOnce({status: 'SUCCEEDED', text: 'extension docs'})
            .mockResolvedValueOnce({status: 'SUCCEEDED', extensionIds: ['demo']});
        submitAssistantToolResults.mockResolvedValueOnce({message: extension}).mockResolvedValueOnce({message: edit});
        await wrapper.instance().readRequestedDetails('42', network);
        expect(submitAssistantToolResults.mock.calls.slice(-2).map(call => call[2][0].result)).toEqual([
            {status: 'SUCCEEDED', text: 'extension docs'}, {status: 'SUCCEEDED', extensionIds: ['demo']}
        ]);
        expect(wrapper.state('toolStates')).toEqual({'1': 'succeeded', '2': 'succeeded'});
        expect(wrapper.state('messages').slice(-1)).toEqual([edit]);
    });

    test('keeps image requests, results and failures in their conversation', async () => {
        wrapper.setState({conversationId: '42', messages: [{id: '10', role: 'ASSISTANT', content: '之前的消息'}]});
        const assistant = wrapper.instance();
        const image = {destination: '角色', apply: jest.fn().mockResolvedValue(undefined)};
        assistant.generateImage = jest.fn().mockResolvedValueOnce(image).mockRejectedValueOnce(new Error('尚未开通模型'));
        const reference = {name: 'sample.png'};
        expect(await assistant.handleImageSend('参考图', 'vision', reference, 'svg')).toBe(true);
        const rows = wrapper.state('messages');
        expect(rows[1]).toMatchObject({role: 'USER', reference});
        expect(rows[2].material).toMatchObject({image, format: 'svg'});
        await assistant.applyImage(rows[2].id);
        expect(assistant.withMaterialTurns('42', [rows[0]])[2].material.applied).toBe(true);
        expect(assistant.withMaterialTurns('43', [])).toEqual([]);
        expect(await assistant.handleImageSend('重试内容', 'other', reference, 'png')).toBe(false);
        expect(wrapper.state('messages').slice(-1)[0].content).toBe('尚未开通模型');
        expect(wrapper.state('input')).toBe('重试内容');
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
});
