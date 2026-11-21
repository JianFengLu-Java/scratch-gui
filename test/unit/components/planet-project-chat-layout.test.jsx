import fs from 'fs';
import path from 'path';
import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {shallow} from 'enzyme';

import PlanetProjectChat from '../../../src/components/menu-bar/planet-project-chat';
import PlanetBubbleMessage from '../../../src/components/menu-bar/planet-bubble-message';
import {PlanetChatAuthor, PlanetChatToasts} from '../../../src/components/menu-bar/planet-chat-runtime';

jest.mock('react-dom', () => ({
    ...jest.requireActual('react-dom'),
    createPortal: children => children
}));
jest.mock('@shadcn/react/message-scroller', () => ({
    MessageScroller: {
        Provider: 'ScrollerProvider', Root: 'ScrollerRoot', Viewport: 'ScrollerViewport',
        Content: 'ScrollerContent', Item: 'ScrollerItem'
    }
}), {virtual: true});
jest.mock('../../../src/lib/planet-collaboration', () => ({
    collaborationEnabled: () => true,
    getPlanetCollaborationChatState: () => ({messages: [], ownUserId: 'self'}),
    mergePlanetChatMessages: jest.requireActual('../../../src/lib/planet-collaboration').mergePlanetChatMessages
}));
jest.mock('../../../src/lib/planet-project-loader', () => ({isPlanetProjectRoute: () => true}));
jest.mock('../../../src/lib/planet-message-ui', () => ({loadPlanetMessageUi: () => new Promise(() => {})}));
jest.mock('../../../src/components/editor-dock/dock-panel', () => 'DockPanel');
jest.mock('../../../src/components/editor-dock/planet-user-avatar', () => 'PlanetUserAvatar');
jest.mock('../../../src/components/menu-bar/planet-rich-message-composer', () => 'Composer');
jest.mock('../../../src/components/menu-bar/planet-message-text', () => 'MessageText');
jest.mock('../../../src/components/menu-bar/planet-project-voice', () => ({
    PlanetProjectVoiceControls: 'VoiceControls', PlanetProjectVoiceMessage: 'VoiceMessage'
}));

describe('mobile IM message layout', () => {
    let wrapper;
    beforeEach(() => {
        global.document = {body: {}, hidden: false, removeEventListener: jest.fn()};
        global.window = {removeEventListener: jest.fn()};
        wrapper = shallow(<PlanetProjectChat />, {disableLifecycleMethods: true});
        wrapper.setState({open: true, connected: true, messages: [
            {messageId: '1', userId: 'friend', nickname: '星球创作者', content: '你好',
                sentAt: '2026-08-30T09:28:00+08:00'},
            {messageId: '2', userId: 'self', nickname: '自己', content: '收到',
                sentAt: '2026-08-30T09:29:00+08:00'}
        ]});
    });
    afterEach(() => {
        wrapper.unmount();
        delete global.document;
        delete global.window;
    });

    test('counts only new messages from collaborators until the latest chat is visible', () => {
        const chat = wrapper.instance();
        const sentAt = '2026-08-30T09:30:00+08:00';
        const receive = (messageId, userId) => chat.handleChatEvent({detail: {
            type: 'chat-message', message: {messageId, userId, sentAt}
        }});
        chat.handleClose();
        chat.handleChatEvent({detail: {type: 'chat-history', messages: [{messageId: 'history', sentAt}]}});
        receive('history', 'friend');
        receive('own', 'self');
        expect(chat.getDockState().unread).toBe(0);
        expect(wrapper.find(PlanetChatToasts)).toHaveLength(0);
        receive('live', 'friend');
        receive('live', 'friend');
        expect(chat.getDockState().unread).toBe(1);
        expect(wrapper.find(PlanetChatToasts).prop('queue')).toEqual([
            {id: 'live', title: '收到了一条项目聊天消息', href: '#planet-chat-message-live'}
        ]);
        chat.handleOpen();
        chat.handleReadPosition(true);
        expect(chat.getDockState().unread).toBe(0);
        receive('already-reading', 'friend');
        expect(chat.getDockState().unread).toBe(0);
        expect(wrapper.state('toastQueue').map(item => item.id)).toEqual(['live', 'already-reading']);
        receive('live', 'friend');
        receive('outgoing', 'self');
        expect(wrapper.state('toastQueue').map(item => item.id)).toEqual(['live', 'already-reading']);
        chat.handleReadPosition(false);
        receive('while-scrolled-up', 'friend');
        expect(chat.getDockState().unread).toBe(1);
        chat.handleViewVoice();
        chat.handleReadPosition(true);
        receive('in-voice-room', 'friend');
        expect(chat.getDockState().unread).toBe(2);
        global.document.hidden = true;
        chat.handleViewChat();
        chat.handleReadPosition(true);
        receive('background', 'friend');
        expect(chat.getDockState().unread).toBe(3);
        global.document.hidden = false;
        chat.markReadIfVisible();
        expect(chat.getDockState().unread).toBe(0);
    });

    test('queues a burst, opens the requested message from voice and clears notices when the session ends', () => {
        const chat = wrapper.instance();
        chat.handleViewVoice();
        chat.handleClose();
        for (const id of ['a', 'b', 'c', 'd', 'e', 'c']) {
            chat.handleChatEvent({detail: {type: 'chat-message', message: {
                messageId: id, userId: 'friend', nickname: '星辰', content: '测试', sentAt: '2026-08-30T09:30:00+08:00'
            }}});
        }
        const queued = () => (wrapper.state('toastQueue') || []).map(item => item.id);
        expect(queued()).toEqual(['a', 'b', 'c', 'd', 'e']);
        wrapper.find(PlanetChatToasts).prop('onDismiss')('a');
        wrapper.find(PlanetChatToasts).prop('onView')('c');
        expect(queued()).toEqual(['b', 'd', 'e']);
        expect(wrapper.state('view')).toBe('chat');
        expect(wrapper.state('open')).toBe(true);
        expect(wrapper.state('targetMessageId')).toBe('c');
        expect(wrapper.find('article#planet-chat-message-c')).toHaveLength(1);
        chat.messageLocated('b');
        expect(wrapper.state('targetMessageId')).toBe('c');
        chat.messageLocated('c');
        expect(wrapper.state('targetMessageId')).toBeNull();
        chat.handleChatEvent({detail: {type: 'collaboration-destroyed'}});
        expect(queued()).toEqual([]);
    });

    test('gives queued notices their full visible lifetime and resumes the remaining time after hover', () => {
        jest.useFakeTimers();
        const queue = ['a', 'b', 'c', 'd'].map(id => ({id, title: id, href: `#${id}`}));
        const onDismiss = jest.fn();
        const onView = jest.fn();
        const stack = notices => <PlanetChatToasts queue={notices} onDismiss={onDismiss} onView={onView} />;
        let tree;
        try {
            act(() => { tree = renderer.create(stack(queue)); });
            expect(tree.root.findAllByType('a').map(link => link.props.href)).toEqual(['#a', '#b', '#c']);
            act(() => jest.advanceTimersByTime(3000));
            act(() => tree.root.findByProps({'data-project-chat-toasts': ''}).props.onPointerEnter({pointerType: 'mouse'}));
            act(() => jest.advanceTimersByTime(6000));
            expect(onDismiss).not.toHaveBeenCalled();
            act(() => tree.root.findByProps({'data-project-chat-toasts': ''}).props.onPointerLeave());
            act(() => jest.advanceTimersByTime(2000));
            expect(onDismiss.mock.calls).toEqual([['a'], ['b'], ['c']]);
            act(() => tree.update(stack(queue.slice(3))));
            act(() => jest.advanceTimersByTime(4999));
            expect(onDismiss).toHaveBeenCalledTimes(3);
            act(() => jest.advanceTimersByTime(1));
            expect(onDismiss).toHaveBeenLastCalledWith('d');
        } finally {
            if (tree) act(() => tree.unmount());
            jest.useRealTimers();
        }
    });

    test('keeps collaborator identity on incoming and own messages', () => {
        const incoming = wrapper.find('[data-slot="message"]').at(0);
        const outgoing = wrapper.find('[data-slot="message"]').at(1);
        expect(incoming.prop('data-align')).toBe('start');
        expect(incoming.find('[data-slot="message-header"] span').first().text()).toBe('星球创作者');
        expect(outgoing.prop('data-align')).toBe('end');
        expect(outgoing.find('[data-slot="message-header"] span').first().text()).toBe('自己');
        expect(outgoing.prop('aria-label')).toBe('自己的消息');
        expect(wrapper.find('PlanetUserAvatar')).toHaveLength(2);
    });

    test('groups adjacent messages by sender across history, live text and voice', () => {
        const verification = {type: 'TEACHER', identityVerified: true};
        const own = {userId: 'self', nickname: '星光 ✦', member: true, verification};
        const other = {userId: 'friend', nickname: own.nickname};
        const message = (id, author, messageType = 'TEXT') => ({
            ...author, messageId: String(id), cursor: String(id), messageType,
            content: '收到', sentAt: '2026-08-30T09:30:00+08:00'
        });
        const history = [message(2, own), message(3, own, 'VOICE'), message(4, other)];
        const rows = () => wrapper.find('[data-slot="message"]');
        const groupStarts = () => rows().map(row => row.find('PlanetUserAvatar').length === 1);
        const receive = (type, detail) => wrapper.instance().handleChatEvent({detail: {type, ...detail}});
        receive('chat-history', {messages: history});
        receive('chat-message', {message: message(5, other)});
        receive('chat-message', {message: message(6, own)});
        expect(groupStarts()).toEqual([true, false, true, false, true]);
        expect(rows().at(1).find('VoiceMessage')).toHaveLength(1);
        expect(rows().at(1).find(PlanetChatAuthor)).toHaveLength(0);
        expect(rows().at(0).find(PlanetChatAuthor).prop('person')).toEqual(expect.objectContaining(own));
        expect(rows().at(4).prop('aria-label')).toBe('星光 ✦的消息');
        receive('chat-history', {messages: [message(1, own), ...wrapper.state('messages')]});
        expect(groupStarts()).toEqual([true, false, false, true, false, true]);
        expect(wrapper.find('ScrollerItem').map(item => item.prop('messageId'))).toEqual(['1','2','3','4','5','6']);
    });

    test('marks the first message, local day changes and five-minute gaps without timestamping each bubble', () => {
        const times = ['2026-08-30T23:58:00', '2026-08-30T23:59:00', '2026-08-31T00:00:00',
            '2026-08-31T00:04:59', '2026-08-31T00:09:59', 'invalid'];
        wrapper.setState({messages: times.map((sentAt, index) => ({
            messageId: String(index), userId: 'self', nickname: '星辰', sentAt
        }))});
        const items = wrapper.find('ScrollerItem');
        expect(items.find('time').map(time => time.prop('data-time-divider'))).toEqual([true, false, true, false, true]);
        expect(items.at(1).find('article').prop('aria-describedby')).toBe(items.at(1).find('time').prop('id'));
        expect(items.at(1).find('article').prop('tabIndex')).toBe(0);
        expect(items.at(4).find('[data-slot="message-header"]')).toHaveLength(1);
        expect(items.at(5).find('time')).toHaveLength(0);
        expect(items.find(PlanetBubbleMessage).everyWhere(bubble => bubble.prop('timeLabel') === undefined)).toBe(true);
    });

    test('keeps voice messages in the same bubble and metadata structure', () => {
        wrapper.setState({messages: [{
            messageId: '3', userId: 'friend', nickname: '', messageType: 'VOICE',
            sentAt: '2026-08-30T09:30:00+08:00'
        }]});
        expect(wrapper.find('[data-slot="message-header"] span').first().text()).toBe('协作者');
        expect(wrapper.find('[data-slot="bubble-content"]').find('VoiceMessage')).toHaveLength(1);
        expect(wrapper.find('[data-slot="message-time"]')).toHaveLength(1);
    });

    test('centers nicknames and avatars in one row on both sides', () => {
        const css = fs.readFileSync(path.resolve(__dirname,
            '../../../src/components/menu-bar/planet-project-chat.css'), 'utf8');
        const avatarRule = css.match(/\.message-avatar\s*\{([^}]*)\}/)[1];
        const imageRule = css.match(/\.message-avatar > span\s*\{([^}]*)\}/)[1];
        expect(css).toMatch(/\.message\s*\{[^}]*--message-avatar-size:\s*32px;/);
        expect(css).toContain('grid-template-areas: "avatar header" ". body";');
        expect(css).toContain('grid-template-areas: "header avatar" "body .";');
        expect(imageRule).toContain('height: var(--message-avatar-size);');
        expect(imageRule).toContain('width: var(--message-avatar-size);');
        expect(avatarRule).toContain('align-self: center;');
    });
});
