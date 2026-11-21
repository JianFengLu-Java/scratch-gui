// Adapted from beui.dev/components/blocks/expandable-tabs (MIT, see beui.LICENSE).
import PropTypes from 'prop-types';
import React from 'react';

import styles from './editor-dock.css';

// Measure the mounted content directly. A hidden sizing copy would duplicate chat
// subscriptions, editor controls and form ids.
const ExpandableTabs = ({children, content}) => {
    const frame = React.useRef(null);
    const body = React.useRef(null);
    React.useLayoutEffect(() => {
        if (typeof ResizeObserver === 'undefined') return undefined;
        const panel = frame.current;
        const measure = () => {
            panel.style.height = `${body.current.offsetHeight}px`;
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(body.current);
        return () => observer.disconnect();
    }, []);
    return (
        <div className={styles.surface} data-slot="expandable-tabs">
            <div className={styles.panelFrame} ref={frame}>
                <div className={styles.content} id="editor-dock-content" ref={body}>{content}</div>
            </div>
            <div className={styles.bar}>{children}</div>
        </div>
    );
};

ExpandableTabs.propTypes = {
    children: PropTypes.node,
    content: PropTypes.node
};

export default ExpandableTabs;
