import {readPreviewExtension} from '../../../src/lib/planet-extension-preview';

const id = 'planetexample123';
const example = {
    id,
    name: '实验积木',
    menuIconURI: 'https://untrusted.invalid/icon.svg',
    blocks: [{
        blockType: 'reporter',
        opcode: 'greet',
        text: '问候 [NAME]',
        blockIconURI: 'https://untrusted.invalid/icon.svg',
        arguments: {NAME: {type: 'string', menu: 'names'}}
    }],
    menus: {names: {acceptReporters: true, items: [{text: '朋友', value: 'friend'}]}}
};

describe('extension preview metadata boundary', () => {
    test('registers only the fields supported by preview blocks', () => {
        expect(readPreviewExtension(example, id)).toEqual({
            id,
            name: '实验积木',
            blocks: [{
                blockType: 'reporter',
                opcode: 'greet',
                text: '问候 [NAME]',
                arguments: {NAME: {type: 'string', menu: 'names'}},
                disableMonitor: false
            }],
            menus: {names: {acceptReporters: true, items: [{text: '朋友', value: 'friend'}]}}
        });
    });

    test('uses a trimmed title for the category, falling back to the standard name when omitted', () => {
        expect(readPreviewExtension({...example, title: '  云端积木 < 10  '}, id).name).toBe('云端积木 < 10');
        expect(readPreviewExtension({...example, name: '  实验积木  '}, id).name).toBe('实验积木');
        const maxTitle = '✨'.repeat(10) + '🌐'.repeat(70);
        expect(readPreviewExtension({...example, name: undefined, title: maxTitle}, id).name).toBe(maxTitle);
    });

    test.each([
        '', '   ', 'a'.repeat(81), '名称\n说明', '名称\u2028说明', '含\u0085控制符',
        '含\uD800代理位', null, undefined, 123
    ])('rejects invalid explicit titles', title => {
        expect(() => readPreviewExtension({...example, title}, id)).toThrow('title 必须为 1–80 个字符的单行纯文本');
    });

    test('uses the release title and keeps old scripts with ignored titles loadable', () => {
        expect(readPreviewExtension({...example, title: '工作区积木'}, id, {title: '发布时的积木'}).name)
            .toBe('发布时的积木');
        expect(readPreviewExtension({...example, title: '旧积木标题'}, id, {title: null}).name).toBe('旧积木标题');
        expect(readPreviewExtension({...example, title: ''}, id, {title: null}).name).toBe('实验积木');
        expect(readPreviewExtension({...example, name: '旧\n积木'}, id, {title: null}).name).toBe('旧 积木');
    });

    test('previews a legacy starter using the current project name only for its default category', () => {
        const starter = {...example, name: '我的扩展'};
        expect(readPreviewExtension(starter, id, null, '文本工具').name).toBe('文本工具');
        expect(readPreviewExtension(starter, id, null, '文本工具').usesProjectName).toBe(true);
        expect(readPreviewExtension({...starter, title: '我的扩展'}, id, null, '文本工具').name).toBe('我的扩展');
        expect(readPreviewExtension(example, id, null, '文本工具').usesProjectName).toBeUndefined();
    });

    test('recovers already-used extension versions with a legacy default label', () => {
        const starter = {...example, name: '我的扩展'};
        const release = {title: '我的扩展', name: '数字处理'};
        expect(readPreviewExtension(starter, id, release).name).toBe('数字处理');
        expect(readPreviewExtension(starter, id, {...release, title: null}).name).toBe('数字处理');
        expect(readPreviewExtension({...starter, title: '发布代码里的标题'}, id, release).name)
            .toBe('发布代码里的标题');
        expect(readPreviewExtension({...starter, title: '我的扩展'}, id, release).name).toBe('我的扩展');
        expect(readPreviewExtension(example, id, release).name).toBe('实验积木');
    });

    test('rejects conflicting project IDs and raw Blockly XML', () => {
        expect(() => readPreviewExtension(example, 'anotherextension')).toThrow('扩展 ID');
        expect(() => readPreviewExtension({
            ...example,
            blocks: [{blockType: 'xml', opcode: 'inject', text: 'XML', xml: '<block type="anything" />'}]
        }, id)).toThrow('积木');
    });

    test('rejects blocks whose operation name would replace a proxy method', () => {
        expect(() => readPreviewExtension({
            ...example,
            blocks: [{...example.blocks[0], opcode: 'getInfo'}]
        }, id)).toThrow('操作名');
    });

    test('rejects unsupported dynamic menus and definitions with no blocks', () => {
        expect(() => readPreviewExtension({
            ...example,
            menus: {names: 'getNames'}
        }, id)).toThrow('静态菜单');
        expect(() => readPreviewExtension({...example, blocks: ['---']}, id)).toThrow('至少定义一个');
    });
});
