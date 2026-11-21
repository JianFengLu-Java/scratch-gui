// Adapted from beUI Morphing Tabs (MIT, see ../editor-dock/beui.LICENSE).
import React from 'react';
import styles from './gui.css';

// The joins flatten as the selected tab approaches either rounded edge of the panel.
const liquidTabPath = (position, {inset, panelRadius, railWidth, tabWidth, top, bottom}) => {
    const end = railWidth - inset;
    const left = Math.max(inset, Math.min(position, end - tabWidth));
    const right = left + tabWidth;
    const radius = Math.min(24, (bottom - top) * 24 / 56, tabWidth / 2);
    const leftJoin = Math.max(inset, left - radius);
    const rightJoin = Math.min(end, right + radius);
    const leftDepth = left - leftJoin;
    const rightDepth = rightJoin - right;
    const leftControl = leftDepth * .55;
    const rightControl = rightDepth * .55;
    const leftCorner = Math.min(panelRadius, leftJoin - inset);
    const rightCorner = Math.min(panelRadius, end - rightJoin);
    return [
        `M ${inset} ${bottom + panelRadius} V ${bottom + leftCorner}`,
        `Q ${inset} ${bottom} ${inset + leftCorner} ${bottom} H ${leftJoin}`,
        `C ${leftJoin + leftControl} ${bottom} ${left} ${bottom - (leftDepth * .45)} ${left} ${bottom - leftDepth}`,
        `V ${top + radius} Q ${left} ${top} ${left + radius} ${top} H ${right - radius}`,
        `Q ${right} ${top} ${right} ${top + radius} V ${bottom - rightDepth}`,
        `C ${right} ${bottom - (rightDepth * .45)} ${rightJoin - rightControl} ${bottom} ${rightJoin} ${bottom}`,
        `H ${end - rightCorner} Q ${end} ${bottom} ${end} ${bottom + rightCorner} V ${bottom + panelRadius} Z`
    ].join(' ');
};

const MorphingTabSurface = () => {
    const pathRef = React.useRef(null);
    React.useLayoutEffect(() => {
        const path = pathRef.current;
        const rail = path.closest('[role="tablist"]');
        const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
        let geometry;
        let selected;
        let position;
        let destination;
        let velocity = 0;
        let frame = 0;
        let lastTime;

        const draw = () => path.setAttribute('d', liquidTabPath(position, geometry));
        const settle = () => {
            cancelAnimationFrame(frame);
            frame = 0;
            velocity = 0;
            position = destination;
            if (geometry) draw();
        };
        const advance = time => {
            // Small steps keep beUI's glide spring stable even when painting a large project drops a frame.
            let remaining = Math.min((time - lastTime) / 1000, .064);
            lastTime = time;
            while (remaining > 0) {
                const dt = Math.min(remaining, 1 / 240);
                velocity += ((700 * (destination - position)) - (50 * velocity)) / .5 * dt;
                position += velocity * dt;
                remaining -= dt;
            }
            if (Math.abs(destination - position) < .1 && Math.abs(velocity) < 2) {
                settle();
            } else {
                draw();
                frame = requestAnimationFrame(advance);
            }
        };
        const measure = () => {
            const tab = rail.querySelector(`.${styles.isSelected}`);
            if (!tab || !tab.offsetWidth) {
                cancelAnimationFrame(frame);
                frame = 0;
                selected = null;
                path.removeAttribute('d');
                return;
            }
            const railStyle = window.getComputedStyle(rail);
            geometry = {
                inset: parseFloat(railStyle.getPropertyValue('--panel-inset')),
                panelRadius: parseFloat(railStyle.getPropertyValue('--panel-radius')),
                railWidth: rail.clientWidth,
                tabWidth: tab.offsetWidth,
                top: tab.offsetTop,
                bottom: rail.clientHeight
            };
            const moved = destination !== tab.offsetLeft;
            destination = tab.offsetLeft;
            if (!selected || reducedMotion.matches || tab.matches(':focus-visible') || (tab === selected && moved)) {
                settle();
            } else if (tab !== selected && !frame) {
                lastTime = performance.now();
                frame = requestAnimationFrame(advance);
            } else {
                draw();
            }
            selected = tab;
        };

        const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
        const observeTabs = () => {
            if (resize) {
                resize.disconnect();
                resize.observe(rail);
                rail.querySelectorAll(`.${styles.tab}`).forEach(tab => resize.observe(tab));
            }
            measure();
        };
        observeTabs();
        // TurboWarp add-ons can insert their own tabs and change the selected class.
        const mutation = new MutationObserver(records => {
            if (records.some(record => record.type === 'childList')) observeTabs();
            else measure();
        });
        mutation.observe(rail, {subtree: true, childList: true, attributes: true, attributeFilter: ['class']});
        window.addEventListener('resize', measure);
        reducedMotion.addListener(measure);
        return () => {
            cancelAnimationFrame(frame);
            mutation.disconnect();
            if (resize) resize.disconnect();
            window.removeEventListener('resize', measure);
            reducedMotion.removeListener(measure);
        };
    }, []);
    return (
        <li
            aria-hidden="true"
            className={styles.morphingSurface}
            role="presentation"
        >
            <svg
                focusable="false"
                height="100%"
                width="100%"
            >
                <path ref={pathRef} />
            </svg>
        </li>
    );
};

export default MorphingTabSurface;
