import {BLOCKS_DEFAULT_SCALE} from './layout-constants';

const MARGIN = 12;
const MOBILE_ZOOM_GUTTER = 54;
const PANEL_WIDTH = 336;
const REVEAL_HEIGHT = 230;

const transformPoint = (matrix, x, y) => ({
    x: (matrix.a * x) + (matrix.c * y) + matrix.e,
    y: (matrix.b * x) + (matrix.d * y) + matrix.f
});

const getScreenToWorkspace = workspace => {
    const canvas = workspace && workspace.getBubbleCanvas();
    const matrix = canvas && canvas.getScreenCTM();
    return matrix ? matrix.inverse() : null;
};

export const getWorkspacePoint = (workspace, clientX, clientY) => {
    const matrix = getScreenToWorkspace(workspace);
    if (!matrix) return null;
    const point = transformPoint(matrix, clientX, clientY);
    return Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null;
};

const getWorkspaceGeometry = workspace => {
    const svg = workspace && workspace.getParentSvg();
    if (!svg) return null;
    const viewport = svg.getBoundingClientRect();
    if (!viewport.width || !viewport.height) return null;
    const metrics = workspace.getMetrics();
    const viewportMatrix = svg.getScreenCTM();
    const workspaceMatrix = getScreenToWorkspace(workspace);
    if (!metrics || !viewportMatrix || !workspaceMatrix) return null;

    // The mobile palette and desktop toolbox shift the usable scripts viewport.
    const viewportScaleX = Math.hypot(viewportMatrix.a, viewportMatrix.b);
    const insetX = MARGIN / viewportScaleX;
    const insetY = MARGIN / Math.hypot(viewportMatrix.c, viewportMatrix.d);
    // The mobile scripts pane shares its inline-end edge with the native zoom buttons.
    const zoomGutter = metrics.absoluteTop > 0 ? MOBILE_ZOOM_GUTTER / viewportScaleX : 0;
    const viewLeft = metrics.absoluteLeft;
    const viewTop = metrics.absoluteTop;
    const viewRight = viewLeft + metrics.viewWidth;
    const viewBottom = viewTop + metrics.viewHeight;
    const project = (x, y) => {
        const point = transformPoint(viewportMatrix, x, y);
        return transformPoint(workspaceMatrix, point.x, point.y);
    };
    const panelLeft = viewLeft + insetX + (workspace.RTL ? zoomGutter : 0);
    const panelTop = viewTop + insetY;
    const panelRight = viewRight - insetX - (workspace.RTL ? 0 : zoomGutter);
    const panelBottom = viewBottom - insetY;
    if (!(panelRight > panelLeft && panelBottom > panelTop)) return null;
    const start = project(panelLeft, panelTop);
    const end = project(panelRight, panelBottom);
    const left = Math.min(start.x, end.x);
    const right = Math.max(start.x, end.x);
    const top = Math.min(start.y, end.y);
    const bottom = Math.max(start.y, end.y);
    if (![left, right, top, bottom].every(Number.isFinite)) return null;

    // The panel normalizes dimensions at the editor's default zoom level.
    const width = Math.min(PANEL_WIDTH, (right - left) * BLOCKS_DEFAULT_SCALE);
    const height = (bottom - top) * BLOCKS_DEFAULT_SCALE;
    if (!(width > 0 && height > 0)) return null;

    return {frame: {left, top, right, bottom, width, height}, workspaceMatrix};
};

export const getWorkspaceFrame = workspace => {
    const geometry = getWorkspaceGeometry(workspace);
    return geometry ? geometry.frame : null;
};

const getAnchoredGeometry = (workspace, block) => {
    if (!workspace || !block || workspace.getBlockById(block.id) !== block) return null;
    const root = block.getSvgRoot();
    const nativePath = root && root.querySelector('.blocklyPath');
    if (!nativePath) return null;
    // The stretched decoration is part of the block's SVG group. Its bounds
    // must never feed back into the measurement of the native block header.
    // WebKit can omit the block group's translation from an offscreen DOMRect.
    const bounds = nativePath.getBBox();
    const pathMatrix = nativePath.getScreenCTM();
    if (!pathMatrix || !bounds.width || !bounds.height) return null;
    const geometry = getWorkspaceGeometry(workspace);
    if (!geometry) return null;
    const {frame, workspaceMatrix} = geometry;
    const start = transformPoint(pathMatrix, bounds.x, bounds.y);
    const end = transformPoint(pathMatrix, bounds.x + bounds.width, bounds.y + bounds.height);
    const blockStart = transformPoint(workspaceMatrix, Math.min(start.x, end.x), Math.min(start.y, end.y));
    const blockEnd = transformPoint(workspaceMatrix, Math.max(start.x, end.x), Math.max(start.y, end.y));

    const width = Math.max(frame.width, (blockEnd.x - blockStart.x) * BLOCKS_DEFAULT_SCALE);
    const worldWidth = width / BLOCKS_DEFAULT_SCALE;
    const preferredX = workspace.RTL ? blockEnd.x - worldWidth : blockStart.x;
    const alignedX = Math.max(frame.left, Math.min(preferredX, frame.right - worldWidth));
    // Keep the whole native title inside the single continuous silhouette.
    const x = Math.max(blockEnd.x - worldWidth, Math.min(alignedX, blockStart.x));
    return {frame, blockEnd, width, preferredX, alignedX, x};
};

export const getAnchoredWorkspaceFrame = (workspace, block) => {
    const geometry = getAnchoredGeometry(workspace, block);
    if (!geometry) return null;
    const {blockEnd, width, x} = geometry;
    // The Blockly viewport clips the expanded body. Keep it anchored when the
    // header has scrolled out of view so the workspace can reach the lower fields.
    return {x, y: blockEnd.y, width};
};

export const extendWorkspaceBlockBounds = (block, getExpandedBounds) => {
    const ownDescriptor = Object.getOwnPropertyDescriptor(block, 'getBoundingRectangle');
    const getNativeBounds = block.getBoundingRectangle;
    const getBounds = () => {
        const bounds = getNativeBounds.call(block);
        const expanded = getExpandedBounds();
        if (expanded) {
            bounds.topLeft.x = Math.min(bounds.topLeft.x, expanded.x);
            bounds.bottomRight.x = Math.max(bounds.bottomRight.x, expanded.right);
            bounds.bottomRight.y = Math.max(bounds.bottomRight.y, expanded.bottom);
        }
        return bounds;
    };
    Object.defineProperty(block, 'getBoundingRectangle', {value: getBounds, configurable: true, writable: true});
    return () => {
        if (block.getBoundingRectangle !== getBounds) return;
        if (ownDescriptor) Object.defineProperty(block, 'getBoundingRectangle', ownDescriptor);
        else delete block.getBoundingRectangle;
    };
};

export const revealAnchoredWorkspaceFrame = (workspace, block) => {
    const geometry = getAnchoredGeometry(workspace, block);
    if (!geometry || !workspace.scrollbar) return;
    const {frame, blockEnd, preferredX, alignedX} = geometry;
    const dx = (preferredX - alignedX) * workspace.scale;
    const dy = Math.max(0, blockEnd.y - frame.bottom +
        (Math.min(REVEAL_HEIGHT, frame.height) / BLOCKS_DEFAULT_SCALE)) * workspace.scale;
    if (Math.abs(dx) < 1 && dy < 1) return;
    const metrics = workspace.getMetrics();
    const x = Math.max(0, Math.min(metrics.viewLeft - metrics.contentLeft + dx,
        metrics.contentWidth - metrics.viewWidth));
    const y = Math.max(0, Math.min(metrics.viewTop - metrics.contentTop + dy,
        metrics.contentHeight - metrics.viewHeight));
    workspace.scrollbar.set(x, y);
};
