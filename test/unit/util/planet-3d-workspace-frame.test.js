import {BLOCKS_DEFAULT_SCALE} from '../../../src/lib/layout-constants';
import {
    extendWorkspaceBlockBounds,
    getAnchoredWorkspaceFrame,
    getWorkspaceFrame,
    getWorkspacePoint,
    revealAnchoredWorkspaceFrame
} from '../../../src/lib/planet-3d-workspace-frame';

const matrix = (scale, x, y) => ({
    a: scale,
    b: 0,
    c: 0,
    d: scale,
    e: x,
    f: y,
    inverse: () => matrix(1 / scale, -x / scale, -y / scale)
});

const createWorkspace = (metrics, viewportMatrix, canvasMatrix, height = 600) => ({
    getMetrics: () => metrics,
    getParentSvg: () => ({
        getBoundingClientRect: () => ({width: 1000, height}),
        getScreenCTM: () => viewportMatrix
    }),
    getBubbleCanvas: () => ({getScreenCTM: () => canvasMatrix})
});

const createBlock = (workspace, left, top, width, height) => {
    const block = {
        id: 'resource-manager',
        getSvgRoot: () => ({
            querySelector: selector => (selector === '.blocklyPath' ? {
                getBBox: () => ({x: 0, y: 0, width: width / BLOCKS_DEFAULT_SCALE, height: height / BLOCKS_DEFAULT_SCALE}),
                getScreenCTM: () => matrix(BLOCKS_DEFAULT_SCALE, left, top)
            } : null)
        })
    };
    workspace.getBlockById = id => (id === block.id ? block : null);
    return block;
};

test('accounts for a side toolbox and translated block canvas independently', () => {
    const workspace = createWorkspace(
        {absoluteLeft: 240, absoluteTop: 0, viewWidth: 760, viewHeight: 600},
        matrix(1, 100, 64),
        matrix(BLOCKS_DEFAULT_SCALE, 350, 94)
    );
    const frame = getWorkspaceFrame(workspace);
    expect(frame.left * BLOCKS_DEFAULT_SCALE).toBeCloseTo(2);
    expect(frame.top * BLOCKS_DEFAULT_SCALE).toBeCloseTo(-18);
    expect(frame.right * BLOCKS_DEFAULT_SCALE).toBeCloseTo(738);
    expect(frame.bottom * BLOCKS_DEFAULT_SCALE).toBeCloseTo(558);
    expect(frame.width).toBe(336);
    expect(frame.height).toBe(576);
    const point = getWorkspacePoint(workspace, 352, 76);
    expect(point.x).toBeCloseTo(frame.left);
    expect(point.y).toBeCloseTo(frame.top);
});

test('fits the mobile scripts area with room for zoom controls at twice the default zoom', () => {
    const workspace = createWorkspace(
        {absoluteLeft: 0, absoluteTop: 302, viewWidth: 360, viewHeight: 180},
        matrix(1, 0, 0),
        matrix(2 * BLOCKS_DEFAULT_SCALE, -60, 270)
    );
    const frame = getWorkspaceFrame(workspace);
    expect(frame.top * (2 * BLOCKS_DEFAULT_SCALE)).toBeCloseTo(44);
    expect(frame.width).toBeCloseTo(141);
    expect(frame.height).toBeCloseTo(78);
});

test('skips hidden canvases and unavailable transforms', () => {
    const workspace = createWorkspace(
        {absoluteLeft: 0, absoluteTop: 0, viewWidth: 360, viewHeight: 180},
        matrix(1, 0, 0),
        null,
        0
    );
    expect(getWorkspaceFrame(workspace)).toBeNull();
    expect(getWorkspacePoint(workspace, 0, 0)).toBeNull();
});

test('joins the stretched body to the original block in translated workspace coordinates', () => {
    const workspace = createWorkspace(
        {absoluteLeft: 240, absoluteTop: 0, viewWidth: 760, viewHeight: 600},
        matrix(1, 100, 64),
        matrix(BLOCKS_DEFAULT_SCALE, 350, 94)
    );
    const block = createBlock(workspace, 418, 140, 132, 32);
    const frame = getAnchoredWorkspaceFrame(workspace, block);
    expect(frame.x * BLOCKS_DEFAULT_SCALE).toBeCloseTo(68);
    expect(frame.y * BLOCKS_DEFAULT_SCALE).toBeCloseTo(78);
    expect(frame.width).toBe(336);
    expect(frame).not.toHaveProperty('height');
});

test('continues downward from a low block and shifts left to fit its right edge', () => {
    const workspace = createWorkspace(
        {absoluteLeft: 240, absoluteTop: 0, viewWidth: 760, viewHeight: 600},
        matrix(1, 100, 64),
        matrix(BLOCKS_DEFAULT_SCALE, 350, 94)
    );
    const block = createBlock(workspace, 910, 565, 130, 34);
    const frame = getAnchoredWorkspaceFrame(workspace, block);
    expect(frame.x * BLOCKS_DEFAULT_SCALE).toBeCloseTo(402);
    expect(frame.y * BLOCKS_DEFAULT_SCALE).toBeCloseTo(505);
    expect(frame).not.toHaveProperty('height');
});

test('reveals a low block using the native scrollbar without moving it in the project', () => {
    const workspace = createWorkspace(
        {absoluteLeft: 240, absoluteTop: 0, viewWidth: 760, viewHeight: 600,
            viewLeft: 100, viewTop: 100, contentLeft: -400, contentTop: -400,
            contentWidth: 2000, contentHeight: 2000},
        matrix(1, 100, 64),
        matrix(BLOCKS_DEFAULT_SCALE, 350, 94)
    );
    workspace.scale = BLOCKS_DEFAULT_SCALE;
    workspace.scrollbar = {set: jest.fn()};
    const block = createBlock(workspace, 910, 565, 130, 34);
    revealAnchoredWorkspaceFrame(workspace, block);
    const [[x, y]] = workspace.scrollbar.set.mock.calls;
    expect(x).toBeCloseTo(658);
    expect(y).toBeCloseTo(677);
});

test('keeps content anchored after the header pans above the viewport', () => {
    const workspace = createWorkspace(
        {absoluteLeft: 240, absoluteTop: 0, viewWidth: 760, viewHeight: 600},
        matrix(1, 100, 64),
        matrix(BLOCKS_DEFAULT_SCALE, 350, -350)
    );
    const block = createBlock(workspace, 418, -300, 132, 32);
    const frame = getAnchoredWorkspaceFrame(workspace, block);
    expect(frame.y * BLOCKS_DEFAULT_SCALE).toBeCloseTo(82);
    expect(frame).not.toHaveProperty('height');
});

test('ignores removed or replaced anchor blocks', () => {
    const workspace = createWorkspace(
        {absoluteLeft: 240, absoluteTop: 0, viewWidth: 760, viewHeight: 600},
        matrix(1, 100, 64),
        matrix(BLOCKS_DEFAULT_SCALE, 350, 94)
    );
    const placed = createBlock(workspace, 390, 140, 132, 32);
    expect(getAnchoredWorkspaceFrame(workspace, placed)).not.toBeNull();
    expect(getAnchoredWorkspaceFrame(workspace, {...placed})).toBeNull();
    workspace.getBlockById = () => null;
    expect(getAnchoredWorkspaceFrame(workspace, placed)).toBeNull();
});

test('expands the native scrollbar bounds without modifying the original block geometry', () => {
    const baseBounds = () => ({topLeft: {x: 10, y: 20}, bottomRight: {x: 80, y: 50}});
    const block = Object.create({getBoundingRectangle: baseBounds});
    let expanded = null;
    const restore = extendWorkspaceBlockBounds(block, () => expanded);
    expect(block.getBoundingRectangle()).toEqual(baseBounds());

    expanded = {x: -10, right: 90, bottom: 250};
    expect(block.getBoundingRectangle()).toEqual({topLeft: {x: -10, y: 20}, bottomRight: {x: 90, y: 250}});
    expanded = {...expanded, bottom: 400};
    expect(block.getBoundingRectangle().bottomRight.y).toBe(400);

    restore();
    expect(block.getBoundingRectangle).toBe(baseBounds);
    expect(Object.prototype.hasOwnProperty.call(block, 'getBoundingRectangle')).toBe(false);
    expect(block.getBoundingRectangle()).toEqual(baseBounds());
});
