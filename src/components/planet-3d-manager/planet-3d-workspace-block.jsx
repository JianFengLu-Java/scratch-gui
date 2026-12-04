import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import PropTypes from 'prop-types';
import {BLOCKS_DEFAULT_SCALE} from '../../lib/layout-constants';
import {
    extendWorkspaceBlockBounds, getAnchoredWorkspaceFrame, revealAnchoredWorkspaceFrame
} from '../../lib/planet-3d-workspace-frame';
import styles from './planet-3d-manager.css';

const workspaceEvents = ['mousedown', 'contextmenu'];
const interactiveTargets = 'button,input,textarea,select,label,summary,a,[contenteditable]';
const svgNamespace = 'http://www.w3.org/2000/svg';
const samePosition = (left, right) => Math.abs(left - right) < .1;
let clipSequence = 0;

const updateViewportClips = (workspace, clips) => {
    const metrics = workspace.getMetrics();
    const matrix = workspace.getParentSvg().getScreenCTM();
    if (!metrics || !matrix) return;
    const start = new DOMPoint(metrics.absoluteLeft, metrics.absoluteTop).matrixTransform(matrix);
    const end = new DOMPoint(metrics.absoluteLeft + metrics.viewWidth, metrics.absoluteTop + metrics.viewHeight)
        .matrixTransform(matrix);
    for (const {target, rect} of clips) {
        const targetMatrix = target.getScreenCTM();
        if (!targetMatrix) continue;
        const inverse = targetMatrix.inverse();
        const first = start.matrixTransform(inverse);
        const last = end.matrixTransform(inverse);
        rect.setAttribute('x', Math.min(first.x, last.x));
        rect.setAttribute('y', Math.min(first.y, last.y));
        rect.setAttribute('width', Math.abs(last.x - first.x));
        rect.setAttribute('height', Math.abs(last.y - first.y));
    }
};

const outlinePath = (frame, anchor, rtl) => {
    const origin = anchor.getRelativeToSurfaceXY();
    const blockLeft = frame.x - origin.x;
    const blockRight = blockLeft + (frame.width / BLOCKS_DEFAULT_SCALE);
    const left = rtl ? -blockRight : blockLeft;
    const right = rtl ? -blockLeft : blockRight;
    const bottom = frame.y - origin.y + (frame.height / BLOCKS_DEFAULT_SCALE);
    const hat = Math.max(left, 0);
    const notch = left + 23;
    return [
        `M ${left} 0 H ${hat} c 25 -22 71 -22 96 0`,
        `H ${right - 4} Q ${right} 0 ${right} 4`,
        `V ${bottom - 4} Q ${right} ${bottom} ${right - 4} ${bottom}`,
        `H ${notch + 32} l -6 6 h -20 l -6 -6`,
        `H ${left + 4} Q ${left} ${bottom} ${left} ${bottom - 4} Z`
    ].join(' ');
};

const usesHtmlLayer = () => {
    const agent = navigator.userAgent;
    return /AppleWebKit/.test(agent) && !/(Chrome|Chromium|Android)\//.test(agent);
};

const placeHtmlBlock = (node, workspace, frame) => {
    const layer = node.parentElement;
    if (!layer || !layer.clientWidth || !layer.clientHeight) return;
    const rect = layer.getBoundingClientRect();
    const metrics = workspace.getMetrics();
    const matrix = workspace.getBubbleCanvas().getScreenCTM();
    if (!matrix || !metrics) return;
    const scaleX = rect.width / layer.clientWidth;
    const scaleY = rect.height / layer.clientHeight;
    if (!scaleX || !scaleY) return;
    const x = ((matrix.a * frame.x) + (matrix.c * frame.y) + matrix.e - rect.left) / scaleX;
    const y = ((matrix.b * frame.x) + (matrix.d * frame.y) + matrix.f - rect.top) / scaleY;
    const horizontal = matrix.a / scaleX / BLOCKS_DEFAULT_SCALE;
    const vertical = matrix.d / scaleY / BLOCKS_DEFAULT_SCALE;
    const right = Math.max(0, layer.clientWidth - metrics.absoluteLeft - metrics.viewWidth);
    const bottom = Math.max(0, layer.clientHeight - metrics.absoluteTop - metrics.viewHeight);
    layer.style.clipPath = `inset(${metrics.absoluteTop}px ${right}px ${bottom}px ${metrics.absoluteLeft}px)`;
    node.style.transform = `translate(${x}px, ${y}px) scale(${horizontal}, ${vertical})`;
};

const positionSelectPicker = (select, workspace) => {
    const field = select.getBoundingClientRect();
    const canvas = workspace.getParentSvg().getBoundingClientRect();
    const left = Math.max(0, canvas.left) + 4;
    const right = Math.min(window.innerWidth, canvas.right) - 4;
    const top = Math.max(0, canvas.top);
    const bottom = Math.min(window.innerHeight, canvas.bottom);
    const width = Math.min(Math.max(field.width, 144), right - left);
    if (width <= 0) return;

    const desiredHeight = Math.min(192, (select.options.length * 28) + 8);
    const below = bottom - field.bottom - 4;
    const above = field.top - top - 4;
    const opensAbove = below < desiredHeight && above > below;
    const height = Math.min(desiredHeight, Math.max(32, opensAbove ? above : below));
    select.style.setProperty('--picker-width', `${width}px`);
    select.style.setProperty('--picker-height', `${height}px`);
    select.style.setProperty('--picker-left', `${Math.max(left, Math.min(field.left, right - width))}px`);
    select.style.setProperty('--picker-top', opensAbove ? 'auto' : `${field.bottom + 4}px`);
    select.style.setProperty('--picker-bottom', opensAbove ? `${window.innerHeight - field.top + 4}px` : 'auto');
};

const Planet3DWorkspaceBlock = ({anchor, children, onEscape, visible, workspace}) => {
    const [frame, setFrame] = useState(null);
    const [node, setNode] = useState(null);
    const [bodyHeight, setBodyHeight] = useState(1);
    const stretchedOutline = useRef(null);
    const expandedBounds = useRef(null);
    const canvas = workspace.getBubbleCanvas();
    const htmlLayer = usesHtmlLayer();
    const shown = Boolean(anchor && visible && frame && !frame.hidden);

    useLayoutEffect(() => {
        if (!anchor || !visible) return;
        const sync = () => {
            const next = getAnchoredWorkspaceFrame(workspace, anchor);
            setFrame(previous => {
                if (!next) return previous && !previous.hidden ? {...previous, hidden: true} : previous;
                if (previous && !previous.hidden && samePosition(previous.x, next.x) &&
                    samePosition(previous.y, next.y) && samePosition(previous.width, next.width)) return previous;
                return next;
            });
        };
        const blockChanged = event => {
            if (event.type === 'move' && event.blockId === anchor.id) sync();
        };
        revealAnchoredWorkspaceFrame(workspace, anchor);
        sync();
        const svg = workspace.getParentSvg();
        const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync);
        if (resizeObserver) resizeObserver.observe(svg);
        const transformObserver = new MutationObserver(sync);
        const transformChanges = {attributes: true, attributeFilter: ['transform', 'style']};
        transformObserver.observe(canvas, transformChanges);
        const root = anchor.getSvgRoot();
        if (root) transformObserver.observe(root, transformChanges);
        const dragSurface = svg.parentElement.querySelector('.blocklyBlockDragSurface');
        if (dragSurface) transformObserver.observe(dragSurface, transformChanges);
        workspace.addChangeListener(blockChanged);
        return () => {
            if (resizeObserver) resizeObserver.disconnect();
            transformObserver.disconnect();
            workspace.removeChangeListener(blockChanged);
        };
    }, [anchor, canvas, visible, workspace]);

    useLayoutEffect(() => {
        if (!shown) return;
        const root = anchor.getSvgRoot();
        const nativePath = root && root.querySelector('.blocklyPath');
        if (!nativePath) return;
        const outline = document.createElementNS(svgNamespace, 'path');
        outline.setAttribute('data-planet-3d-stretched', '');
        outline.setAttribute('pointer-events', 'none');
        outline.setAttribute('aria-hidden', 'true');
        outline.setAttribute('fill', nativePath.getAttribute('fill') || anchor.getColour());
        outline.setAttribute('stroke', nativePath.getAttribute('stroke') || anchor.getColourTertiary());
        if (workspace.RTL) outline.setAttribute('transform', 'scale(-1 1)');
        root.insertBefore(outline, nativePath);
        const opacity = nativePath.style.opacity;
        // The original path continues to receive native block drags and clicks.
        nativePath.style.opacity = '0';
        stretchedOutline.current = outline;
        const restoreBounds = extendWorkspaceBlockBounds(anchor, () => expandedBounds.current);
        // Blockly culls blocks by their collapsed height. The extended shape is
        // already clipped to the viewport and can remain visible below its header.
        if (workspace.intersectionObserver) {
            workspace.intersectionObserver.unobserve(anchor);
            anchor.setIntersects(true);
        }
        return () => {
            stretchedOutline.current = null;
            expandedBounds.current = null;
            restoreBounds();
            nativePath.style.opacity = opacity;
            outline.remove();
            workspace.resizeContents();
            if (workspace.intersectionObserver && workspace.getBlockById(anchor.id) === anchor) {
                anchor.updateIntersectionObserver();
                workspace.queueIntersectionCheck();
            }
        };
    }, [anchor, shown, workspace]);

    useLayoutEffect(() => {
        if (!shown || !stretchedOutline.current) return;
        const outline = stretchedOutline.current;
        const body = node && node.firstElementChild;
        const updateOutline = () => {
            const height = Math.max(1, body ? body.offsetHeight : 1);
            setBodyHeight(height);
            outline.setAttribute('d', outlinePath({...frame, height}, anchor, workspace.RTL));
            const next = {
                x: frame.x,
                right: frame.x + (frame.width / BLOCKS_DEFAULT_SCALE),
                bottom: frame.y + (height / BLOCKS_DEFAULT_SCALE) + 6
            };
            const previous = expandedBounds.current;
            if (previous && samePosition(previous.x, next.x) && samePosition(previous.right, next.right) &&
                samePosition(previous.bottom, next.bottom)) return;
            expandedBounds.current = next;
            workspace.resizeContents();
        };
        updateOutline();
        if (!body || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(updateOutline);
        observer.observe(body);
        return () => observer.disconnect();
    }, [anchor, frame, node, shown, workspace]);

    useLayoutEffect(() => {
        if (!shown || !stretchedOutline.current) return;
        const svg = workspace.getParentSvg();
        // The mobile toolbox is translucent. Clip both SVG layers at the
        // scripts viewport, including when the whole block is taller than it.
        const defs = document.createElementNS(svgNamespace, 'defs');
        const targets = [stretchedOutline.current];
        if (node && !htmlLayer) targets.push(node);
        const clips = targets.map(target => {
            const clip = document.createElementNS(svgNamespace, 'clipPath');
            const rect = document.createElementNS(svgNamespace, 'rect');
            clip.id = `planet-3d-viewport-${++clipSequence}`;
            clip.appendChild(rect);
            defs.appendChild(clip);
            return {target, rect, id: clip.id};
        });
        svg.appendChild(defs);
        const sync = () => updateViewportClips(workspace, clips);
        sync();
        for (const {target, id} of clips) target.setAttribute('clip-path', `url(#${id})`);
        const observer = new MutationObserver(sync);
        const attributes = {attributes: true, attributeFilter: ['transform', 'style']};
        observer.observe(canvas, attributes);
        const root = anchor.getSvgRoot();
        if (root) observer.observe(root, attributes);
        if (node && !htmlLayer) observer.observe(node, attributes);
        const dragSurface = svg.parentElement.querySelector('.blocklyBlockDragSurface');
        if (dragSurface) observer.observe(dragSurface, attributes);
        const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync);
        if (resizeObserver) resizeObserver.observe(svg);
        return () => {
            observer.disconnect();
            if (resizeObserver) resizeObserver.disconnect();
            for (const {target} of clips) target.removeAttribute('clip-path');
            defs.remove();
        };
    }, [anchor, canvas, htmlLayer, node, shown, workspace]);

    useLayoutEffect(() => {
        if (!htmlLayer || !node || !shown) return;
        // WebKit can misplace the hit targets of scrollable foreignObject descendants.
        // Project the same canvas coordinates into Blockly's clipped HTML layer.
        const place = () => placeHtmlBlock(node, workspace, frame);
        place();
        const zoomObserver = new MutationObserver(place);
        zoomObserver.observe(canvas, {attributes: true, attributeFilter: ['transform']});
        const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
        if (resizeObserver) resizeObserver.observe(node.parentElement);
        return () => {
            zoomObserver.disconnect();
            if (resizeObserver) resizeObserver.disconnect();
        };
    }, [canvas, frame, htmlLayer, node, shown, workspace]);

    useEffect(() => {
        if (!node) return;
        // Blockly handles these on the SVG before React's document listeners.
        const stop = event => event.stopPropagation();
        const wheel = event => {
            stop(event);
            const select = event.target.closest('select');
            if (select && CSS.supports('selector(:open)') && select.matches(':open')) return;
            if (workspace.scrollbar) workspace.onMouseWheel_(event);
        };
        let swipe = null;
        const touchStart = event => {
            stop(event);
            const touch = event.touches[0];
            swipe = workspace.scrollbar && event.touches.length === 1 && !event.target.closest(interactiveTargets) ?
                {x: touch.clientX, y: touch.clientY} : null;
        };
        const touchMove = event => {
            if (!swipe || event.touches.length !== 1) return;
            const touch = event.touches[0];
            const dx = touch.clientX - swipe.x;
            const dy = touch.clientY - swipe.y;
            if (!swipe.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
            const metrics = workspace.getMetrics();
            if (!metrics) return;
            stop(event);
            event.preventDefault();
            workspace.startDragMetrics = metrics;
            workspace.scroll(workspace.scrollX + dx, workspace.scrollY + dy);
            swipe = {x: touch.clientX, y: touch.clientY, moved: true};
        };
        const endSwipe = () => {
            swipe = null;
        };
        // Native picker anchoring doesn't account for SVG foreignObject transforms.
        const preparePicker = event => {
            if (!htmlLayer && event.target instanceof HTMLSelectElement) {
                positionSelectPicker(event.target, workspace);
            }
        };
        const keydown = event => {
            stop(event);
            preparePicker(event);
            if (event.key === 'Escape' && !event.target.closest('select')) {
                const details = event.target.closest('details[open]');
                if (details) {
                    details.open = false;
                    const summary = details.querySelector('summary');
                    if (summary) summary.focus();
                    event.preventDefault();
                    return;
                }
                onEscape(event);
            }
        };
        for (const event of workspaceEvents) node.addEventListener(event, stop);
        node.addEventListener('wheel', wheel, {passive: false});
        node.addEventListener('touchstart', touchStart);
        node.addEventListener('touchmove', touchMove, {passive: false});
        node.addEventListener('touchend', endSwipe);
        node.addEventListener('touchcancel', endSwipe);
        node.addEventListener('keydown', keydown);
        node.addEventListener('pointerdown', preparePicker);
        node.addEventListener('focusin', preparePicker);
        return () => {
            for (const event of workspaceEvents) node.removeEventListener(event, stop);
            node.removeEventListener('wheel', wheel);
            node.removeEventListener('touchstart', touchStart);
            node.removeEventListener('touchmove', touchMove);
            node.removeEventListener('touchend', endSwipe);
            node.removeEventListener('touchcancel', endSwipe);
            node.removeEventListener('keydown', keydown);
            node.removeEventListener('pointerdown', preparePicker);
            node.removeEventListener('focusin', preparePicker);
        };
    }, [htmlLayer, node, onEscape, workspace]);

    if (!frame) return null;
    const transform = `translate(${frame.x} ${frame.y}) scale(${1 / BLOCKS_DEFAULT_SCALE})`;
    if (htmlLayer) {
        return createPortal(
            <div
                className={styles.workspaceHtmlLayer}
                hidden={!shown}
            >
                <div
                    className={styles.workspaceHtmlBlock}
                    data-planet-3d-block
                    ref={setNode}
                    style={{width: frame.width, height: bodyHeight}}
                >
                    {children}
                </div>
            </div>,
            workspace.getParentSvg().parentElement
        );
    }
    return createPortal(
        <foreignObject
            data-planet-3d-block
            height={bodyHeight}
            ref={setNode}
            style={shown ? null : {display: 'none'}}
            transform={transform}
            width={frame.width}
        >
            {children}
        </foreignObject>,
        canvas
    );
};

Planet3DWorkspaceBlock.propTypes = {
    anchor: PropTypes.object,
    children: PropTypes.node.isRequired,
    onEscape: PropTypes.func.isRequired,
    visible: PropTypes.bool.isRequired,
    workspace: PropTypes.object.isRequired
};
Planet3DWorkspaceBlock.defaultProps = {
    anchor: null
};

export default Planet3DWorkspaceBlock;
