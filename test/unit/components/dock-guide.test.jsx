import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import DockGuide from '../../../src/components/editor-dock/dock-guide';
import {DOCK_GUIDE_STORAGE_KEY, DOCK_GUIDE_START_EVENT, dockGuideSteps} from '../../../src/lib/editor-dock-guide';

jest.mock('react-dom', () => ({...jest.requireActual('react-dom'), createPortal: children => children}));

describe('first-use dock walkthrough', () => {
    let renderer;
    let storage;
    let events;
    let dockRef;

    beforeEach(() => {
        storage = new Map();
        events = new Map();
        global.localStorage = {
            getItem: key => storage.get(key) || null,
            setItem: (key, value) => storage.set(key, value)
        };
        global.window = {
            innerWidth: 1440, innerHeight: 900,
            addEventListener: (type, handler) => events.set(type, handler),
            removeEventListener: type => events.delete(type)
        };
        global.document = {body: {}, addEventListener: jest.fn(), removeEventListener: jest.fn()};
        const anchor = {
            getBoundingClientRect: () => ({left: 500, top: 800, right: 548, bottom: 852, width: 48, height: 52}),
            matches: () => true, scrollIntoView: jest.fn(), focus: jest.fn()
        };
        const editor = {
            querySelector: selector => selector === '.blocklyFlyoutBackground' ? null : anchor,
            querySelectorAll: () => [anchor]
        };
        dockRef = {current: {closest: () => editor}};
    });
    afterEach(() => {
        if (renderer) act(() => renderer.unmount());
        renderer = null;
        delete global.localStorage;
        delete global.window;
        delete global.document;
        delete global.ResizeObserver;
    });
    const mount = props => act(() => {
        renderer = TestRenderer.create(<DockGuide dockRef={dockRef} ready {...props} />, {
            createNodeMock: () => ({offsetHeight: 240, focus: jest.fn(), contains: () => true})
        });
    });
    const click = label => act(() => renderer.root.findAllByType('button')
        .find(button => button.props.children === label).props.onClick());
    const title = () => renderer.root.findByProps({id: 'dock-guide-title'}).children.join('');

    test.each([false, true])('covers every desktop/mobile tool and stays dismissed after completing (mobile=%s)', mobile => {
        mount({mobileLayout: mobile});
        expect(renderer.root.findByProps({role: 'dialog'}).props['aria-modal']).toBe('true');
        const steps = dockGuideSteps(mobile);
        steps.forEach((step, index) => {
            expect(title()).toBe(step.title);
            click(index === steps.length - 1 ? '完成' : '下一步');
        });
        expect(renderer.root.findAllByProps({role: 'dialog'})).toHaveLength(0);
        expect(JSON.parse(storage.get(DOCK_GUIDE_STORAGE_KEY)).status).toBe('completed');
        act(() => renderer.unmount());
        mount({mobileLayout: mobile});
        expect(renderer.root.findAllByProps({role: 'dialog'})).toHaveLength(0);
    });

    test('resumes an interrupted step, goes back, skips, and can restart from the editor menu', () => {
        mount(); click('下一步'); click('下一步');
        act(() => renderer.unmount()); mount();
        expect(title()).toBe('项目聊天');
        click('上一步'); expect(title()).toBe('邀请协作者');
        click('跳过');
        expect(JSON.parse(storage.get(DOCK_GUIDE_STORAGE_KEY)).status).toBe('skipped');
        act(() => events.get(DOCK_GUIDE_START_EVENT)());
        expect(title()).toBe('保存作品');
    });

    test('waits until the editor finishes loading and tolerates unavailable storage', () => {
        global.localStorage.getItem = () => { throw new Error('restricted'); };
        global.localStorage.setItem = () => { throw new Error('restricted'); };
        mount({ready: false});
        expect(renderer.root.findAllByProps({role: 'dialog'})).toHaveLength(0);
        act(() => renderer.update(<DockGuide dockRef={dockRef} ready />));
        expect(title()).toBe('保存作品');
        click('跳过');
        expect(renderer.root.findAllByProps({role: 'dialog'})).toHaveLength(0);
    });

    test('previews the scene for a resumed stage step and releases it on skip', () => {
        storage.set(DOCK_GUIDE_STORAGE_KEY, JSON.stringify({status: 'learning', step: 'stage'}));
        const onViewChange = jest.fn();
        mount({mobileLayout: true, onViewChange});
        expect(title()).toBe('舞台区域');
        expect(onViewChange).toHaveBeenLastCalledWith('scene');
        click('上一步');
        expect(title()).toBe('代码区域');
        expect(onViewChange).toHaveBeenLastCalledWith('blocks');
        click('跳过');
        expect(onViewChange).toHaveBeenLastCalledWith(null);
    });

    test('resumes at the next available menu when the saved menu is absent', () => {
        storage.set(DOCK_GUIDE_STORAGE_KEY, JSON.stringify({status: 'learning', step: 'file'}));
        const editor = dockRef.current.closest();
        editor.querySelector = () => null;
        const onViewChange = jest.fn();
        mount({onViewChange});
        expect(title()).toBe('编辑菜单');
        expect(onViewChange).toHaveBeenLastCalledWith('commands');
        click('下一步');
        expect(title()).toBe('课程');
        click('完成');
        expect(onViewChange).toHaveBeenLastCalledWith(null);
    });

    test('keeps the spotlight aligned when the Dock changes width after centering', () => {
        let left = 200;
        let notify;
        const observed = new Set();
        global.ResizeObserver = class {
            constructor (callback) { notify = callback; }
            observe (element) { observed.add(element); }
            disconnect () {}
        };
        dockRef.current.closest().querySelectorAll = () => [{
            getBoundingClientRect: () => ({left, right: left + 48, top: 800, bottom: 852, width: 48, height: 52}),
            matches: () => true,
            scrollIntoView: jest.fn(), focus: jest.fn()
        }];
        mount();
        const spotlightLeft = () => renderer.root.findAllByType('div')
            .find(node => node.props.style && node.props.style.width === 54).props.style.left;
        expect(spotlightLeft()).toBe(197);
        left = 326;
        if (observed.has(dockRef.current)) act(() => notify());
        expect(spotlightLeft()).toBe(323);
    });
});
