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
    listAssistantImageModels,
    generateAssistantImage,
    loadAssistantArtwork,
    loadAssistantMessages,
    streamAssistantMessage,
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
            selectedModel: undefined,
            modelError: null,
            conversationId: null,
            messages: [],
            draftVersion: 0,
            input: '',
            error: null,
            toolStates: {},
            toolPhases: {}
        };
        this.historyRequest = 0;
        this.materials = new Map();
        this.handleSend = this.handleSend.bind(this);
        this.handleToggleHistory = this.handleToggleHistory.bind(this);
        this.open = this.open.bind(this);
        this.close = this.close.bind(this);
        this.toggle = this.toggle.bind(this);
        this.newConversation = this.newConversation.bind(this);
        this.publishDockState = this.publishDockState.bind(this);
    }

    componentDidMount () {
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
        this.historyRequest++;
        this.disposed = true;
        if (this.pendingTurn) this.pendingTurn.abort();
        if (this.uninstallFloatingInterface) this.uninstallFloatingInterface();
    }

    open () {
        this.setState({open: true});
        this.loadModels();
        if (!this.pendingTurn && !this.state.sending && this.state.conversations.length === 0 && !this.state.loadingHistory) {
            this.loadHistory();
        }
    }

    async loadModels () {
        if (this.loadingModels) return;
        this.loadingModels = true;
        try {
            const {models, defaultModel} = await listAssistantModels();
            if (this.disposed) return;
            let saved;
            try { saved = localStorage.getItem('planet-ai-model'); } catch { /* storage unavailable */ }
            this.setState(previous => ({models, modelError: null, selectedModel:
                [previous.selectedModel, saved, defaultModel].find(id => models.includes(id))}));
        } catch {
            if (!this.disposed) this.setState({modelError: '模型列表暂时无法加载'});
        } finally {
            this.loadingModels = false;
        }
    }

    selectModel (id) {
        if (!this.state.models.includes(id) || this.state.sending || this.pendingTurn) return;
        this.setState({selectedModel: id});
        try { localStorage.setItem('planet-ai-model', id); } catch { /* storage unavailable */ }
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
        this.setState({loadingHistory: true, error: null, historyOpen: false});
        try {
            const conversation = await createAssistantConversation(this.projectId);
            this.rememberConversation(conversation.id);
            this.setState(previous => ({
                loadingHistory: false,
                toolStates: {},
                toolPhases: {},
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
        const request = ++this.historyRequest;
        this.setState(previous => ({conversationId, messages: [], loadingHistory: true, error: null,
            input: '', draftVersion: previous.draftVersion + 1}));
        this.rememberConversation(conversationId);
        try {
            const messages = await loadAssistantMessages(conversationId);
            if (request !== this.historyRequest) return;
            this.setState({
                messages: messages.map(row => ({...row, material: this.materials.get(row.id)})),
                toolStates: toolStatesFromMessages(messages),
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
        const controller = new AbortController();
        this.pendingTurn = controller;
        const user = {...localMessage('USER', content), reference};
        const reply = {...localMessage('ASSISTANT', ''), streaming: true};
        this.setState(previous => ({
            input: '', sending: true, error: null, messages: [...previous.messages, user]
        }));
        try {
            const conversationId = await this.ensureConversation();
            const context = buildAssistantEditorContext(this.props.vm);
            if (context.selectedTarget) reply.contextName = context.selectedTarget.name;
            this.setState(previous => ({messages: [...previous.messages, {...reply}]}));
            let referenceImage;
            if (reference) {
                const visionModels = await listAssistantImageModels('svg', controller.signal);
                model = visionModels.includes(model) ? model : visionModels[0];
                if (!model) throw new Error('当前工作空间没有可读取参考图的模型');
                referenceImage = await new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(reader.result);
                    reader.onerror = () => reject(new Error('无法读取参考图'));
                    reader.readAsDataURL(reference);
                });
            }
            const turn = await streamAssistantMessage(conversationId, content, context,
                delta => {
                    if (controller.signal.aborted) return;
                    reply.content += delta;
                    const snapshot = {...reply};
                    this.setState(previous => ({
                        messages: [...previous.messages.filter(m => m.id !== reply.id), snapshot]
                    }));
                }, controller.signal, () => {
                    if (controller.signal.aborted || this.disposed) return;
                    reply.reasoningStarted = true;
                    this.setState(previous => ({
                        messages: previous.messages.map(m => m.id === reply.id ? {...m, reasoningStarted: true} : m)
                    }));
                }, model, kind => {
                    if (controller.signal.aborted || this.disposed) return;
                    reply.artworkStarted = kind === 'backdrop' ? context.stageSize : {};
                    this.setState(previous => ({
                        messages: previous.messages.map(m => m.id === reply.id ? {...m, artworkStarted: reply.artworkStarted} : m)
                    }));
                }, referenceImage);
            if (!this.disposed) {
                this.setState(previous => ({
                    messages: [...previous.messages.filter(m => m.id !== reply.id),
                        {...turn.message, contextName: reply.contextName}]
                }));
                await this.readRequestedDetails(conversationId, turn.message, controller.signal, reference);
                this.refreshConversationList();
                return true;
            }
        } catch (error) {
            if (!this.disposed) this.setState(previous => ({
                error: controller.signal.aborted ? '已停止生成' : error.message,
                input: previous.input || content,
                messages: previous.messages.map(m => m.id === reply.id ? {...m, streaming: false, interrupted: true} : m)
            }));
        } finally {
            this.pendingTurn = null;
            if (!this.disposed) this.setState({sending: false});
        }
    }

    async readRequestedDetails (conversationId, message, signal, reference) {
        for (let page = 0; page < 3; page++) {
            const call = message.toolCalls && message.toolCalls[0];
            if (call && call.name === 'assets.generate_image' && !this.disposed && !(signal && signal.aborted)) {
                await this.generateRequestedMaterial(conversationId, message, call, reference, signal);
                return;
            }
            if (!call || !['workspace.inspect', 'extensions.enable_builtin', 'extensions.import_url', 'network.read_url'].includes(call.name) || this.disposed || (signal && signal.aborted)) return;
            this.setToolState(call.id, 'running');
            let result;
            try {
                result = await executeAssistantTool(this.props.vm, call, undefined, signal);
            } catch (error) {
                result = {status: 'FAILED', error: error.message};
            }
            let next;
            try {
                next = await submitAssistantToolResults(conversationId, message.id, [{
                    toolCallId: call.id, name: call.name, status: result.status,
                    result: result.status === 'SUCCEEDED' ? result : null, error: result.error || null
                }], buildAssistantEditorContext(this.props.vm), signal);
            } catch (error) {
                if (!this.disposed) this.setToolState(call.id, signal && signal.aborted ? 'cancelled' : 'failed');
                throw error;
            }
            if (this.disposed || (signal && signal.aborted)) return;
            this.setToolState(call.id, result.status.toLowerCase());
            message = next.message;
            const row = {...message};
            this.setState(previous => ({messages: [...previous.messages, row]}));
        }
    }

    async handleTool (message, toolCall, accepted) {
        if (this.state.sending || this.state.toolStates[toolCall.id]) return;
        this.setState({sending: true});
        this.setToolState(toolCall.id, 'running');
        let result;
        let phase;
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
            this.setState({error: result.error});
        }
        this.setToolState(toolCall.id, result.status.toLowerCase());
        try {
            const turn = await submitAssistantToolResults(
                this.state.conversationId,
                message.id,
                [{
                    toolCallId: toolCall.id,
                    name: toolCall.name,
                    status: result.status,
                    result: result.status === 'SUCCEEDED' ? result : phase ? {phase} : null,
                    error: result.error || null
                }],
                buildAssistantEditorContext(this.props.vm)
            );
            this.setState(previous => ({messages: [...previous.messages,
                {...turn.message, receipt: !(turn.message.toolCalls && turn.message.toolCalls.length)}]}));
            await this.readRequestedDetails(this.state.conversationId, turn.message);
        } catch (error) {
            this.setState({error: error.message});
        } finally {
            this.setState({sending: false});
        }
    }

    setToolState (toolCallId, value) {
        this.setState(previous => ({
            toolStates: {...previous.toolStates, [toolCallId]: value}
        }));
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
            return {title: '请重新规划操作', description: error.message, valid: false};
        }
    }

    async generateRequestedMaterial (conversationId, message, call, reference, signal) {
        const {prompt, format, width, height, targetId} = call.arguments;
        const target = this.props.vm.editingTarget;
        this.setToolState(call.id, 'running');
        let material;
        let failure;
        try {
            const models = await listAssistantImageModels(format, signal);
            const model = models.includes(call.model) ? call.model : models[0];
            if (!model) throw new Error('工作空间没有支持该格式的生图模型');
            if (!target || target.id !== targetId || this.props.vm.editingTarget !== target) throw new Error('生成素材的目标已切换');
            const size = {width: width || (target.isStage ? this.props.vm.runtime.stageWidth : 512),
                height: height || (target.isStage ? this.props.vm.runtime.stageHeight : 512)};
            const image = await this.generateImage(prompt, model, reference, format, size, signal);
            material = {image, format};
            this.materials.set(message.id, material);
            if (!this.disposed) this.setState(previous => ({
                messages: previous.messages.map(row => row.id === message.id ? {...row, material} : row)
            }));
        } catch (error) {
            failure = error;
        }
        const status = material ? 'SUCCEEDED' : signal && signal.aborted ? 'CANCELLED' : 'FAILED';
        if (!this.disposed) this.setToolState(call.id, status.toLowerCase());
        await submitAssistantToolResults(conversationId, message.id, [{toolCallId: call.id, name: call.name, status,
            result: material ? {format, generated: true} : null, error: failure ? failure.message : null}],
        buildAssistantEditorContext(this.props.vm));
        if (failure) throw failure;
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

    async generateImage (prompt, model, reference, format, size, signal) {
        const vm = this.props.vm;
        const target = vm.editingTarget;
        if (!target) throw new Error('请先选择角色或舞台');
        const blob = await generateAssistantImage(prompt, model, reference, format,
            size ? size.width : (target.isStage ? vm.runtime.stageWidth : 96),
            size ? size.height : (target.isStage ? vm.runtime.stageHeight : 96), signal);
        return {blob, destination: target.isStage ? '舞台背景' : `“${target.getName()}”的造型`, apply: async () => {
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
                <AgentWorkspace workspace={{
                    ...this.state,
                    prompts: STARTER_PROMPTS,
                    onInput: input => this.setState({input}),
                    onSend: this.handleSend,
                    onModelChange: id => this.selectModel(id),
                    onReloadModels: () => this.loadModels(),
                    onStop: this.pendingTurn ? () => this.pendingTurn.abort() : undefined,
                    onNew: this.newConversation,
                    onSelect: id => this.selectConversation(id),
                    preview: call => this.describeTool(call),
                    loadArtwork: loadAssistantArtwork,
                    listImageModels: listAssistantImageModels,
                    onApplyImage: id => this.applyImage(id),
                    onTool: (message, call, accepted) => this.handleTool(message, call, accepted)
                }} />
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
