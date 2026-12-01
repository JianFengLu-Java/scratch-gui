// Resize the native flyout, rather than visually scaling or covering Blockly.
// The installed Scratch Blocks uses getWidth() for workspace metrics, clipping,
// scrollbars and block drag coordinates. Keep those measurements in agreement.
const STORAGE_KEY = 'tw:desktop-palette-width';
const MIN_WIDTH = 160;
const MAX_WIDTH = 640;
const MIN_SCRIPTS_WIDTH = 240;

const configureDesktopBlocksLayout = (workspace, Blockly) => {
    const host = workspace.getParentSvg().closest('[data-desktop-blocks]');
    const splitter = host && host.querySelector('[data-desktop-blocks-splitter]');
    const flyout = workspace.getFlyout();
    const toolbox = workspace.getToolbox();
    if (!splitter || !flyout || !toolbox) return () => {};

    const flyoutWorkspace = flyout.getWorkspace();
    const originalToolboxStyleWidth = toolbox.HtmlDiv.style.width;
    let columnsWidthApplied = false;
    const overrides = [];
    // Resolve prototype methods at call time: addons can load after the editor.
    const override = (object, key, create) => {
        const own = Object.prototype.hasOwnProperty.call(object, key);
        const previous = object[key];
        const original = (...args) => (own ? previous : Object.getPrototypeOf(object)[key]).apply(object, args);
        object[key] = create(original);
        overrides.push(() => {
            if (own) object[key] = previous;
            else delete object[key];
        });
        return original;
    };
    let preferredWidth = null;
    let frame = null;
    let drag = null;
    let layoutWidth = flyout.getWidth();
    let disposed = false;
    try {
        const saved = Number(window.localStorage.getItem(STORAGE_KEY));
        if (Number.isFinite(saved) && saved >= MIN_WIDTH && saved <= MAX_WIDTH) preferredWidth = saved;
    } catch (e) { /* Embedded editors may disable storage. */ }

    const native = {};
    const bounds = () => {
        const categoryWidth = Math.max(0, native.toolboxWidth() - native.flyoutWidth());
        const hostWidth = host.clientWidth || workspace.getParentSvg().getBoundingClientRect().width;
        // Small desktop windows still retain a usable scripts canvas.
        const scriptsWidth = Math.min(MIN_SCRIPTS_WIDTH, hostWidth * 0.45);
        const max = Math.max(1, Math.min(MAX_WIDTH, hostWidth - categoryWidth - scriptsWidth));
        return {categoryWidth, min: Math.min(MIN_WIDTH, max), max};
    };
    const clamp = value => {
        const {min, max} = bounds();
        return Math.round(Math.max(min, Math.min(max, value)));
    };
    const width = () => clamp(preferredWidth === null ? native.flyoutWidth() : preferredWidth);

    native.flyoutWidth = override(flyout, 'getWidth', () => () => width());
    native.toolboxWidth = override(toolbox, 'getWidth', () => () => bounds().categoryWidth + width());
    override(flyout, 'layout_', original => function (...args) {
        // RTL blocks are right aligned during their initial native layout.
        layoutWidth = width();
        flyoutWorkspace.scrollX = 0;
        return original(...args);
    });
    override(flyout, 'position', original => function (...args) {
        const result = original(...args);
        const size = width();
        const limits = bounds();
        const total = limits.categoryWidth + size;
        splitter.style.left = workspace.RTL ? 'auto' : `${total - 4}px`;
        splitter.style.right = workspace.RTL ? `${total - 4}px` : 'auto';
        splitter.hidden = !flyout.isVisible();
        splitter.setAttribute('aria-valuemin', Math.round(limits.min));
        splitter.setAttribute('aria-valuemax', Math.round(limits.max));
        splitter.setAttribute('aria-valuenow', size);
        splitter.setAttribute('aria-valuetext', `${size} 像素`);
        // The columns addon puts its category menu above the flyout.
        if (limits.categoryWidth === 0) {
            toolbox.HtmlDiv.style.width = `${total}px`;
            columnsWidthApplied = true;
        } else if (columnsWidthApplied) {
            toolbox.HtmlDiv.style.width = originalToolboxStyleWidth;
            columnsWidthApplied = false;
        }
        const metrics = flyout.getMetrics_();
        if (metrics) {
            flyoutWorkspace.scrollX = workspace.RTL ? size - layoutWidth : 0;
            flyoutWorkspace.translate(flyoutWorkspace.scrollX + metrics.absoluteLeft,
                flyoutWorkspace.scrollY + metrics.absoluteTop);
            flyout.clipRect_.setAttribute('width', `${Math.max(0, metrics.viewWidth)}px`);
            flyout.clipRect_.setAttribute('height', `${Math.max(0, metrics.viewHeight)}px`);
        }
        return result;
    });

    const flush = () => {
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
        if (!disposed) workspace.resize();
    };
    const resize = value => {
        preferredWidth = clamp(value);
        if (frame === null) frame = requestAnimationFrame(flush);
    };
    const save = () => {
        try {
            if (preferredWidth === null) window.localStorage.removeItem(STORAGE_KEY);
            else window.localStorage.setItem(STORAGE_KEY, String(preferredWidth));
        } catch (e) { /* Keep session resizing available without storage. */ }
    };
    const finishLayout = () => {
        flush();
        // Recreate native header controls and RTL hit rectangles once, on release,
        // while keeping the selected category and its vertical scroll position.
        const scroll = -flyoutWorkspace.scrollY;
        toolbox.refreshSelection();
        flyout.scrollbar_.set(scroll);
        workspace.recordCachedAreas();
    };
    const start = event => {
        if (drag || event.isPrimary === false || event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        workspace.cancelCurrentGesture();
        Blockly.hideChaff();
        drag = {pointerId: event.pointerId, x: event.clientX, width: width()};
        splitter.focus({preventScroll: true});
        splitter.setPointerCapture(event.pointerId);
        splitter.setAttribute('data-dragging', 'true');
    };
    const move = event => {
        if (!drag || event.pointerId !== drag.pointerId) return;
        event.preventDefault();
        event.stopPropagation();
        resize(drag.width + ((event.clientX - drag.x) * (workspace.RTL ? -1 : 1)));
    };
    const end = event => {
        if (!drag || event.pointerId !== drag.pointerId) return;
        const pointerId = drag.pointerId;
        drag = null;
        splitter.removeAttribute('data-dragging');
        if (splitter.hasPointerCapture(pointerId)) splitter.releasePointerCapture(pointerId);
        finishLayout();
        save();
    };
    const reset = event => {
        event.preventDefault();
        event.stopPropagation();
        preferredWidth = null;
        finishLayout();
        save();
    };
    const keydown = event => {
        const step = event.shiftKey ? 40 : 16;
        let next;
        if (event.key === 'Home') next = bounds().min;
        else if (event.key === 'End') next = bounds().max;
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            next = width() + ((event.key === 'ArrowRight' ? step : -step) * (workspace.RTL ? -1 : 1));
        } else if (event.key === 'Enter') {
            reset(event);
            return;
        } else return;
        event.preventDefault();
        event.stopPropagation();
        resize(next);
        finishLayout();
        save();
    };
    const listeners = {
        pointerdown: start,
        pointermove: move,
        pointerup: end,
        pointercancel: end,
        lostpointercapture: end,
        keydown,
        dblclick: reset
    };
    Object.keys(listeners).forEach(name => splitter.addEventListener(name, listeners[name]));
    finishLayout();

    return () => {
        disposed = true;
        if (frame !== null) cancelAnimationFrame(frame);
        const pointerId = drag && drag.pointerId;
        drag = null;
        Object.keys(listeners).forEach(name => splitter.removeEventListener(name, listeners[name]));
        if (pointerId !== null && splitter.hasPointerCapture(pointerId)) splitter.releasePointerCapture(pointerId);
        splitter.removeAttribute('data-dragging');
        overrides.reverse().forEach(restore => restore());
        toolbox.HtmlDiv.style.width = originalToolboxStyleWidth;
    };
};

export default configureDesktopBlocksLayout;
