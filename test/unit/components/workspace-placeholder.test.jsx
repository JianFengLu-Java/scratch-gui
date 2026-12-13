import React from 'react';
import {shallow} from 'enzyme';
import WorkspacePlaceholder from '../../../src/components/menu-bar/workspace-placeholder.jsx';

import * as practice from '../../../src/lib/planet-forest-practice';

describe('course floating window', () => {
    beforeEach(() => {
        global.window = {innerWidth: 1024, innerHeight: 768, location: new URL('http://localhost/create/10/editor'),
            addEventListener: jest.fn(),
            removeEventListener: jest.fn()};
    });
    afterEach(() => { jest.restoreAllMocks(); delete global.window; });
    test('mounts the embedded player only while open', () => {
        const wrapper = shallow(<WorkspacePlaceholder />);
        expect(wrapper.find('iframe').exists()).toBe(false);
        wrapper.find('button').simulate('click');
        expect(wrapper.find('iframe').prop('src')).toBe('/editor-courses');
        wrapper.instance().trigger.current = {focus: jest.fn()};
        wrapper.find('[aria-label="关闭课程窗口并停止播放"]').simulate('click');
        expect(wrapper.find('iframe').exists()).toBe(false);
        expect(wrapper.instance().trigger.current.focus).toHaveBeenCalled();
        wrapper.unmount();
    });
    test('opens the bound episode immediately and only listens to its own course window', async () => {
        window.location = new URL('http://localhost/create/10/editor?forestStage=120');
        const save = jest.spyOn(practice, 'saveForestSnapshot').mockResolvedValue('221');
        const vm = {};
        const wrapper = shallow(<WorkspacePlaceholder vm={vm} projectId="10" isShowingProject />);
        expect(wrapper.find('iframe').prop('src')).toBe('/editor-courses?forestStage=120&projectId=10');
        const source = {postMessage: jest.fn()};
        const instance = wrapper.instance();
        instance.frame.current = {contentWindow: source};
        const data = {type: 'FOREST_SAVE', requestId: 'req', projectId: '10', stageId: '120'};
        const event = {data, source, origin: window.location.origin};
        await instance.receive({...event, source: {}});
        await instance.receive({...event, origin: 'https://external.example'});
        await instance.receive({...event, data: {...data, stageId: '121'}});
        await instance.receive({...event, data: {...data, projectId: '11'}});
        expect(save).not.toHaveBeenCalled();
        await instance.receive(event);
        expect(save).toHaveBeenCalledWith({stageId: '120', projectId: '10'}, vm, undefined, false);
        expect(source.postMessage).toHaveBeenCalledWith({
            type: 'FOREST_SAVED', requestId: 'req', versionId: '221'
        }, window.location.origin);
        wrapper.unmount();
        expect(window.removeEventListener).toHaveBeenCalledWith('message', instance.receive);
    });

    test('keeps keyboard movement within the viewport', () => {
        const wrapper = shallow(<WorkspacePlaceholder />);
        wrapper.find('button').simulate('click');
        wrapper.instance().clamp(-100, -100);
        expect(wrapper.state('x')).toBe(8);
        expect(wrapper.state('y')).toBe(52);
        const preventDefault = jest.fn();
        wrapper.find('[aria-label="移动课程窗口，使用方向键调整位置"]')
            .simulate('keydown', {key: 'ArrowRight', preventDefault});
        expect(wrapper.state('x')).toBe(28);
        expect(preventDefault).toHaveBeenCalled();
        wrapper.unmount();
    });
});
