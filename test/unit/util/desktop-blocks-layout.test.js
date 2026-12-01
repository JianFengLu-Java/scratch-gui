import {readFileSync} from 'fs';
import {runInNewContext} from 'vm';
import configureDesktopBlocksLayout from '../../../src/lib/desktop-blocks-layout';

// Use the installed Blockly geometry methods so this catches disagreement
// between the visible flyout and the workspace's native drag coordinates.
const nativeMethod = (file, name) => {
    const source = readFileSync(require.resolve(`scratch-blocks/core/${file}.js`), 'utf8');
    const start = source.indexOf(`${name} = function(`);
    const end = source.indexOf('\n};', start) + 3;
    if (start < 0 || end < 3) throw new Error(`Missing installed Blockly method: ${name}`);
    return source.slice(start, end);
};

const node = () => {
    const listeners = {};
    const attributes = {};
    const captures = new Set();
    return {
        style: {width: ''}, attributes,
        setAttribute: (key, value) => { attributes[key] = String(value); },
        removeAttribute: key => { delete attributes[key]; },
        addEventListener: (key, fn) => { listeners[key] = fn; },
        removeEventListener: key => { delete listeners[key]; },
        focus: jest.fn(),
        setPointerCapture: id => captures.add(id),
        hasPointerCapture: id => captures.has(id),
        releasePointerCapture: id => captures.delete(id),
        dispatch: (key, values = {}) => {
            const event = {isPrimary: true, button: 0, pointerId: 1, clientX: 0,
                preventDefault: jest.fn(), stopPropagation: jest.fn(), ...values};
            if (listeners[key]) listeners[key](event);
            return event;
        }
    };
};

describe('desktop block palette resizing', () => {
    let previousWindow;
    let previousDocument;
    let previousRequestFrame;
    let previousCancelFrame;
    let storage;
    let columns;
    let frames;
    let host;
    let splitter;
    let flyout;
    let toolbox;
    let workspace;
    let Blockly;
    let dispose;

    beforeEach(() => {
        previousWindow = global.window;
        previousDocument = global.document;
        previousRequestFrame = global.requestAnimationFrame;
        previousCancelFrame = global.cancelAnimationFrame;
        storage = new Map();
        global.window = {localStorage: {
            getItem: key => storage.get(key) || null,
            setItem: (key, value) => storage.set(key, value),
            removeItem: key => storage.delete(key)
        }};
        columns = false;
        global.document = {body: {classList: {contains: () => columns}}};
        frames = new Map();
        let frameId = 0;
        global.requestAnimationFrame = callback => { frames.set(++frameId, callback); return frameId; };
        global.cancelAnimationFrame = id => frames.delete(id);
        splitter = node();
        host = {clientWidth: 1000, querySelector: () => splitter};
        const svg = {closest: () => host, getBoundingClientRect: () => ({width: host.clientWidth, height: 700})};
        Blockly = {
            Flyout: function () {}, VerticalFlyout: function () {}, Toolbox: function () {},
            WorkspaceSvg: function () {}, TOOLBOX_AT_LEFT: 2, TOOLBOX_AT_RIGHT: 3,
            TOOLBOX_AT_TOP: 0, TOOLBOX_AT_BOTTOM: 1,
            hideChaff: jest.fn(),
            svgSize: () => ({width: host.clientWidth, height: 700}),
            utils: {setCssTransform: (element, value) => { element.style.transform = value; }}
        };
        Object.setPrototypeOf(Blockly.VerticalFlyout.prototype, Blockly.Flyout.prototype);
        runInNewContext([
            nativeMethod('flyout_base', 'Blockly.Flyout.prototype.getWidth'),
            nativeMethod('flyout_vertical', 'Blockly.VerticalFlyout.prototype.position'),
            nativeMethod('toolbox', 'Blockly.Toolbox.prototype.getWidth'),
            nativeMethod('workspace_svg', 'Blockly.WorkspaceSvg.getTopLevelWorkspaceMetrics_')
        ].join('\n'), {Blockly});
        Blockly.WorkspaceSvg.getDimensionsPx_ = item => item ? {width: item.getWidth(), height: 0} : {width: 0, height: 0};
        Blockly.WorkspaceSvg.getContentDimensions_ = () => ({width: 800, height: 500, left: 0, top: 0});
        flyout = Object.assign(new Blockly.VerticalFlyout(), {
            DEFAULT_WIDTH: 250, isVisible: () => true, svgGroup_: node(), clipRect_: node(),
            setBackgroundPath_: jest.fn(), layout_: jest.fn(),
            getMetrics_: () => ({viewWidth: flyout.getWidth() - 8, viewHeight: 684, absoluteLeft: 0, absoluteTop: 8}),
            scrollbar_: {setOrigin: jest.fn(), resize: jest.fn(), set: jest.fn()},
            getWorkspace: () => flyout.workspace_,
            workspace_: {scrollX: 0, scrollY: -120, translate: jest.fn()}
        });
        toolbox = Object.assign(new Blockly.Toolbox(), {
            width: 310, HtmlDiv: node(),
            refreshSelection: jest.fn(() => flyout.layout_())
        });
        workspace = {
            RTL: false, toolboxPosition: Blockly.TOOLBOX_AT_LEFT,
            getParentSvg: () => svg, getToolbox: () => toolbox, getFlyout: () => flyout,
            toolbox_: toolbox, flyout_: null,
            cancelCurrentGesture: jest.fn(), recordCachedAreas: jest.fn(),
            resize: jest.fn(() => flyout.position())
        };
        workspace.getMetrics = Blockly.WorkspaceSvg.getTopLevelWorkspaceMetrics_.bind(workspace);
        flyout.targetWorkspace_ = workspace;
        flyout.parentToolbox_ = toolbox;
        flyout.toolboxPosition_ = Blockly.TOOLBOX_AT_LEFT;
    });

    afterEach(() => {
        if (dispose) dispose();
        dispose = null;
        global.window = previousWindow;
        global.document = previousDocument;
        global.requestAnimationFrame = previousRequestFrame;
        global.cancelAnimationFrame = previousCancelFrame;
    });
    const mount = () => { dispose = configureDesktopBlocksLayout(workspace, Blockly); };
    const flushFrames = () => { [...frames.values()].forEach(callback => callback()); };

    test('dragging resizes native geometry, clip and metrics while preserving scroll', () => {
        mount();
        splitter.dispatch('pointerdown', {clientX: 310});
        splitter.dispatch('pointermove', {clientX: 410});
        splitter.dispatch('pointermove', {clientX: 430});
        expect(frames.size).toBe(1);
        flushFrames();
        expect(flyout.getWidth()).toBe(370);
        expect(toolbox.getWidth()).toBe(430);
        expect(workspace.getMetrics().viewWidth).toBe(570);
        expect(workspace.getMetrics().absoluteLeft).toBe(430);
        expect(flyout.svgGroup_.style.transform).toBe('translate(60px,0px)');
        expect(flyout.clipRect_.attributes.width).toBe('362px');
        expect(splitter.style.left).toBe('426px');
        expect(splitter.attributes['data-dragging']).toBe('true');
        splitter.dispatch('pointerup');
        expect(splitter.hasPointerCapture(1)).toBe(false);
        expect(splitter.attributes['data-dragging']).toBeUndefined();
        expect(flyout.scrollbar_.set).toHaveBeenLastCalledWith(120);
        expect(storage.get('tw:desktop-palette-width')).toBe('370');
        expect(workspace.recordCachedAreas).toHaveBeenCalled();
    });

    test('RTL reverses the gesture and keeps the blocks at the right edge', () => {
        workspace.RTL = true;
        workspace.toolboxPosition = Blockly.TOOLBOX_AT_RIGHT;
        flyout.toolboxPosition_ = Blockly.TOOLBOX_AT_RIGHT;
        mount();
        splitter.dispatch('pointerdown', {clientX: 690});
        splitter.dispatch('pointermove', {clientX: 590});
        flushFrames();
        expect(flyout.getWidth()).toBe(350);
        expect(flyout.workspace_.scrollX).toBe(100);
        expect(flyout.svgGroup_.style.transform).toBe('translate(590px,0px)');
        expect(splitter.style.right).toBe('406px');
        splitter.dispatch('pointerup');
        // Native relayout replaces the temporary canvas translation on release.
        expect(flyout.workspace_.scrollX).toBe(0);
    });

    test('arrow keys, Shift, bounds and reset are available without a mouse', () => {
        mount();
        const event = splitter.dispatch('keydown', {key: 'ArrowRight', shiftKey: true});
        expect(event.preventDefault).toHaveBeenCalled();
        expect(event.stopPropagation).toHaveBeenCalled();
        expect(flyout.getWidth()).toBe(290);
        splitter.dispatch('keydown', {key: 'End'});
        expect(flyout.getWidth()).toBe(640);
        splitter.dispatch('keydown', {key: 'Home'});
        expect(flyout.getWidth()).toBe(160);
        splitter.dispatch('keydown', {key: 'Enter'});
        expect(flyout.getWidth()).toBe(250);
        expect(storage.has('tw:desktop-palette-width')).toBe(false);
    });

    test('saved preference is clamped on narrow windows and restored when wider', () => {
        storage.set('tw:desktop-palette-width', '600');
        mount();
        expect(flyout.getWidth()).toBe(600);
        host.clientWidth = 450;
        workspace.resize();
        expect(flyout.getWidth()).toBe(188);
        expect(workspace.getMetrics().viewWidth).toBe(202);
        host.clientWidth = 1000;
        workspace.resize();
        expect(flyout.getWidth()).toBe(600);
        splitter.dispatch('dblclick');
        expect(flyout.getWidth()).toBe(250);
    });

    test('invalid saved values and unavailable storage do not break resizing', () => {
        storage.set('tw:desktop-palette-width', 'Infinity');
        mount();
        expect(flyout.getWidth()).toBe(250);
        global.window.localStorage.setItem = () => { throw new Error('Denied'); };
        splitter.dispatch('keydown', {key: 'ArrowLeft'});
        expect(flyout.getWidth()).toBe(234);
    });

    test('additional pointers and secondary buttons cannot interrupt a drag', () => {
        mount();
        splitter.dispatch('pointerdown', {clientX: 310, button: 2});
        expect(splitter.hasPointerCapture(1)).toBe(false);
        splitter.dispatch('pointerdown', {clientX: 310});
        splitter.dispatch('pointerdown', {clientX: 900, pointerId: 2, isPrimary: false});
        splitter.dispatch('pointermove', {clientX: 950, pointerId: 2});
        expect(flyout.getWidth()).toBe(250);
        splitter.dispatch('pointermove', {clientX: 350});
        splitter.dispatch('pointercancel');
        expect(flyout.getWidth()).toBe(290);
        expect(splitter.hasPointerCapture(1)).toBe(false);
    });

    test('late columns addon geometry stays in sync and disposal restores native methods', () => {
        mount();
        const originalWidth = Blockly.VerticalFlyout.prototype.getWidth;
        Blockly.VerticalFlyout.prototype.getWidth = function () {
            return originalWidth.call(this) + (columns ? 60 : 0);
        };
        columns = true;
        workspace.resize();
        expect(flyout.getWidth()).toBe(310);
        expect(toolbox.getWidth()).toBe(310);
        expect(toolbox.HtmlDiv.style.width).toBe('310px');
        splitter.dispatch('keydown', {key: 'ArrowRight'});
        expect(toolbox.getWidth()).toBe(326);
        expect(toolbox.HtmlDiv.style.width).toBe('326px');
        columns = false;
        workspace.resize();
        expect(toolbox.HtmlDiv.style.width).toBe('');
        splitter.dispatch('pointerdown');
        splitter.dispatch('pointermove', {clientX: 20});
        dispose();
        dispose = null;
        expect(frames.size).toBe(0);
        expect(Object.prototype.hasOwnProperty.call(flyout, 'getWidth')).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(toolbox, 'getWidth')).toBe(false);
        expect(splitter.hasPointerCapture(1)).toBe(false);
        splitter.dispatch('keydown', {key: 'ArrowRight'});
        expect(flyout.getWidth()).toBe(250);
    });
});
