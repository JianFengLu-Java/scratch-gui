import React from 'react';
import PropTypes from 'prop-types';
import {loadPlanetMessageUi} from '../../lib/planet-message-ui';
import styles from './planet-project-chat.css';

// React 16 owns the chat contents. The site's React root projects them through a
// slot so switching the tab skin never tears down the editor's composer or audio.
const useChatSurface = (method, props) => {
    const host = React.useRef(null);
    const instance = React.useRef(null);
    const latest = React.useRef(props);
    React.useLayoutEffect(() => {
        latest.current = props;
        if (instance.current) instance.current.update(props);
    }, [props]);
    React.useEffect(() => {
        let active = true;
        loadPlanetMessageUi().then(runtime => {
            if (active) instance.current = runtime[method](host.current, latest.current);
        }).catch(() => { /* Light DOM stays usable if the shared bundle is unavailable. */ });
        return () => {
            active = false;
            if (instance.current) instance.current.unmount();
            instance.current = null;
        };
    }, [method]);
    return host;
};

export const PlanetChatTabs = ({view, onViewChange, children}) => {
    const props = React.useMemo(() => ({view, onViewChange}), [view, onViewChange]);
    const host = useChatSurface('mountProjectChatTabs', props);
    return <div className={styles.roomShell} ref={host}>{children}</div>;
};
PlanetChatTabs.propTypes = {view: PropTypes.string, onViewChange: PropTypes.func, children: PropTypes.node};

const NOTICE_DURATION = 5000;
const MAX_VISIBLE_NOTICES = 3;
const noticeShape = PropTypes.shape({
    id: PropTypes.string.isRequired,
    title: PropTypes.string.isRequired,
    href: PropTypes.string.isRequired
});

// This light-DOM row also keeps the link usable while the shared UI is loading.
const ChatNotice = ({notice, paused, onDismiss, onView}) => {
    const remaining = React.useRef(NOTICE_DURATION);
    React.useEffect(() => {
        if (paused) return undefined;
        const start = Date.now();
        const timer = setTimeout(() => onDismiss(notice.id), remaining.current);
        return () => {
            clearTimeout(timer);
            remaining.current = Math.max(0, remaining.current - (Date.now() - start));
        };
    }, [notice.id, paused, onDismiss]);
    return <li
        className={styles.chatToast}
        style={{animationDuration: `${NOTICE_DURATION}ms`, animationPlayState: paused ? 'paused' : 'running'}}
    >
        <span>{notice.title}</span>
        <a href={notice.href} onClick={event => { event.preventDefault(); onView(notice.id); }}>{'点击查看'}</a>
    </li>;
};
ChatNotice.propTypes = {
    notice: noticeShape.isRequired, paused: PropTypes.bool.isRequired,
    onDismiss: PropTypes.func.isRequired, onView: PropTypes.func.isRequired
};

export const PlanetChatToasts = ({queue, onDismiss, onView}) => {
    const notices = React.useMemo(() => queue.slice(0, MAX_VISIBLE_NOTICES), [queue]);
    const props = React.useMemo(() => ({notices, onView, onDismiss}), [notices, onView, onDismiss]);
    const host = useChatSurface('mountProjectChatToasts', props);
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    return <div
        className={styles.chatToastRegion}
        data-project-chat-toasts=""
        onBlur={() => setFocused(false)}
        onFocus={() => setFocused(true)}
        onPointerEnter={event => setHovered(event.pointerType === 'mouse')}
        onPointerLeave={() => setHovered(false)}
        ref={host}
    >
        <ol aria-live="polite" className={styles.chatToastList}>
            {notices.map(notice => <ChatNotice
                key={notice.id}
                notice={notice}
                onDismiss={onDismiss}
                onView={onView}
                paused={hovered || focused}
            />)}
        </ol>
    </div>;
};
PlanetChatToasts.propTypes = {
    queue: PropTypes.arrayOf(noticeShape).isRequired, onDismiss: PropTypes.func.isRequired, onView: PropTypes.func.isRequired
};

export const PlanetChatAuthor = ({person, children}) => {
    const {userId, nickname, member, verification} = person;
    const props = React.useMemo(() => ({
        userId: typeof userId === 'string' || Number.isSafeInteger(userId) ? String(userId) : undefined,
        nickname: nickname || '协作者', member, verification
    }), [userId, nickname, member, verification]);
    const host = useChatSurface('mountChatAuthor', props);
    return <span className={styles.authorHost} ref={host}>{children || props.nickname}</span>;
};
PlanetChatAuthor.propTypes = {person: PropTypes.object.isRequired, children: PropTypes.node};
