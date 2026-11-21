import PropTypes from 'prop-types';
import React from 'react';
import {FIXED_WIDTH, STAGE_DISPLAY_SCALE_METADATA} from '../../lib/layout-constants';
import styles from './gui.css';

const minWidth = STAGE_DISPLAY_SCALE_METADATA.small.width;
const stageControlsHeight = 44;
const minimumTargetsHeight = 184;
const paneGutters = 30; // 12px divider, two 8px insets and the canvas border.
const clamp = (value, max) => Math.max(minWidth, Math.min(max, Math.round(value)));

const useStageSplit = (enabled, preferredWidth) => {
    const layout = React.useRef(null);
    const setLayout = React.useCallback(node => {
        layout.current = node;
    }, []);
    const [bounds, setBounds] = React.useState(null);
    React.useLayoutEffect(() => {
        if (!enabled || !layout.current) return () => {};
        const row = layout.current;
        const measure = () => {
            const width = row.clientWidth;
            const height = row.clientHeight;
            setBounds(previous => (previous && previous.width === width && previous.height === height ?
                previous : {width, height}));
        };
        measure();
        if (typeof ResizeObserver !== 'undefined') {
            const observer = new ResizeObserver(measure);
            observer.observe(row);
            return () => observer.disconnect();
        }
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
    }, [enabled]);

    // Reserve room for the block palette and scripts, and a usable sprite list below the preview.
    const height = bounds ? Math.max(1, bounds.height - stageControlsHeight - minimumTargetsHeight - 2) : 0;
    const maxWidth = bounds ? Math.max(minWidth, bounds.width - FIXED_WIDTH - paneGutters) : minWidth;
    const width = enabled && height && Number.isFinite(preferredWidth) ? clamp(preferredWidth, maxWidth) : null;
    const canvasBounds = React.useMemo(() => (width ? {width, height} : null), [width, height]);
    return {setLayout, maxWidth, canvasBounds};
};

// Read the rendered order so RTL and the stage-on-left addon use the same gesture.
const widthDirection = divider => {
    const stageLeft = divider.nextElementSibling.getBoundingClientRect().left;
    return stageLeft >= divider.getBoundingClientRect().left ? -1 : 1;
};

const StageDivider = ({width, maxWidth, onResize}) => {
    const drag = React.useRef(null);
    const handlePointerDown = React.useCallback(event => {
        if (!event.isPrimary || event.button !== 0) return;
        const divider = event.currentTarget;
        drag.current = {pointerId: event.pointerId, x: event.clientX, width, direction: widthDirection(divider)};
        divider.setPointerCapture(event.pointerId);
        divider.focus();
        event.preventDefault();
    }, [width]);
    const handlePointerMove = React.useCallback(event => {
        const start = drag.current;
        if (start && start.pointerId === event.pointerId) {
            const delta = (event.clientX - start.x) * start.direction;
            onResize(clamp(start.width + delta, maxWidth));
        }
    }, [maxWidth, onResize]);
    const handlePointerEnd = React.useCallback(event => {
        if (drag.current && drag.current.pointerId === event.pointerId) drag.current = null;
    }, []);
    const handleKeyDown = React.useCallback(event => {
        const step = event.shiftKey ? 40 : 16;
        let next;
        if (event.key === 'Home') next = minWidth;
        else if (event.key === 'End') next = maxWidth;
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            const delta = (event.key === 'ArrowRight' ? step : -step) * widthDirection(event.currentTarget);
            next = width + delta;
        } else return;
        event.preventDefault();
        event.stopPropagation();
        onResize(clamp(next, maxWidth));
    }, [width, maxWidth, onResize]);
    return (
        <div
            aria-label="调整舞台宽度"
            aria-orientation="vertical"
            aria-valuemax={Math.max(maxWidth, width)}
            aria-valuemin={minWidth}
            aria-valuenow={width}
            aria-valuetext={`${width} px`}
            className={styles.stageDivider}
            role="separator"
            tabIndex={0}
            onKeyDown={handleKeyDown}
            onLostPointerCapture={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
        />
    );
};

StageDivider.propTypes = {
    width: PropTypes.number.isRequired,
    maxWidth: PropTypes.number.isRequired,
    onResize: PropTypes.func.isRequired
};

export {StageDivider, useStageSplit};
