/* eslint-disable react/jsx-no-bind, react/jsx-handler-names, react/jsx-max-props-per-line */
import classNames from 'classnames';
import {Pin} from 'lucide-react';
import DockIllustration from './dock-illustration.jsx';
import PropTypes from 'prop-types';
import React from 'react';

import {
    PLANET_EDITOR_ACCOUNT_OPEN_EVENT,
    PLANET_EDITOR_ACCOUNT_SLOT_EVENT,
    PLANET_AI_ASSISTANT_STATE_EVENT,
    PLANET_BACKPACK_STATE_EVENT,
    PLANET_BACKPACK_TOGGLE_EVENT,
    PLANET_COLLABORATION_INVITE_READY_EVENT,
    PLANET_COLLABORATION_INVITE_STATE_EVENT,
    PLANET_COLLABORATION_PERMISSIONS_READY_EVENT,
    PLANET_COLLABORATION_PERMISSIONS_STATE_EVENT,
    PLANET_PROJECT_CHAT_READY_EVENT,
    PLANET_PROJECT_CHAT_STATE_EVENT
} from '../../lib/editor-dock-events';
import {collaborationEnabled} from '../../lib/planet-collaboration';
import {isPlanetProjectRoute} from '../../lib/planet-project-loader';
import {closeDockPanels} from '../../lib/dock-panel-manager';
import ExpandableTabs from './expandable-tabs.jsx';
import EditorMoreMenu from './editor-more-menu.jsx';
import EditorFullscreenButton from './editor-fullscreen-button.jsx';
import DockGuide from './dock-guide.jsx';
import {DockSaveButton, DockSavePanel, useDockSaveStatus} from './dock-save-status.jsx';

import styles from './editor-dock.css';

const TAP_SLOP = 8;

const EditorDock = ({
    extensionLibraryVisible,
    hasBackpack,
    guideReady,
    onGuideViewChange,
    mobileLayout,
    readOnly,
    saveAvailable,
    showSaveFilePicker,
    onOpenExtensionLibrary
}) => {
    const save = useDockSaveStatus(saveAvailable && isPlanetProjectRoute());
    const dockRef = React.useRef(null);
    const moreButtonRef = React.useRef(null);
    const [pinned, setPinned] = React.useState(false);
    const [openMenu, setOpenMenu] = React.useState(null);
    const [chatState, setChatState] = React.useState({connected: false, open: false, unread: 0});
    const [aiOpen, setAiOpen] = React.useState(false);
    const [backpackOpen, setBackpackOpen] = React.useState(false);
    const [inviteOpen, setInviteOpen] = React.useState(false);
    const [permissionsOpen, setPermissionsOpen] = React.useState(false);
    const chatAvailable = isPlanetProjectRoute() && collaborationEnabled();
    React.useLayoutEffect(() => {
        window.dispatchEvent(new CustomEvent(PLANET_EDITOR_ACCOUNT_SLOT_EVENT));
        return () => window.dispatchEvent(new CustomEvent(PLANET_EDITOR_ACCOUNT_SLOT_EVENT));
    }, []);

    React.useEffect(() => {
        const dock = dockRef.current;
        const container = dock.parentElement;

        let animationFrame = null;
        let resizeObserver = null;
        const observedElements = new Set();
        const getVisibleRect = selector => {
            const element = document.querySelector(selector);
            if (!element) return null;
            const computedStyle = window.getComputedStyle(element);
            const rect = element.getBoundingClientRect();
            if (
                computedStyle.display === 'none' ||
                computedStyle.visibility === 'hidden' ||
                rect.width <= 0 ||
                rect.height <= 0
            ) return null;
            return {element, rect};
        };
        const observeElement = element => {
            if (!resizeObserver || !element || observedElements.has(element)) return;
            observedElements.add(element);
            resizeObserver.observe(element);
        };
        const updatePosition = () => {
            animationFrame = null;
            const containerRect = container.getBoundingClientRect();
            const workspace = getVisibleRect('.blocklySvg');

            if (!workspace) {
                dock.style.removeProperty('--editor-dock-center-x');
                dock.style.removeProperty('--editor-dock-max-width');
                return;
            }

            const toolbox = getVisibleRect('.blocklyToolboxDiv');
            const flyout = getVisibleRect('.blocklyFlyoutBackground') || getVisibleRect('.blocklyFlyout');
            observeElement(workspace.element);
            observeElement(toolbox && toolbox.element);
            observeElement(flyout && flyout.element);

            let workspaceLeft = Math.max(containerRect.left, workspace.rect.left);
            let workspaceRight = Math.min(containerRect.right, workspace.rect.right);
            const containerIsRtl = window.getComputedStyle(container).direction === 'rtl';

            if (containerIsRtl) {
                if (toolbox) workspaceRight = Math.min(workspaceRight, toolbox.rect.left);
                if (flyout) workspaceRight = Math.min(workspaceRight, flyout.rect.left);
            } else {
                if (toolbox) workspaceLeft = Math.max(workspaceLeft, toolbox.rect.right);
                if (flyout) workspaceLeft = Math.max(workspaceLeft, flyout.rect.right);
            }

            const workspaceWidth = workspaceRight - workspaceLeft;
            if (workspaceWidth <= 0) {
                dock.style.removeProperty('--editor-dock-center-x');
                dock.style.removeProperty('--editor-dock-max-width');
                return;
            }

            const center = workspaceLeft + (workspaceWidth / 2) - containerRect.left;
            dock.style.setProperty('--editor-dock-center-x', `${center}px`);
            dock.style.setProperty('--editor-dock-max-width', `${Math.max(workspaceWidth - 16, 0)}px`);
        };
        const schedulePositionUpdate = () => {
            if (animationFrame !== null) cancelAnimationFrame(animationFrame);
            animationFrame = requestAnimationFrame(updatePosition);
        };
        const mutationContainsWorkspace = mutation => [...mutation.addedNodes, ...mutation.removedNodes]
            .some(node => node.nodeType === Node.ELEMENT_NODE && (
                node.matches('.blocklySvg') || node.querySelector('.blocklySvg')
            ));
        const mutationObserver = new MutationObserver(mutations => {
            if (mutations.some(mutationContainsWorkspace)) schedulePositionUpdate();
        });

        resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedulePositionUpdate);
        observeElement(container);
        mutationObserver.observe(container, {childList: true, subtree: true});
        schedulePositionUpdate();
        window.addEventListener('resize', schedulePositionUpdate);

        return () => {
            if (animationFrame !== null) cancelAnimationFrame(animationFrame);
            if (resizeObserver) resizeObserver.disconnect();
            mutationObserver.disconnect();
            window.removeEventListener('resize', schedulePositionUpdate);
        };
    }, []);

    React.useLayoutEffect(() => {
        const handleChatState = ({detail}) => {
            const motionAllowed = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            setChatState(previous => {
                const arrived = detail.unread > previous.unread;
                return {
                    ...detail,
                    hopping: detail.unread > 0 && motionAllowed && (arrived || previous.hopping),
                    revealBadge: detail.unread > 0 && ((arrived && !previous.unread) || previous.revealBadge)
                };
            });
        };
        window.addEventListener(PLANET_PROJECT_CHAT_STATE_EVENT, handleChatState);
        if (window.PlanetProjectChat) setChatState(window.PlanetProjectChat.getState());
        return () => window.removeEventListener(PLANET_PROJECT_CHAT_STATE_EVENT, handleChatState);
    }, []);

    React.useEffect(() => {
        const closeLocalMenu = () => setOpenMenu(null);
        window.addEventListener('planet-dock-panel-mounted', closeLocalMenu);
        const handleAiState = event => setAiOpen(Boolean(event.detail && event.detail.open));
        const handleBackpackState = event => setBackpackOpen(Boolean(event.detail && event.detail.open));
        const handleInviteState = event => setInviteOpen(Boolean(event.detail && event.detail.open));
        const handlePermissionsState = event => setPermissionsOpen(Boolean(event.detail && event.detail.open));
        const handleEscape = event => {
            if (event.key === 'Escape' && openMenu) {
                const trigger = dockRef.current.querySelector('[data-dock-item][aria-expanded="true"]');
                event.preventDefault();
                setOpenMenu(null);
                if (trigger) trigger.focus({preventScroll: true});
            }
        };
        window.addEventListener(PLANET_AI_ASSISTANT_STATE_EVENT, handleAiState);
        window.addEventListener(PLANET_BACKPACK_STATE_EVENT, handleBackpackState);
        window.addEventListener(PLANET_COLLABORATION_INVITE_STATE_EVENT, handleInviteState);
        window.addEventListener(PLANET_COLLABORATION_PERMISSIONS_STATE_EVENT, handlePermissionsState);
        document.addEventListener('keydown', handleEscape, true);
        return () => {
            window.removeEventListener('planet-dock-panel-mounted', closeLocalMenu);
            window.removeEventListener(PLANET_AI_ASSISTANT_STATE_EVENT, handleAiState);
            window.removeEventListener(PLANET_BACKPACK_STATE_EVENT, handleBackpackState);
            window.removeEventListener(PLANET_COLLABORATION_INVITE_STATE_EVENT, handleInviteState);
            window.removeEventListener(PLANET_COLLABORATION_PERMISSIONS_STATE_EVENT, handlePermissionsState);
            document.removeEventListener('keydown', handleEscape, true);
        };
    }, [openMenu, mobileLayout]);

    React.useEffect(() => {
        const viewport = window.visualViewport;
        if (!mobileLayout || !viewport) return;
        const dock = dockRef.current;
        const fitKeyboard = () => {
            const bottom = Math.max(0, document.documentElement.clientHeight - viewport.height - viewport.offsetTop);
            dock.style.setProperty('--dock-keyboard-inset', `${bottom}px`);
            dock.style.setProperty('--dock-visible-height', `${viewport.height}px`);
        };
        fitKeyboard();
        viewport.addEventListener('resize', fitKeyboard);
        viewport.addEventListener('scroll', fitKeyboard);
        return () => {
            viewport.removeEventListener('resize', fitKeyboard);
            viewport.removeEventListener('scroll', fitKeyboard);
            dock.style.removeProperty('--dock-keyboard-inset');
            dock.style.removeProperty('--dock-visible-height');
        };
    }, [mobileLayout]);

    const pendingReady = React.useRef(null);
    const cancelPending = React.useCallback(() => {
        if (pendingReady.current) {
            const {name, listener} = pendingReady.current;
            window.removeEventListener(name, listener);
            pendingReady.current = null;
        }
    }, []);
    React.useLayoutEffect(() => {
        const dock = dockRef.current;
        const closeForAccount = () => {
            cancelPending();
            setOpenMenu(null);
            closeDockPanels(dock);
        };
        window.addEventListener(PLANET_EDITOR_ACCOUNT_OPEN_EVENT, closeForAccount);
        let press = null;
        // Document-level events are retargeted to the host of a panel's shadow root.
        const isOutside = target => !dock.contains(target) &&
            !(target.closest && target.closest('.ReactModalPortal, [data-project-chat-toasts]'));
        const start = event => {
            press = null;
            if (pinned || !event.isPrimary || event.button !== 0 || !isOutside(event.target)) return;
            const expanded = dock.querySelector('[data-dock-panel], [data-dock-item][aria-expanded="true"]');
            if (!pendingReady.current && !expanded) return;
            press = {id: event.pointerId, x: event.clientX, y: event.clientY};
        };
        const track = event => {
            if (press && press.id === event.pointerId &&
                Math.hypot(event.clientX - press.x, event.clientY - press.y) > TAP_SLOP) press = null;
        };
        const finish = event => {
            track(event);
            if (!press || press.id !== event.pointerId) return;
            press = null;
            if (isOutside(event.target)) {
                cancelPending();
                setOpenMenu(null);
                closeDockPanels(dock);
            }
        };
        const cancel = () => { press = null; };
        // Blockly can consume workspace events. Observe the gesture without intercepting it.
        document.addEventListener('pointerdown', start, true);
        document.addEventListener('pointermove', track, true);
        document.addEventListener('pointerup', finish, true);
        document.addEventListener('pointercancel', cancel, true);
        return () => {
            window.removeEventListener(PLANET_EDITOR_ACCOUNT_OPEN_EVENT, closeForAccount);
            document.removeEventListener('pointerdown', start, true);
            document.removeEventListener('pointermove', track, true);
            document.removeEventListener('pointerup', finish, true);
            document.removeEventListener('pointercancel', cancel, true);
            cancelPending();
        };
    }, [cancelPending, pinned]);
    const toggleTool = (api, name) => {
        cancelPending();
        setOpenMenu(null);
        if (api) {
            api.toggle();
            return;
        }
        const listener = event => {
            cancelPending();
            if (event.detail) event.detail.toggle();
        };
        pendingReady.current = {name, listener};
        window.addEventListener(name, listener);
    };
    const toggleChat = () => {
        if (!chatAvailable) return;
        toggleTool(window.PlanetProjectChat, PLANET_PROJECT_CHAT_READY_EVENT);
    };
    const toggleAi = () => {
        toggleTool(window.PlanetAiAssistant, 'planet-ai-assistant-ready');
    };
    const toggleBackpack = () => {
        if (!hasBackpack) return;
        cancelPending();
        setOpenMenu(null);
        window.dispatchEvent(new CustomEvent(PLANET_BACKPACK_TOGGLE_EVENT));
    };
    const togglePermissions = () => {
        if (!chatAvailable) return;
        toggleTool(window.PlanetCollaborationPermissions, PLANET_COLLABORATION_PERMISSIONS_READY_EVENT);
    };
    const toggleInvite = () => {
        if (!chatAvailable) return;
        toggleTool(window.PlanetCollaborationInvite, PLANET_COLLABORATION_INVITE_READY_EVENT);
    };
    const toggleLocalMenu = kind => {
        cancelPending();
        closeDockPanels();
        setOpenMenu(previous => (previous === kind ? null : kind));
    };
    const openExtensionLibrary = () => {
        setOpenMenu(null);
        cancelPending();
        closeDockPanels();
        if (!extensionLibraryVisible) onOpenExtensionLibrary();
    };

    const renderDockButton = ({
        active = false,
        buttonRef,
        controls,
        unread = 0,
        disabled = false,
        expanded,
        icon,
        label,
        shortLabel = label,
        popup,
        onClick
    }) => (
        <button
            aria-controls={controls || (typeof expanded === 'boolean' ? 'editor-dock-content' : null)}
            aria-expanded={expanded}
            aria-haspopup={popup}
            aria-label={unread ? `${label}，${unread} 条未读消息` : label}
            aria-pressed={active}
            className={classNames(styles.item, {[styles.active]: active})}
            data-dock-item
            data-dock-tool={icon}
            disabled={disabled}
            key={label}
            ref={buttonRef}
            title={label}
            type="button"
            onClick={onClick}
        >
            {icon === 'chat' ? (
                <span
                    className={classNames(styles.chatIcon, {[styles.chatAlert]: chatState.hopping})}
                    onAnimationEnd={event => {
                        if (event.target.hasAttribute('data-dock-illustration')) {
                            setChatState(previous => ({...previous, hopping: false}));
                        }
                    }}
                >
                    <DockIllustration name={icon} />
                    {unread > 0 && <span
                        aria-hidden="true"
                        className={classNames(styles.unreadBadge, {[styles.revealBadge]: chatState.revealBadge})}
                    >{unread > 99 ? '99+' : unread}</span>}
                </span>
            ) : <DockIllustration name={icon} />}
            <span aria-hidden="true" className={styles.label}>{shortLabel}</span>
        </button>
    );

    const closeMenu = React.useCallback(() => setOpenMenu(null), []);
    const renderSecondaryTools = () => (
        <React.Fragment>
            {mobileLayout && <EditorFullscreenButton
                className={styles.item}
                labelClassName={styles.label}
                onComplete={closeMenu}
            />}
            <span aria-hidden="true" className={styles.separator} role="separator" />
            {renderDockButton({
                active: inviteOpen,
                disabled: !chatAvailable,
                expanded: inviteOpen,
                icon: 'invite',
                label: chatAvailable ? '邀请协作' : '邀请协作（需协作模式）',
                shortLabel: '邀请',
                onClick: toggleInvite
            })}
            {renderDockButton({
                active: chatState.open,
                unread: chatState.unread,
                disabled: !chatAvailable,
                expanded: chatState.open,
                icon: 'chat',
                label: chatAvailable ? '项目聊天' : '项目聊天（需协作模式）',
                shortLabel: '聊天',
                onClick: toggleChat
            })}
            {renderDockButton({
                active: permissionsOpen,
                disabled: !chatAvailable,
                expanded: permissionsOpen,
                icon: 'permissions',
                label: chatAvailable ? '角色权限' : '角色权限（需协作模式）',
                shortLabel: '权限',
                onClick: togglePermissions
            })}
            {renderDockButton({
                active: extensionLibraryVisible,
                expanded: extensionLibraryVisible,
                icon: 'extensions',
                label: '扩展',
                onClick: openExtensionLibrary
            })}
            {renderDockButton({
                active: aiOpen,
                expanded: aiOpen,
                icon: 'assistant',
                label: 'AI 助手',
                onClick: toggleAi
            })}
            <span aria-hidden="true" className={styles.separator} role="separator" />
            {renderDockButton({
                active: backpackOpen,
                disabled: !hasBackpack,
                expanded: backpackOpen,
                icon: 'backpack',
                label: hasBackpack ? '书包' : '书包暂不可用',
                shortLabel: '书包',
                onClick: toggleBackpack
            })}
        </React.Fragment>
    );

    return (
        <React.Fragment>
            <nav
                aria-label="编辑器快捷工具"
                className={styles.root}
                data-editor-dock
                ref={dockRef}
            >
                <ExpandableTabs
                    content={
                        <React.Fragment>
                            <div data-editor-dock-panel-slot />
                            {saveAvailable && <DockSavePanel
                                open={openMenu === 'save'}
                                save={save}
                                showSaveFilePicker={showSaveFilePicker}
                            />}
                            {mobileLayout && !readOnly && <EditorMoreMenu
                                open={openMenu === 'more'}
                                triggerRef={moreButtonRef}
                                onClose={closeMenu}
                            />}
                        </React.Fragment>
                    }
                >
                    {saveAvailable && <DockSaveButton
                        open={openMenu === 'save'}
                        save={save}
                        onClick={event => {
                            if (event.detail === 0 && openMenu !== 'save') requestAnimationFrame(() => {
                                const panel = dockRef.current && dockRef.current.querySelector('#editor-dock-save-panel');
                                if (panel && !panel.hidden) panel.focus({preventScroll: true});
                            });
                            toggleLocalMenu('save');
                        }}
                    />}
                    {!readOnly && <div className={styles.tools}>
                        {renderSecondaryTools()}
                        {mobileLayout && renderDockButton({
                            active: openMenu === 'more',
                            buttonRef: moreButtonRef,
                            controls: 'editor-more-menu',
                            expanded: openMenu === 'more',
                            icon: 'more',
                            label: '更多',
                            popup: 'dialog',
                            onClick: () => toggleLocalMenu('more')
                        })}
                    </div>}
                    <button
                        aria-controls="editor-dock-content"
                        aria-label="固定 Dock"
                        aria-pressed={pinned}
                        className={styles.pinButton}
                        title={pinned ? '取消固定 Dock' : '固定 Dock，点击工作区时保持展开'}
                        type="button"
                        onClick={() => setPinned(previous => !previous)}
                    >
                        <Pin aria-hidden="true" size={16} />
                    </button>
                    <div className={styles.accountRow} data-editor-account-slot />
                </ExpandableTabs>
            </nav>
            {!readOnly && <DockGuide onViewChange={onGuideViewChange} dockRef={dockRef} mobileLayout={mobileLayout} ready={guideReady} saveAvailable={saveAvailable} />}
        </React.Fragment>
    );
};

EditorDock.propTypes = {
    extensionLibraryVisible: PropTypes.bool,
    hasBackpack: PropTypes.bool,
    guideReady: PropTypes.bool,
    onGuideViewChange: PropTypes.func,
    mobileLayout: PropTypes.bool,
    readOnly: PropTypes.bool,
    saveAvailable: PropTypes.bool,
    showSaveFilePicker: PropTypes.func,
    onOpenExtensionLibrary: PropTypes.func.isRequired
};

EditorDock.defaultProps = {
    extensionLibraryVisible: false,
    hasBackpack: false,
    mobileLayout: false,
    readOnly: false
};

export default EditorDock;
