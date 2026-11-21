import React from 'react';
import {shallow} from 'enzyme';

import EditorResourceMenu from '../../../src/components/editor-dock/editor-resource-menu';

describe('editor add-resource menu', () => {
    test.each([
        ['costume', '添加造型', '绘制造型', '造型', 'paint'],
        ['sprite', '添加角色', '绘制角色', '角色', 'paint'],
        ['backdrop', '添加背景', '绘制背景', '背景', 'paint'],
        ['sound', '添加声音', '录制声音', '声音', 'record']
    ])(
        'renders the %s commands inside the shared dock', (kind, title, createLabel, noun, createCommand) => {
            const onSelect = jest.fn();
            const wrapper = shallow(<EditorResourceMenu
                kind={kind}
                onSelect={onSelect}
            />);
            expect(wrapper.find('[role="group"]').prop('aria-label')).toBe(title);
            const actions = wrapper.find('button');
            expect(actions.map(button => button.text())).toEqual([
                '从素材库选择', createLabel, `随机${noun}`, `上传${noun}`
            ]);
            actions.forEach(button => {
                expect(button.prop('role')).toBeFalsy();
                button.simulate('click');
            });
            expect(onSelect.mock.calls.map(([command]) => command)).toEqual([
                `${kind}-library`, `${kind}-${createCommand}`, `${kind}-surprise`, `${kind}-upload`
            ]);
            wrapper.unmount();
        }
    );
});
