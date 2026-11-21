import {
    KeyboardIcon,
    MessageCircleIcon,
    MicIcon,
    RadioIcon
} from 'lucide-react';
// Webpack 4 resolves this package export through an explicit local alias.
// eslint-disable-next-line import/no-unresolved
import {MessageScroller, useMessageScroller, useMessageScrollerScrollable} from '@shadcn/react/message-scroller';
import PropTypes from 'prop-types';
import React from 'react';
import ReactDOM from 'react-dom';

import {PlanetChatTabs, PlanetChatAuthor, PlanetChatToasts} from './planet-chat-runtime.jsx';
import PlanetUserAvatar from '../editor-dock/planet-user-avatar.jsx';
import PlanetUserVerification from '../editor-dock/planet-user-verification.jsx';
import DockPanel from '../editor-dock/dock-panel.jsx';
import PlanetRichMessageComposer from './planet-rich-message-composer.jsx';
import PlanetBubbleMessage from './planet-bubble-message.jsx';
import {
    PlanetProjectVoiceControls,
    PlanetProjectVoiceMessage
} from './planet-project-voice.jsx';
import {
    collaborationEnabled,
    getPlanetCollaborationChatState,
    loadPlanetProjectChatHistory,
    mergePlanetChatMessages,
    PLANET_COLLABORATION_CHAT_EVENT,
    PLANET_COLLABORATION_CHAT_SEND_EVENT,
    PLANET_COLLABORATION_STATUS_EVENT
} from '../../lib/planet-collaboration';
import {isPlanetProjectRoute} from '../../lib/planet-project-loader';
import {
    PLANET_PROJECT_CHAT_READY_EVENT,
    PLANET_PROJECT_CHAT_STATE_EVENT
} from '../../lib/editor-dock-events';

import styles from './planet-project-chat.css';

const MAX_MESSAGE_LENGTH = 500;
const CHAT_TIME_GAP_MS = 5 * 60 * 1000;
const messageElementId = id => `planet-chat-message-${id}`;

const startsTimeSection = (date, previous) => {
    if (!Number.isFinite(date.getTime())) return false;
    if (!previous) return true;
    const last = new Date(previous.sentAt);
    return date - last >= CHAT_TIME_GAP_MS || date.toDateString() !== last.toDateString();
};

const ChatReadPosition = ({onChange, target, onLocated}) => {
    const {end: canScrollFurther} = useMessageScrollerScrollable();
    const {scrollToMessage} = useMessageScroller();
    React.useLayoutEffect(() => {
        onChange(!canScrollFurther);
        return () => onChange(false);
    }, [canScrollFurther, onChange]);
    React.useEffect(() => {
        if (!target) return undefined;
        const row = document.getElementById(messageElementId(target));
        if (!row) {
            onLocated(target);
            return undefined;
        }
        // Opening the dock or changing tabs can project this row into a slot a few frames later.
        let frame;
        let observer;
        const locate = () => {
            if (!row.offsetHeight) {
                if (typeof ResizeObserver === 'undefined') frame = requestAnimationFrame(locate);
                return;
            }
            if (observer) observer.disconnect();
            scrollToMessage(target, {align: 'center', behavior: 'auto'});
            row.focus({preventScroll: true});
            onLocated(target);
        };
        if (typeof ResizeObserver === 'undefined') {
            frame = requestAnimationFrame(locate);
        } else {
            observer = new ResizeObserver(locate);
            observer.observe(row);
        }
        return () => {
            if (observer) observer.disconnect();
            if (frame !== undefined) cancelAnimationFrame(frame);
        };
    }, [target, scrollToMessage, onLocated]);
    return null;
};

ChatReadPosition.propTypes = {onChange: PropTypes.func.isRequired, onLocated: PropTypes.func.isRequired, target: PropTypes.string};

class PlanetProjectChat extends React.Component {
    constructor (props) {
        super(props);
        const initialChatState = getPlanetCollaborationChatState();
        this.state = {
            composerMode: 'text',
            connected: Boolean(initialChatState && initialChatState.connected),
            draft: '',
            error: '',
            historyError: '',
            historyLoading: false,
            hasMore: Boolean(initialChatState && initialChatState.hasMore),
            nextCursor: initialChatState ? initialChatState.nextCursor : null,
            messages: initialChatState ? initialChatState.messages : [],
            open: false,
            ownUserId: initialChatState ? initialChatState.ownUserId : null,
            projectId: initialChatState ? initialChatState.projectId : null,
            // Load the toast surface on first receipt. An empty queue keeps the last exit animation mounted.
            toastQueue: null,
            targetMessageId: null,
            unread: 0,
            view: 'chat'
        };
        this.handleChatEvent = this.handleChatEvent.bind(this);
        this.handleDraftChange = this.handleDraftChange.bind(this);
        this.handleStatus = this.handleStatus.bind(this);
        this.handleSubmit = this.handleSubmit.bind(this);
        this.handleToggleComposer = this.handleToggleComposer.bind(this);
        this.changeRoom = view => {
            if (view === 'chat') this.handleViewChat();
            else if (view === 'voice') this.handleViewVoice();
        };
        this.handleViewChat = this.handleViewChat.bind(this);
        this.handleViewVoice = this.handleViewVoice.bind(this);
        this.handleOpen = this.handleOpen.bind(this);
        this.handleClose = this.handleClose.bind(this);
        this.handleToggleOpen = this.handleToggleOpen.bind(this);
        this.handleReadPosition = this.handleReadPosition.bind(this);
        this.markReadIfVisible = this.markReadIfVisible.bind(this);
        this.getDockState = this.getDockState.bind(this);
        this.handleLoadEarlier = this.handleLoadEarlier.bind(this);
        this.dismissToast = this.dismissToast.bind(this);
        this.viewToast = this.viewToast.bind(this);
        this.messageLocated = this.messageLocated.bind(this);
    }
    componentDidMount () {
        this.mounted = true;
        window.addEventListener(PLANET_COLLABORATION_CHAT_EVENT, this.handleChatEvent);
        window.addEventListener(PLANET_COLLABORATION_STATUS_EVENT, this.handleStatus);
        document.addEventListener('visibilitychange', this.markReadIfVisible);
        this.projectChatApi = Object.freeze({
            close: this.handleClose,
            getState: this.getDockState,
            open: this.handleOpen,
            toggle: this.handleToggleOpen
        });
        window.PlanetProjectChat = this.projectChatApi;
        window.dispatchEvent(new CustomEvent(PLANET_PROJECT_CHAT_READY_EVENT, {
            detail: this.projectChatApi
        }));
        this.publishDockState();
    }
    componentDidUpdate (previousProps, previousState) {
        if (this.state.open && this.state.projectId &&
            (!previousState.open || previousState.projectId !== this.state.projectId ||
                (!previousState.connected && this.state.connected))) {
            this.loadHistory(false);
        }
        if (previousState.connected !== this.state.connected ||
            previousState.open !== this.state.open ||
            previousState.unread !== this.state.unread) {
            this.publishDockState();
        }
    }
    componentWillUnmount () {
        this.mounted = false;
        if (this.historyRequest) this.historyRequest.abort();
        window.removeEventListener(PLANET_COLLABORATION_CHAT_EVENT, this.handleChatEvent);
        window.removeEventListener(PLANET_COLLABORATION_STATUS_EVENT, this.handleStatus);
        document.removeEventListener('visibilitychange', this.markReadIfVisible);
        if (window.PlanetProjectChat === this.projectChatApi) delete window.PlanetProjectChat;
    }
    handleStatus (event) {
        const status = event.detail && event.detail.status;
        if (status === 'connected') this.setState({connected: true});
        if (status === 'connecting' || status === 'disconnected' || status === 'replaced' ||
            status === 'error') {
            this.setState({connected: false});
        }
    }
    handleChatEvent (event) {
        const detail = event.detail || {};
        if (detail.type === 'session-ready') {
            const ownUserId = String(detail.userId || '');
            const projectId = detail.projectId || null;
            this.setState(previous => ({
                ownUserId, projectId,
                ...(previous.ownUserId !== ownUserId || previous.projectId !== projectId ?
                    {toastQueue: null, targetMessageId: null} : {})
            }));
        } else if (detail.type === 'chat-history') {
            this.setState({
                messages: Array.isArray(detail.messages) ? detail.messages : [],
                hasMore: Boolean(detail.hasMore),
                nextCursor: detail.nextCursor || null
            });
        } else if (detail.type === 'chat-message' && detail.message) {
            this.setState(previous => {
                const duplicate = previous.messages.some(message => message.messageId === detail.message.messageId);
                const newIncoming = !duplicate && String(detail.message.userId) !== previous.ownUserId;
                return {
                    error: '',
                    messages: mergePlanetChatMessages(previous.messages, [detail.message]),
                    toastQueue: newIncoming ? [...(previous.toastQueue || []), {
                        id: String(detail.message.messageId),
                        title: detail.message.nickname ? `${detail.message.nickname} 发来一条项目消息` : '收到了一条项目聊天消息',
                        href: `#${encodeURIComponent(messageElementId(detail.message.messageId))}`
                    }] : previous.toastQueue,
                    unread: newIncoming && !this.isReadingChat(previous) ?
                        previous.unread + 1 : previous.unread
                };
            });
        } else if (detail.type === 'chat-error') {
            this.setState({error: detail.message || '消息发送失败'});
        } else if (detail.type === 'collaboration-destroyed') {
            if (this.historyRequest) this.historyRequest.abort();
            this.setState({
                connected: false,
                hasMore: false,
                nextCursor: null,
                historyLoading: false,
                historyError: '',
                messages: [],
                ownUserId: null,
                projectId: null,
                toastQueue: null,
                targetMessageId: null,
                unread: 0
            });
        }
    }
    async loadHistory (older) {
        if (!this.state.projectId || (older && (!this.state.nextCursor || this.historyRequest))) return;
        if (this.historyRequest) this.historyRequest.abort();
        const request = new AbortController();
        this.historyRequest = request;
        this.setState({historyLoading: true, historyError: ''});
        try {
            await loadPlanetProjectChatHistory(this.state.projectId,
                older ? this.state.nextCursor : null, request.signal);
        } catch (error) {
            if (this.mounted && !request.signal.aborted) {
                this.failedHistoryWasOlder = older;
                this.setState({historyError: error.message || '聊天记录加载失败'});
            }
        } finally {
            if (this.historyRequest === request) {
                this.historyRequest = null;
                if (this.mounted) this.setState({historyLoading: false});
            }
        }
    }
    handleLoadEarlier () {
        this.loadHistory(this.state.historyError ? this.failedHistoryWasOlder : true);
    }
    dismissToast (id) {
        this.setState(previous => previous.toastQueue && ({
            toastQueue: previous.toastQueue.filter(notice => notice.id !== id)
        }));
    }
    viewToast (id) {
        this.setState(previous => previous.toastQueue && ({
            open: true, view: 'chat', targetMessageId: id,
            toastQueue: previous.toastQueue.filter(notice => notice.id !== id)
        }));
    }
    messageLocated (id) {
        this.setState(previous => previous.targetMessageId === id ? {targetMessageId: null} : null);
    }
    handleDraftChange (value) {
        this.setState({draft: value, error: ''});
    }
    handleSubmit () {
        const content = this.state.draft.trim();
        if (!content || content.length > MAX_MESSAGE_LENGTH || !this.state.connected) return;
        window.dispatchEvent(new CustomEvent(PLANET_COLLABORATION_CHAT_SEND_EVENT, {
            detail: {content}
        }));
        this.setState({draft: '', error: ''});
    }
    handleToggleComposer () {
        this.setState(previous => ({
            composerMode: previous.composerMode === 'voice' ? 'text' : 'voice'
        }));
    }
    handleViewChat () {
        this.setState({view: 'chat'});
    }
    handleViewVoice () {
        this.setState({view: 'voice', targetMessageId: null});
    }
    handleToggleOpen () {
        this.setState(previous => ({open: !previous.open}));
    }
    handleOpen () {
        this.setState({open: true});
    }
    handleClose () {
        this.setState({open: false, targetMessageId: null});
    }
    handleReadPosition (atEnd) {
        this.atChatEnd = atEnd;
        if (atEnd) this.markReadIfVisible();
    }
    isReadingChat (state) {
        return state.open && state.view === 'chat' && this.atChatEnd && !document.hidden;
    }
    markReadIfVisible () {
        if (this.state.unread && this.isReadingChat(this.state)) this.setState({unread: 0});
    }
    getDockState () {
        const {connected, open, unread} = this.state;
        return {connected, open, unread};
    }
    publishDockState () {
        window.dispatchEvent(new CustomEvent(PLANET_PROJECT_CHAT_STATE_EVENT, {detail: this.getDockState()}));
    }
    formatTime (date) {
        if (Number.isNaN(date.getTime())) return '';
        const today = new Date();
        const time = {hour: '2-digit', minute: '2-digit'};
        if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString([], time);
        return date.toLocaleString([], {
            ...time, month: '2-digit', day: '2-digit',
            ...(date.getFullYear() !== today.getFullYear() ? {year: 'numeric'} : {})
        });
    }
    renderPanel () {
        if (!this.state.open) return null;
        const voiceComposer = this.state.composerMode === 'voice';
        return ReactDOM.createPortal(
            <DockPanel
                appearance="conversation"
                className={styles.panel}
                actions={!this.state.connected && (
                    <span className={styles.connectionStatus} role="status">{'正在连接…'}</span>
                )}
                dragLabel="拖动项目聊天窗口"
                illustration="chat"
                mobileFullScreen
                onClose={this.handleClose}
                panelId="chat"
                title="项目聊天"
            >
                <PlanetChatTabs view={this.state.view} onViewChange={this.changeRoom}>
                    <div
                        slot="fallback"
                        aria-label="聊天类型"
                        className={styles.roomTabs}
                        role="tablist"
                    >
                        <button
                            aria-selected={this.state.view === 'chat'}
                            className={this.state.view === 'chat' ? styles.roomTabActive : ''}
                            role="tab"
                            type="button"
                            onClick={this.handleViewChat}
                        >
                            <MessageCircleIcon aria-hidden="true" />
                            <span>{'聊天'}</span>
                        </button>
                        <button
                            aria-selected={this.state.view === 'voice'}
                            className={this.state.view === 'voice' ? styles.roomTabActive : ''}
                            role="tab"
                            type="button"
                            onClick={this.handleViewVoice}
                        >
                            <RadioIcon aria-hidden="true" />
                            <span>{'语音房'}</span>
                        </button>
                    </div>
                    {this.state.view === 'voice' ? (
                        <div className={styles.voicePanelBody}>
                            <PlanetProjectVoiceControls
                                connected={this.state.connected}
                                recorder={false}
                            />
                        </div>
                    ) : (
                        <React.Fragment>
                            <MessageScroller.Provider
                                autoScroll
                                defaultScrollPosition="end"
                            >
                                <ChatReadPosition
                                    target={this.state.targetMessageId}
                                    onChange={this.handleReadPosition}
                                    onLocated={this.messageLocated}
                                />
                                <MessageScroller.Root className={styles.messageScroller}>
                                    <MessageScroller.Viewport
                                        aria-label="项目聊天记录"
                                        className={styles.messages}
                                        preserveScrollOnPrepend
                                    >
                                        <MessageScroller.Content
                                            aria-live="polite"
                                            className={styles.messageScrollerContent}
                                        >
                                            {(this.state.hasMore || this.state.historyLoading || this.state.historyError) && (
                                                <div className={styles.historyControls}>
                                                    {this.state.historyError && <span role="status">{this.state.historyError}</span>}
                                                    <button
                                                        disabled={this.state.historyLoading}
                                                        type="button"
                                                        onClick={this.handleLoadEarlier}
                                                    >
                                                        {this.state.historyLoading ? '正在加载聊天记录…' :
                                                            (this.state.historyError ? '重新加载' : '加载更早消息')}
                                                    </button>
                                                </div>
                                            )}
                                            {this.state.messages.length === 0 ? (
                                                <div className={styles.empty}>
                                                    {'暂无消息'}
                                                </div>
                                            ) : this.state.messages.map((message, index, messages) => {
                                                const senderId = message.userId == null ? '' : String(message.userId);
                                                const own = Boolean(senderId) && senderId === this.state.ownUserId;
                                                const previous = messages[index - 1];
                                                const date = new Date(message.sentAt || NaN);
                                                const timeLabel = this.formatTime(date);
                                                const timeId = `planet-chat-time-${message.messageId}`;
                                                const timeDivider = startsTimeSection(date, previous);
                                                const startsGroup = timeDivider || !previous || !senderId ||
                                                    senderId !== String(previous.userId);
                                                const bubbleKey = [this.state.projectId, this.state.ownUserId,
                                                    message.messageId].join(':');
                                                const nickname = message.nickname || '协作者';
                                                return (
                                                    <MessageScroller.Item
                                                        className={styles.messageItem}
                                                        data-group-start={startsGroup}
                                                        key={message.messageId}
                                                        messageId={String(message.messageId)}
                                                    >
                                                        <article
                                                            aria-describedby={timeLabel ? timeId : undefined}
                                                            aria-label={`${nickname}的消息`}
                                                            className={`${styles.message} ${own ? styles.ownMessage : ''}`}
                                                            data-align={own ? 'end' : 'start'}
                                                            data-slot="message"
                                                            id={messageElementId(message.messageId)}
                                                            tabIndex={timeLabel ? 0 : -1}
                                                            title={timeLabel || undefined}
                                                        >
                                                            {startsGroup && <div
                                                                className={styles.messageAvatar}
                                                                data-slot="message-avatar"
                                                            >
                                                                <PlanetUserAvatar
                                                                    member={{
                                                                        avatarUrl: message.avatarUrl,
                                                                        avatarFrame: message.avatarFrame,
                                                                        nickname
                                                                    }}
                                                                />
                                                            </div>}
                                                            {startsGroup && <div
                                                                className={styles.messageHeader}
                                                                data-slot="message-header"
                                                            >
                                                                <PlanetChatAuthor person={message}>
                                                                    <span className={styles.messageName} title={nickname}>{nickname}</span>
                                                                    <PlanetUserVerification verification={message.verification} />
                                                                    {message.member && <span className={styles.memberBadge}>会员</span>}
                                                                </PlanetChatAuthor>
                                                            </div>}
                                                            <div
                                                                className={styles.messageContent}
                                                                data-slot="message-content"
                                                            >
                                                                {message.messageType === 'VOICE' ? <div
                                                                    className={`${styles.bubble} ${own ?
                                                                        styles.bubbleDefault : styles.bubbleOutline}`}
                                                                    data-slot="bubble"
                                                                    data-variant={own ? 'default' : 'outline'}
                                                                >
                                                                    <div
                                                                        className={styles.bubbleContent}
                                                                        data-slot="bubble-content"
                                                                    >
                                                                        <PlanetProjectVoiceMessage
                                                                            message={message}
                                                                            projectId={this.state.projectId}
                                                                        />
                                                                    </div>
                                                                </div> : <PlanetBubbleMessage
                                                                    data-slot="bubble"
                                                                    key={bubbleKey}
                                                                    message={message}
                                                                    own={own}
                                                                    projectId={String(this.state.projectId)}
                                                                    viewerId={this.state.ownUserId}
                                                                />}
                                                            </div>
                                                        </article>
                                                        {timeLabel && <time
                                                            className={styles.messageTime}
                                                            data-slot="message-time"
                                                            data-time-divider={timeDivider}
                                                            dateTime={message.sentAt}
                                                            id={timeId}
                                                        >{timeLabel}</time>}
                                                    </MessageScroller.Item>
                                                );
                                            })}
                                        </MessageScroller.Content>
                                    </MessageScroller.Viewport>
                                </MessageScroller.Root>
                            </MessageScroller.Provider>
                            <div className={styles.composer}>
                                {this.state.error && <div className={styles.error}>{this.state.error}</div>}
                                <div className={styles.composerRow}>
                                    <button
                                        aria-label={voiceComposer ? '切换到文字输入' : '切换到按住说话'}
                                        className={styles.modeButton}
                                        type="button"
                                        onClick={this.handleToggleComposer}
                                    >
                                        {voiceComposer ?
                                            <KeyboardIcon aria-hidden="true" /> : <MicIcon aria-hidden="true" />}
                                    </button>
                                    {voiceComposer ? (
                                        <PlanetProjectVoiceControls
                                            connected={this.state.connected}
                                            room={false}
                                        />
                                    ) : (
                                        <PlanetRichMessageComposer
                                            disabled={!this.state.connected}
                                            label="聊天消息"
                                            maxLength={MAX_MESSAGE_LENGTH}
                                            onChange={this.handleDraftChange}
                                            onSubmit={this.handleSubmit}
                                            placeholder={this.state.connected ? '输入消息…' : '等待协作连接…'}
                                            sendLabel="发送消息"
                                            value={this.state.draft}
                                        />
                                    )}
                                </div>
                            </div>
                        </React.Fragment>
                    )}
                </PlanetChatTabs>
            </DockPanel>,
            document.body
        );
    }
    render () {
        if (!isPlanetProjectRoute() || !collaborationEnabled()) return null;
        return (
            <React.Fragment>
                {this.renderPanel()}
                {this.state.toastQueue && ReactDOM.createPortal(
                    <PlanetChatToasts
                        key={`${this.state.projectId}:${this.state.ownUserId}`}
                        queue={this.state.toastQueue}
                        onDismiss={this.dismissToast}
                        onView={this.viewToast}
                    />,
                    document.body
                )}
            </React.Fragment>
        );
    }
}

export default PlanetProjectChat;
