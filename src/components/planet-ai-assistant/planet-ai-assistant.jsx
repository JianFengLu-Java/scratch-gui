/* eslint-disable react/jsx-no-literals, react/jsx-no-bind, react/jsx-handler-names, react/jsx-max-props-per-line */
import PropTypes from 'prop-types';
import React from 'react';
import {HistoryIcon} from 'lucide-react';
import AgentWorkspace from './agent-workspace.jsx';
import VM from 'scratch-vm';

import DockPanel from '../editor-dock/dock-panel.jsx';
import {
    createAssistantConversation,
    listAssistantConversations,
    listAssistantModels,
    getAssistantQuota,
    listAssistantImageModels,
    generateAssistantImage,
    createAssistantImageJob,
    getAssistantImageJob,
    listAssistantImageJobs,
    cancelAssistantImageJob,
    loadAssistantImageJobResult,
    waitForAssistantImageJob,
    loadAssistantArtwork,
    loadAssistantMessages,
    streamAssistantMessage,
    streamAssistantToolResults,
    submitAssistantToolResults
} from '../../lib/planet-ai-assistant-api';
import {
    buildAssistantEditorContext,
    executeAssistantTool,
    installAssistantFloatingInterface,
    previewAssistantTool
} from '../../lib/planet-ai-tools';
import {PLANET_AI_ASSISTANT_STATE_EVENT} from '../../lib/editor-dock-events';

import styles from './planet-ai-assistant.css';

const STARTER_PROMPTS = [
    {label: '编写动画', prompt: '让角色点击绿旗后移动并旋转'},
    {label: '检查脚本', prompt: '检查当前脚本有没有逻辑问题'},
    {label: '绘制角色', prompt: '画一只戴着护目镜、背着邮差包的橘色小狐狸，创建为角色'},
    {label: '生成造型', prompt: '给当前角色画一个适合它的探险家造型'},
    {label: '绘制背景', prompt: '为舞台画一幅傍晚的森林背景，远处有山，近处有一条溪流'}
];
const MAX_VALIDATION_REPAIRS = 2;
const MAX_AUTOMATIC_READS = 3;

const projectIdFromRoute = () => {
    const match = location.pathname.match(/^\/create\/(\d+)\/(?:editor|fullscreen)\/?$/);
    return match ? match[1] : null;
};

const localMessage = (role, content) => ({
    id: `local-${Date.now()}-${Math.random()}`,
    role,
    content,
    toolCalls: []
});

const toolStatesFromMessages = messages => messages.reduce((states, message) => {
    if (message.role !== 'TOOL' || !Array.isArray(message.toolResult)) return states;
    message.toolResult.forEach(result => {
        states[result.toolCallId] = String(result.status || 'FAILED').toLowerCase();
    });
    return states;
}, {});

const toolRecoveriesFromMessages = messages => messages.reduce((recoveries, message, index) => {
    if (message.role !== 'TOOL' || !Array.isArray(message.toolResult)) return recoveries;
    for (const item of message.toolResult) {
        if (item.name !== 'workspace.edit' || item.status !== 'FAILED' || !item.result ||
            item.result.phase !== 'validation' || item.result.applied !== false) continue;
        const continued = messages.slice(index + 1).some(row => row.role === 'USER' ||
            (row.role === 'ASSISTANT' && row.toolCalls && row.toolCalls.some(call => call.name === 'workspace.edit')));
        recoveries[item.toolCallId] = {status: continued ? 'continued' : 'paused', error: item.error || ''};
    }
    return recoveries;
}, {});

const validationRepairsFromMessages = messages => messages.reduce((count, message) => {
    if (message.role === 'USER') return 0;
    if (message.role !== 'TOOL' || !Array.isArray(message.toolResult)) return count;
    return Math.min(MAX_VALIDATION_REPAIRS, count + message.toolResult.filter(item =>
        item.name === 'workspace.edit' && item.status === 'FAILED' && item.result &&
        item.result.phase === 'validation' && item.result.applied === false).length);
}, 0);

const validationReceipt = (call, error) => ({
    toolCallId: call.id,
    name: call.name,
    status: 'FAILED',
    result: {phase: 'validation', applied: false},
    error: String(error).slice(0, 500)
});

const imageReceiptRecorded = (messages, call, job) => messages.some(message =>
    message.role === 'TOOL' && Array.isArray(message.toolResult) && message.toolResult.some(result =>
        result.toolCallId === call.id && result.status === 'SUCCEEDED' && result.result &&
        String(result.result.jobId) === String(job.id)));

class PlanetAiAssistant extends React.Component {
    constructor (props) {
        super(props);
        this.projectId = projectIdFromRoute();
        this.state = {
            open: false,
            historyOpen: false,
            loadingHistory: false,
            sending: false,
            conversations: [],
            models: [],
            modelDetails: [],
            selectedModel: null,
            modelError: null,
            modelErrorCode: null,
            modelErrorTraceId: null,
            quota: null,
            quotaError: null,
            quotaLoading: false,
            conversationId: null,
            messages: [],
            draftVersion: 0,
            input: '',
            error: null,
            errorCode: null,
            errorTraceId: null,
            toolStates: {},
            toolPhases: {},
            toolRecoveries: {}
        };
        this.historyRequest = 0;
        this.validationRepairCount = 0;
        this.materials = new Map();
        this.imagePollers = new Map();
        this.imageRequests = new Map();
        this.startingImageJobs = new Set();
        this.reportedImageJobs = new Set();
        this.handleSend = this.handleSend.bind(this);
        this.handleToggleHistory = this.handleToggleHistory.bind(this);
        this.open = this.open.bind(this);
        this.close = this.close.bind(this);
        this.toggle = this.toggle.bind(this);
        this.newConversation = this.newConversation.bind(this);
        this.publishDockState = this.publishDockState.bind(this);
        this.handleWindowFocus = this.handleWindowFocus.bind(this);
    }

    componentDidMount () {
        window.addEventListener('focus', this.handleWindowFocus);
        this.uninstallFloatingInterface = installAssistantFloatingInterface({
            readBlockData: (args = {}) => executeAssistantTool(this.props.vm, {name: 'workspace.inspect',
                arguments: {...args, part: args.part || 'extensionBlocks', targetId: this.props.vm.editingTarget.id}}),
            open: this.open,
            close: this.close,
            toggle: this.toggle,
            newConversation: this.newConversation
        });
        this.publishDockState();
    }

    componentDidUpdate (previousProps, previousState) {
        if (this.state.open !== previousState.open) this.publishDockState();
    }

    componentWillUnmount () {
        window.removeEventListener('focus', this.handleWindowFocus);
        this.historyRequest++;
        this.disposed = true;
        if (this.pendingTurn) this.pendingTurn.abort();
        this.detachImageJobs();
        if (this.uninstallFloatingInterface) this.uninstallFloatingInterface();
    }

    open () {
        this.setState({open: true});
        this.loadModels();
        this.loadQuota();
        if (!this.pendingTurn && !this.state.sending &&
            this.state.conversations.length === 0 && !this.state.loadingHistory) {
            this.loadHistory();
        }
    }

    handleWindowFocus () {
        if (this.state.open) {
            this.loadQuota();
            if (this.state.conversationId && !this.state.loadingHistory) {
                this.restoreImageJobs(this.state.conversationId, this.state.messages);
            }
        }
    }

    async loadQuota () {
        if (this.loadingQuota || this.disposed) return;
        this.loadingQuota = true;
        this.setState({quotaLoading: true});
        try {
            const quota = await getAssistantQuota();
            if (!this.disposed) this.setState({quota, quotaError: null});
        } catch (error) {
            if (!this.disposed) this.setState({quotaError: error.message || '额度暂时无法加载'});
        } finally {
            this.loadingQuota = false;
            if (!this.disposed) this.setState({quotaLoading: false});
        }
    }

    async loadModels () {
        if (this.loadingModels) return;
        this.loadingModels = true;
        try {
            const {models, defaultModel, modelDetails = []} = await listAssistantModels();
            if (this.disposed) return;
            let saved;
            try {
                saved = localStorage.getItem('planet-ai-model');
            } catch { /* storage unavailable */ }
            this.setState(previous => ({models,
                modelDetails: Array.isArray(modelDetails) ? modelDetails : [],
                modelError: null,
                modelErrorCode: null,
                modelErrorTraceId: null,
                selectedModel:
                [previous.selectedModel, saved, defaultModel].find(id => models.includes(id))}));
        } catch (error) {
            if (!this.disposed) {
                this.setState({modelError: error.message || '模型列表暂时无法加载',
                    modelErrorCode: error.code || null,
                    modelErrorTraceId: error.traceId || null});
            }
        } finally {
            this.loadingModels = false;
        }
    }

    selectModel (id) {
        if (!this.state.models.includes(id) || this.state.sending || this.pendingTurn) return;
        this.setState({selectedModel: id});
        try {
            localStorage.setItem('planet-ai-model', id);
        } catch { /* storage unavailable */ }
    }

    close () {
        this.setState({open: false, historyOpen: false});
    }

    toggle () {
        if (this.state.open) this.close();
        else this.open();
    }

    publishDockState () {
        window.dispatchEvent(new CustomEvent(PLANET_AI_ASSISTANT_STATE_EVENT, {
            detail: {open: this.state.open}
        }));
    }

    handleToggleHistory () {
        this.setState(previous => ({
            historyOpen: !previous.historyOpen
        }));
    }

    async loadHistory () {
        const request = ++this.historyRequest;
        this.setState({loadingHistory: true, error: null});
        try {
            const page = await listAssistantConversations(this.projectId);
            if (request !== this.historyRequest) return;
            const conversations = page.items || [];
            const saved = localStorage.getItem(this.storageKey());
            const selected = conversations.find(item => item.id === saved) || conversations[0];
            this.setState({
                conversations,
                loadingHistory: false,
                conversationId: selected ? selected.id : null
            });
            if (selected) await this.selectConversation(selected.id);
        } catch (error) {
            this.setState({loadingHistory: false, error: error.message});
        }
    }

    async newConversation () {
        if (this.pendingTurn || this.state.sending || this.state.loadingHistory) return;
        this.detachImageJobs();
        this.setState({loadingHistory: true, error: null, historyOpen: false});
        try {
            const conversation = await createAssistantConversation(this.projectId);
            this.rememberConversation(conversation.id);
            this.validationRepairCount = 0;
            this.setState(previous => ({
                loadingHistory: false,
                toolStates: {},
                toolPhases: {},
                toolRecoveries: {},
                conversationId: conversation.id,
                draftVersion: previous.draftVersion + 1,
                input: '',
                messages: [],
                conversations: [conversation, ...previous.conversations.filter(
                    item => item.id !== conversation.id
                )]
            }));
            return conversation;
        } catch (error) {
            this.setState({loadingHistory: false, error: error.message});
        }
    }

    async selectConversation (conversationId) {
        if (this.pendingTurn || this.state.sending) return;
        this.detachImageJobs();
        const request = ++this.historyRequest;
        this.setState(previous => ({conversationId,
            messages: [],
            loadingHistory: true,
            error: null,
            input: '',
            draftVersion: previous.draftVersion + 1}));
        this.rememberConversation(conversationId);
        try {
            const messages = await loadAssistantMessages(conversationId);
            if (request !== this.historyRequest) return;
            this.validationRepairCount = validationRepairsFromMessages(messages);
            this.setState({
                messages: messages.map(row => ({...row, material: this.materials.get(row.id)})),
                toolStates: toolStatesFromMessages(messages),
                toolRecoveries: toolRecoveriesFromMessages(messages),
                toolPhases: messages.filter(row => Array.isArray(row.toolResult))
                    .reduce((phases, row) => {
                        row.toolResult.forEach(item => {
                            if (item.result && item.result.phase) phases[item.toolCallId] = item.result.phase;
                        });
                        return phases;
                    }, {}),
                loadingHistory: false,
                historyOpen: false
            });
            await this.restoreImageJobs(conversationId, messages);
        } catch (error) {
            if (request === this.historyRequest) this.setState({loadingHistory: false, error: error.message});
        }
    }

    async ensureConversation () {
        if (this.state.conversationId) return this.state.conversationId;
        const conversation = await createAssistantConversation(this.projectId);
        if (!this.disposed) {
            this.rememberConversation(conversation.id);
            this.setState({conversationId: conversation.id});
        }
        return conversation.id;
    }

    async handleSend (prompt = this.state.input, model = this.state.selectedModel, reference = null) {
        const content = prompt.trim();
        if (!content || this.pendingTurn || this.state.sending || this.state.loadingHistory) return;
        const details = this.state.modelDetails.find(item => item.id === model);
        if (details && ['MISSING_PRICE', 'DISABLED'].includes(details.billingStatus)) {
            this.setState({error: details.billingStatus === 'DISABLED' ?
                '当前模型的金币计费已停用，请联系管理员配置后刷新模型列表。' :
                '当前模型尚未配置金币计费，请联系管理员配置后刷新模型列表。',
            errorCode: 'AI_PRICE_UNAVAILABLE',
            errorTraceId: null});
            return false;
        }
        const controller = new AbortController();
        this.validationRepairCount = 0;
        this.pendingTurn = controller;
        const user = {...localMessage('USER', content), reference};
        const reply = {...localMessage('ASSISTANT', ''), streaming: true, startedAt: Date.now()};
        this.setState(previous => ({
            input: '',
            sending: true,
            error: null,
            errorCode: null,
            errorTraceId: null,
            messages: [...previous.messages, user]
        }));
        try {
            const conversationId = await this.ensureConversation();
            const context = buildAssistantEditorContext(this.props.vm);
            if (context.selectedTarget) reply.contextName = context.selectedTarget.name;
            this.setState(previous => ({messages: [...previous.messages, {...reply}]}));
            let referenceImage;
            if (reference) {
                if (details && details.imageInput === false) {
                    const error = new Error('所选模型不支持参考图，请选择支持图片输入的模型或移除参考图');
                    error.code = 'AI_REFERENCE_MODEL_UNSUPPORTED';
                    throw error;
                }
                referenceImage = await new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(reader.result);
                    reader.onerror = () => reject(new Error('无法读取参考图'));
                    reader.readAsDataURL(reference);
                });
            }
            const turn = await streamAssistantMessage(conversationId, content, context,
                delta => {
                    if (controller.signal.aborted || this.disposed) return;
                    reply.content += delta;
                    const snapshot = {...reply};
                    this.setState(previous => ({
                        messages: [...previous.messages.filter(m => m.id !== reply.id), snapshot]
                    }));
                }, controller.signal, () => {
                    if (controller.signal.aborted || this.disposed) return;
                    reply.reasoningStarted = true;
                    this.setState(previous => ({
                        messages: previous.messages.map(m => (m.id === reply.id ? {...m, reasoningStarted: true} : m))
                    }));
                }, model, kind => {
                    if (controller.signal.aborted || this.disposed) return;
                    reply.artworkStarted = kind === 'backdrop' ? context.stageSize : {};
                    this.setState(previous => ({
                        messages: previous.messages.map(m => (m.id === reply.id ?
                            {...m, artworkStarted: reply.artworkStarted} : m))
                    }));
                }, referenceImage, delta => {
                    if (controller.signal.aborted || this.disposed) return;
                    reply.reasoningStarted = true;
                    reply.reasoningContent = (reply.reasoningContent || '') + delta;
                    this.setState(previous => ({
                        messages: previous.messages.map(m => (m.id === reply.id ? {...reply} : m))
                    }));
                });
            if (!this.disposed) {
                this.setState(previous => ({
                    messages: [...previous.messages.filter(m => m.id !== reply.id),
                        {
                            ...turn.message,
                            clientId: reply.id,
                            contextName: reply.contextName,
                            startedAt: reply.startedAt,
                            finishedAt: Date.now(),
                            reasoningStarted: reply.reasoningStarted,
                            reasoningContent: reply.reasoningContent
                        }]
                }));
                await this.readRequestedDetails(conversationId, turn.message, controller.signal, reference);
                this.refreshConversationList();
                return true;
            }
        } catch (error) {
            if (!this.disposed) {
                this.setState(previous => ({
                    error: controller.signal.aborted ? '已停止生成' : error.message,
                    errorCode: error.code || null,
                    errorTraceId: error.traceId || null,
                    input: error.validationRepair ? previous.input : previous.input || content,
                    messages: previous.messages.map(m => (m.id === reply.id ? {
                        ...m,
                        streaming: false,
                        interrupted: true,
                        stopped: controller.signal.aborted,
                        finishedAt: Date.now()
                    } : m))
                }));
            }
        } finally {
            this.pendingTurn = null;
            if (!this.disposed) this.setState({sending: false});
            this.loadQuota();
        }
    }

    async continueWithToolResults (conversationId, message, results, context, signal) {
        const reply = {
            ...localMessage('ASSISTANT', ''),
            streaming: true,
            startedAt: Date.now(),
            contextName: context.selectedTarget && context.selectedTarget.name
        };
        const update = () => {
            if (this.disposed || (signal && signal.aborted)) return;
            this.setState(previous => ({
                messages: previous.messages.map(row => (row.id === reply.id ? {...reply} : row))
            }));
        };
        this.setState(previous => ({messages: [...previous.messages, {...reply}]}));
        try {
            const turn = await streamAssistantToolResults(conversationId, message.id, results, context,
                delta => {
                    reply.content += delta;
                    update();
                }, signal,
                () => {
                    reply.reasoningStarted = true;
                    update();
                },
                kind => {
                    reply.artworkStarted = kind === 'backdrop' ? context.stageSize : {};
                    update();
                },
                delta => {
                    reply.reasoningStarted = true;
                    reply.reasoningContent = (reply.reasoningContent || '') + delta;
                    update();
                });
            if (signal && signal.aborted) {
                const stopped = new Error('已停止生成');
                stopped.name = 'AbortError';
                throw stopped;
            }
            if (!this.disposed && !(signal && signal.aborted)) {
                this.setState(previous => ({
                    messages: previous.messages.map(row => (row.id === reply.id ? {
                        ...turn.message,
                        clientId: reply.id,
                        contextName: reply.contextName,
                        startedAt: reply.startedAt,
                        finishedAt: Date.now(),
                        reasoningStarted: reply.reasoningStarted,
                        reasoningContent: reply.reasoningContent
                    } : row))
                }));
            }
            return turn;
        } catch (error) {
            if (!this.disposed) {
                this.setState(previous => ({
                    messages: previous.messages.map(row => (row.id === reply.id ? {
                        ...row,
                        streaming: false,
                        interrupted: true,
                        stopped: Boolean(signal && signal.aborted),
                        finishedAt: Date.now()
                    } : row))
                }));
            }
            throw error;
        }
    }

    async readRequestedDetails (conversationId, message, signal, reference) {
        let reads = 0;
        const seen = new Set();
        for (;;) {
            if (this.disposed || (signal && signal.aborted)) return;
            const call = message.toolCalls && message.toolCalls[0];
            if (!call || seen.has(call.id)) return;
            seen.add(call.id);
            if (call && call.name === 'assets.generate_image' && !this.disposed && !(signal && signal.aborted)) {
                await this.generateRequestedMaterial(conversationId, message, call, reference, signal);
                return;
            }
            if (call.name === 'workspace.edit') {
                const preview = this.describeTool(call);
                if (preview.valid || this.state.toolStates[call.id]) return;
                const context = buildAssistantEditorContext(this.props.vm);
                if (!this.canRepairTool(call, context) || this.validationRepairCount >= MAX_VALIDATION_REPAIRS) {
                    this.setToolRecovery(call.id, 'paused', preview.description);
                    return;
                }
                this.validationRepairCount++;
                this.setToolRecovery(call.id, 'repairing', preview.description);
                this.setToolState(call.id, 'failed');
                this.setState(previous => ({toolPhases: {...previous.toolPhases, [call.id]: 'script'}}));
                try {
                    const next = await this.continueWithToolResults(conversationId, message,
                        [validationReceipt(call, preview.description)], context, signal);
                    if (this.disposed || (signal && signal.aborted)) {
                        this.setToolRecovery(call.id, 'paused', preview.description);
                        return;
                    }
                    const continued = next.message.toolCalls && next.message.toolCalls.length > 0;
                    this.setToolRecovery(call.id, continued ? 'continued' : 'paused', preview.description);
                    message = next.message;
                } catch (error) {
                    this.setToolRecovery(call.id, 'paused', error.message || preview.description);
                    error.validationRepair = true;
                    throw error;
                }
                continue;
            }
            if (!call || !['workspace.inspect', 'extensions.enable_builtin',
                'extensions.import_url', 'network.read_url'].includes(call.name) ||
                reads >= MAX_AUTOMATIC_READS) return;
            reads++;
            this.setToolState(call.id, 'running');
            let result;
            try {
                result = await executeAssistantTool(this.props.vm, call, () => {}, signal);
            } catch (error) {
                result = {status: 'FAILED', error: error.message};
            }
            this.setToolState(call.id, result.status.toLowerCase());
            const next = await this.continueWithToolResults(conversationId, message, [{
                toolCallId: call.id,
                name: call.name,
                status: result.status,
                result: result.status === 'SUCCEEDED' ? result : null,
                error: result.error || null
            }], buildAssistantEditorContext(this.props.vm), signal);
            if (this.disposed || (signal && signal.aborted)) return;
            message = next.message;
        }
    }

    canRepairTool (call, context) {
        const target = this.props.vm.editingTarget;
        const tools = context.capabilityBoundary && context.capabilityBoundary.tools;
        return target && call.arguments && call.arguments.targetId === target.id &&
            Array.isArray(tools) && tools.includes('workspace.edit');
    }

    async handleTool (message, toolCall, accepted) {
        if (this.pendingTurn || this.state.sending || this.state.toolStates[toolCall.id]) return;
        this.setState({sending: true});
        this.setToolState(toolCall.id, 'running');
        let result;
        let phase;
        let validationFailed = false;
        try {
            if (accepted) {
                result = await executeAssistantTool(this.props.vm, toolCall, step => {
                    phase = step;
                    this.setState(previous => ({toolPhases: {...previous.toolPhases, [toolCall.id]: step}}));
                });
            } else {
                result = {status: 'CANCELLED'};
            }
        } catch (error) {
            result = {status: 'FAILED', error: error.message || String(error)};
            validationFailed = toolCall.name === 'workspace.edit' && phase === 'script';
            if (validationFailed) this.setToolRecovery(toolCall.id, 'repairing', result.error);
            else this.setState({error: result.error});
        }
        this.setToolState(toolCall.id, result.status.toLowerCase());
        const controller = new AbortController();
        this.pendingTurn = controller;
        try {
            const context = buildAssistantEditorContext(this.props.vm);
            const repairable = validationFailed && this.canRepairTool(toolCall, context) &&
                this.validationRepairCount < MAX_VALIDATION_REPAIRS;
            if (validationFailed && !repairable) this.setToolRecovery(toolCall.id, 'paused', result.error);
            if (repairable) this.validationRepairCount++;
            const turn = await this.continueWithToolResults(
                this.state.conversationId,
                message,
                [repairable ? validationReceipt(toolCall, result.error) : {
                    toolCallId: toolCall.id,
                    name: toolCall.name,
                    status: result.status,
                    result: result.status === 'SUCCEEDED' ? result : phase ? {phase} : null,
                    error: result.error || null
                }],
                context, controller.signal
            );
            if (repairable) {
                const continued = turn.message.toolCalls && turn.message.toolCalls.length > 0;
                this.setToolRecovery(toolCall.id, continued ? 'continued' : 'paused', result.error);
            }
            await this.readRequestedDetails(this.state.conversationId, turn.message, controller.signal);
        } catch (error) {
            if (validationFailed) this.setToolRecovery(toolCall.id, 'paused', error.message || result.error);
            if (!this.disposed) this.setState({error: controller.signal.aborted ? '已停止生成' : error.message});
        } finally {
            this.pendingTurn = null;
            if (!this.disposed) this.setState({sending: false});
            this.loadQuota();
        }
    }

    setToolState (toolCallId, value) {
        this.setState(previous => ({
            toolStates: {...previous.toolStates, [toolCallId]: value}
        }));
    }

    setToolRecovery (toolCallId, status, error) {
        if (this.disposed) return;
        this.setState(previous => ({
            toolRecoveries: {...previous.toolRecoveries, [toolCallId]: {status, error}}
        }));
    }

    async handleRepairTool (message, call) {
        if (this.pendingTurn || this.state.sending || this.state.loadingHistory || call.name !== 'workspace.edit' ||
            ['succeeded', 'cancelled'].includes(this.state.toolStates[call.id])) return;
        const previous = this.state.toolRecoveries[call.id];
        const error = (previous && previous.error) || this.describeTool(call).description;
        this.setToolRecovery(call.id, 'repairing', error);
        // A receipt may already be committed even when its stream disconnected.
        // An explicit follow-up keeps the conversation without resubmitting it.
        const sent = await this.handleSend(`继续处理当前任务。请检查当前工作区，修正尚未完成的积木操作，` +
            `保留已完成内容，不要重复执行原计划。原计划 ${message.id}；校验信息：${String(error).slice(0, 500)}。` +
            '请生成修正后的操作，等待我确认后再应用。');
        this.setToolRecovery(call.id, sent ? 'continued' : 'paused', error);
    }

    async refreshConversationList () {
        try {
            const page = await listAssistantConversations(this.projectId);
            this.setState({conversations: page.items || []});
        } catch (error) {
            // History refresh is best effort; the active turn has already been persisted.
        }
    }

    rememberConversation (id) {
        localStorage.setItem(this.storageKey(), id);
    }

    storageKey () {
        return `planet-ai-conversation:${this.projectId || 'local'}`;
    }

    describeTool (call) {
        try {
            return {...previewAssistantTool(this.props.vm, call), valid: true};
        } catch (error) {
            return {title: '操作需要调整', description: error.message, valid: false};
        }
    }

    async generateRequestedMaterial (conversationId, message, call, reference, signal) {
        const {prompt, format = 'svg', width, height, targetId} = call.arguments;
        const target = this.props.vm.editingTarget;
        const request = {conversationId,
            message,
            call,
            reference,
            options: {prompt,
                format,
                width: width || (target && target.isStage ? this.props.vm.runtime.stageWidth : 512),
                height: height || (target && target.isStage ? this.props.vm.runtime.stageHeight : 512),
                conversationId,
                assistantMessageId: message.id,
                reference},
            key: `image-job:${message.id}:${call.id}`};
        this.imageRequests.set(message.id, request);
        try {
            const models = await listAssistantImageModels(format, signal);
            if (!models.length) throw new Error('工作空间没有支持该格式的绘制模型，请先在后台配置模型');
            request.models = models;
            if (!models.includes(call.model)) {
                this.updateImageJob(message.id, {status: 'MODEL_REQUIRED',
                    stage: 'MODEL_REQUIRED',
                    progress: 0,
                    detail: '请选择实际用于绘制素材的模型，确认后开始生成。',
                    models,
                    format});
                return;
            }
            const backdrop = call.arguments.destination === 'backdrop';
            if (backdrop && !this.props.vm.runtime.targets.some(item => item.id === targetId && item.isStage)) {
                throw new Error('生成背景的舞台已不存在，请重新提交请求');
            }
            if (!backdrop && call.arguments.destination !== 'sprite' && (!target || target.id !== targetId)) {
                throw new Error('生成素材的目标已切换，请切换回原角色或舞台');
            }
            await this.startImageJob(message.id, call.model, signal);
        } catch (error) {
            this.updateImageJob(message.id, {status: 'FAILED',
                stage: 'FAILED',
                progress: 0,
                errorMessage: error.message,
                errorCode: error.code,
                errorTraceId: error.traceId,
                format});
        }
    }

    detachImageJobs () {
        this.imagePollers.forEach(controller => controller.abort());
        this.imagePollers.clear();
    }

    updateImageJob (messageId, patch) {
        if (this.disposed) return;
        this.setState(previous => ({messages: previous.messages.map(row => (row.id === messageId ?
            {...row, imageJob: {...row.imageJob, ...patch}} : row))}));
    }

    async startImageJob (messageId, model, signal, newAttempt = false) {
        const request = this.imageRequests.get(messageId);
        if (!request || this.startingImageJobs.has(messageId)) return;
        this.startingImageJobs.add(messageId);
        request.options.model = model || request.options.model;
        if (newAttempt) {
            const row = this.state.messages.find(message => message.id === messageId);
            if (row && row.imageJob && row.imageJob.id) request.options.retryOfJobId = row.imageJob.id;
            request.key = `image-retry:${messageId}:${Date.now()}:${Math.random().toString(36)
                .slice(2)}`;
        }
        this.updateImageJob(messageId, {id: null,
            status: 'SUBMITTING',
            stage: 'QUEUED',
            progress: 0,
            model: request.options.model,
            provider: null,
            reviewStatus: 'PENDING',
            errorCode: null,
            errorMessage: null,
            errorTraceId: null,
            detail: '正在保存生成任务…',
            connectionState: null});
        try {
            let job;
            for (let attempt = 0; attempt < 3; attempt++) {
                try {
                    job = await createAssistantImageJob(request.options, request.key, signal);
                    break;
                } catch (error) {
                    if ((signal && signal.aborted) || (error.status && error.status < 500) || attempt === 2) {
                        throw error;
                    }
                    await waitForAssistantImageJob(750 * (attempt + 1), signal);
                }
            }
            this.updateImageJob(messageId, {...job, connectionState: null});
            this.setToolState(request.call.id, ['QUEUED', 'RUNNING'].includes(job.status) ?
                'running' : job.status.toLowerCase());
            this.observeImageJob(job, request);
        } catch (error) {
            this.updateImageJob(messageId, {status: error.status ? 'FAILED' : 'SUBMISSION_UNCONFIRMED',
                errorMessage: error.status ? error.message : '暂时无法确认任务是否已提交。重新连接会查询同一次任务，不会重复生成。',
                errorCode: error.code,
                errorTraceId: error.traceId,
                connectionState: 'offline'});
        } finally {
            this.startingImageJobs.delete(messageId);
            this.loadQuota();
        }
    }

    async restoreImageJobs (conversationId, messages) {
        if (!listAssistantImageJobs || this.disposed) return;
        try {
            const jobs = await listAssistantImageJobs(conversationId);
            if (this.disposed || this.state.conversationId !== conversationId) return;
            const latest = new Map();
            [...(Array.isArray(jobs) ? jobs : jobs.items || [])].sort((a, b) =>
                String(b.createdAt).localeCompare(String(a.createdAt))).forEach(job => {
                if (job.assistantMessageId && !latest.has(String(job.assistantMessageId))) {
                    latest.set(String(job.assistantMessageId), job);
                }
            });
            for (const [messageId, job] of latest) {
                const message = messages.find(row => String(row.id) === messageId);
                const call = message && message.toolCalls &&
                    message.toolCalls.find(item => item.name === 'assets.generate_image');
                if (!call) continue;
                const request = this.imageRequests.get(message.id) || {conversationId,
                    message,
                    call,
                    options: {...call.arguments, model: job.model, conversationId, assistantMessageId: message.id},
                    key: `image-job:${message.id}:${call.id}`};
                this.imageRequests.set(message.id, request);
                this.updateImageJob(message.id, job);
                if (imageReceiptRecorded(messages, call, job)) this.reportedImageJobs.add(job.id);
                this.observeImageJob(job, request);
            }
        } catch {
            // History stays usable while offline; the job itself remains durable on the server.
        }
    }

    async observeImageJob (initial, request) {
        if (this.imagePollers.has(initial.id) || this.disposed) return;
        const controller = new AbortController();
        this.imagePollers.set(initial.id, controller);
        const signal = controller.signal;
        let job = initial;
        let failures = 0;
        let draftStage = null;
        try {
            for (;;) {
                if (signal.aborted || this.disposed || this.state.conversationId !== request.conversationId) return;
                this.updateImageJob(request.message.id, {...job, connectionState: failures ? 'reconnecting' : null});
                if (job.hasDraft && draftStage !== job.stage && !job.hasResult) {
                    try {
                        const draft = await loadAssistantImageJobResult(job.id, signal, true);
                        draftStage = job.stage;
                        this.updateImageJob(request.message.id, {draft});
                    } catch { /* The next phase or reconnect can retrieve the retained draft. */ }
                }
                if (job.status === 'SUCCEEDED') {
                    const blob = await loadAssistantImageJobResult(job.id, signal);
                    if (signal.aborted || this.disposed) return;
                    const image = this.materialFromBlob(blob, request.call.arguments);
                    const material = {...this.materials.get(request.message.id),
                        image,
                        format: job.format,
                        jobId: job.id};
                    const completedJob = {...job};
                    this.materials.set(request.message.id, material);
                    this.setState(previous => ({
                        messages: previous.messages.map(row => {
                            if (row.id !== request.message.id) return row;
                            return {...row,
                                material,
                                imageJob: {...row.imageJob, ...completedJob, connectionState: null}};
                        })
                    }));
                    this.setToolState(request.call.id, 'succeeded');
                    if (!this.reportedImageJobs.has(job.id)) {
                        try {
                            await submitAssistantToolResults(request.conversationId, request.message.id, [{
                                toolCallId: request.call.id,
                                name: request.call.name,
                                status: 'SUCCEEDED',
                                result: {format: job.format,
                                    generated: true,
                                    jobId: job.id,
                                    model: job.model,
                                    provider: job.provider || null,
                                    reviewStatus: job.reviewStatus || 'UNKNOWN'}
                            }], buildAssistantEditorContext(this.props.vm));
                        } catch (error) {
                            // A committed receipt can lose its response. Verify persisted history
                            // before treating a conflict or an interrupted submission as success.
                            const history = await loadAssistantMessages(request.conversationId);
                            if (!imageReceiptRecorded(history, request.call, job)) throw error;
                        }
                        this.reportedImageJobs.add(job.id);
                    }
                    this.loadQuota();
                    return;
                }
                if (['FAILED', 'CANCELLED'].includes(job.status)) {
                    this.setToolState(request.call.id, job.status.toLowerCase());
                    this.loadQuota();
                    return;
                }
                try {
                    await waitForAssistantImageJob(1500, signal);
                    const updatedJob = await getAssistantImageJob(initial.id, signal);
                    job = updatedJob;
                    failures = 0;
                } catch (error) {
                    if (signal.aborted) return;
                    failures++;
                    const pause = failures >= 5 || error.status === 401 || error.status === 403;
                    this.updateImageJob(request.message.id, {
                        connectionState: pause ? 'offline' : 'reconnecting',
                        errorMessage: error.message,
                        errorCode: error.code,
                        errorTraceId: error.traceId,
                        detail: error.status === 401 || error.status === 403 ?
                            '请重新登录后恢复任务。' : '连接暂时中断，任务仍在后台运行；重新连接不会重新生成。'});
                    if (pause) return;
                    await waitForAssistantImageJob(Math.min(1000 * (2 ** failures), 8000), signal);
                }
            }
        } catch (error) {
            if (!signal.aborted) {
                this.updateImageJob(request.message.id, {connectionState: 'offline',
                    detail: '任务已保存，请重新连接以获取结果。',
                    errorMessage: error.message,
                    errorCode: error.code,
                    errorTraceId: error.traceId});
            }
        } finally {
            if (this.imagePollers.get(initial.id) === controller) this.imagePollers.delete(initial.id);
        }
    }

    async reconnectImageJob (messageId) {
        const row = this.state.messages.find(message => message.id === messageId);
        const request = this.imageRequests.get(messageId);
        if (!row || !request) return;
        if (!row.imageJob || !row.imageJob.id) return this.startImageJob(messageId, request.options.model);
        try {
            const job = await getAssistantImageJob(row.imageJob.id);
            this.observeImageJob(job, request);
        } catch (error) {
            this.updateImageJob(messageId, {connectionState: 'offline',
                errorMessage: error.message,
                errorCode: error.code,
                errorTraceId: error.traceId});
        }
    }

    async cancelImageJob (messageId) {
        const row = this.state.messages.find(message => message.id === messageId);
        if (!row || !row.imageJob || !row.imageJob.id) return;
        try {
            const job = await cancelAssistantImageJob(row.imageJob.id);
            this.updateImageJob(messageId, job);
            const observer = this.imagePollers.get(job.id);
            if (observer && ['FAILED', 'CANCELLED'].includes(job.status)) observer.abort();
            const request = this.imageRequests.get(messageId);
            if (request) {
                this.setToolState(request.call.id, job.status.toLowerCase());
                if (job.status === 'SUCCEEDED') this.observeImageJob(job, request);
            }
            this.loadQuota();
        } catch (error) {
            this.updateImageJob(messageId, {errorMessage: `取消尚未确认：${error.message}`,
                errorCode: error.code,
                errorTraceId: error.traceId});
        }
    }

    materialFromBlob (blob, args) {
        const vm = this.props.vm;
        const target = vm.runtime.targets.find(item => item.id === args.targetId);
        const sprite = args.destination === 'sprite';
        return {blob,
            destination: sprite ? '新角色' : (args.destination === 'backdrop' || (target && target.isStage)) ?
                '舞台背景' : `“${target ? target.getName() : '原角色'}”的造型`,
            apply: async () => {
                const {costumeUpload, spriteUpload} = await import('../../lib/file-uploader');
                const data = await blob.arrayBuffer();
                const name = (args.name || args.prompt || 'AI 素材').trim().slice(0, 40);
                if (sprite) {
                    const source = await new Promise((resolve, reject) =>
                        spriteUpload(data, blob.type.split(';')[0], name, vm, resolve, reject));
                    await vm.addSprite(source);
                    return;
                }
                if (!target || (!target.isStage && vm.editingTarget !== target) ||
                    !vm.runtime.targets.includes(target)) {
                    throw new Error('请切换回生成时选中的角色或舞台，再添加素材');
                }
                const [costume] = await new Promise((resolve, reject) =>
                    costumeUpload(data, blob.type.split(';')[0], vm, resolve, reject));
                costume.name = name;
                if (target.isStage) await vm.addBackdrop(costume.md5, costume);
                else await vm.addCostume(costume.md5, costume, target.id);
            }};
    }

    async applyImage (id) {
        const row = this.state.messages.find(message => message.id === id);
        if (!row || !row.material || row.material.applied || row.material.applying) return;
        row.material.applying = true;
        try {
            await row.material.image.apply();
            row.material.applied = true;
            this.setState(previous => ({messages: previous.messages.slice()}));
        } finally {
            row.material.applying = false;
        }
    }

    async generateImage (prompt, model, reference, format = 'svg', size, signal) {
        const vm = this.props.vm;
        const target = vm.editingTarget;
        if (!target) throw new Error('请先选择角色或舞台');
        const blob = await generateAssistantImage(prompt, model, reference, format,
            size ? size.width : (target.isStage ? vm.runtime.stageWidth : 96),
            size ? size.height : (target.isStage ? vm.runtime.stageHeight : 96), signal);
        return {blob,
            destination: target.isStage ? '舞台背景' : `“${target.getName()}”的造型`,
            apply: async () => {
                const {costumeUpload} = await import('../../lib/file-uploader');
                const data = await blob.arrayBuffer();
                const [costume] = await new Promise((resolve, reject) =>
                    costumeUpload(data, blob.type.split(';')[0], vm, resolve, reject));
                if (vm.editingTarget !== target || !vm.runtime.targets.includes(target)) {
                    throw new Error('请切换回生成时选中的角色或舞台，再添加素材');
                }
                costume.name = ((reference && reference.name.replace(/\.[^.]+$/, '')) || prompt.trim()).slice(0, 40);
                await vm.addCostume(costume.md5, costume, target.id);
            }};
    }

    renderPanel () {
        return (
            <DockPanel
                actions={(
                    <button
                        aria-label="查看历史记录"
                        className={this.state.historyOpen ? styles.iconButtonActive : styles.iconButton}
                        title="历史记录"
                        type="button"
                        onClick={this.handleToggleHistory}
                    >
                        <HistoryIcon aria-hidden="true" />
                    </button>
                )}
                appearance="conversation"
                className={this.state.historyOpen ? styles.panelWithHistory :
                    (this.state.messages.length ? styles.panel : styles.emptyPanel)}
                dragLabel="拖动 AI 创作助手窗口"
                illustration="assistant"
                onClose={this.close}
                panelId="ai"
                title="AI 创作助手"
            >
                <AgentWorkspace
                    workspace={{
                        ...this.state,
                        prompts: STARTER_PROMPTS,
                        onInput: input => this.setState({input}),
                        onSend: this.handleSend,
                        onModelChange: id => this.selectModel(id),
                        onReloadModels: () => this.loadModels(),
                        onRefreshQuota: () => this.loadQuota(),
                        onStop: this.pendingTurn ? () => this.pendingTurn.abort() : null,
                        onNew: this.newConversation,
                        onSelect: id => this.selectConversation(id),
                        preview: call => this.describeTool(call),
                        loadArtwork: loadAssistantArtwork,
                        listImageModels: listAssistantImageModels,
                        onApplyImage: id => this.applyImage(id),
                        onStartImageJob: (id, model) => this.startImageJob(id, model),
                        onReconnectImageJob: id => this.reconnectImageJob(id),
                        onCancelImageJob: id => this.cancelImageJob(id),
                        onRetryImageJob: id => {
                            const request = this.imageRequests.get(id);
                            if (!request) return;
                            if (request.options.model) return this.startImageJob(id, request.options.model, null, true);
                            return this.generateRequestedMaterial(request.conversationId, request.message,
                                request.call, request.reference);
                        },
                        onTool: (message, call, accepted) => this.handleTool(message, call, accepted),
                        onRepairTool: (message, call) => this.handleRepairTool(message, call)
                    }}
                />
            </DockPanel>
        );
    }

    render () {
        if (!this.state.open) return null;
        return (
            <div className={styles.root}>
                {this.renderPanel()}
            </div>
        );
    }
}

PlanetAiAssistant.propTypes = {
    vm: PropTypes.instanceOf(VM).isRequired
};

export default PlanetAiAssistant;
