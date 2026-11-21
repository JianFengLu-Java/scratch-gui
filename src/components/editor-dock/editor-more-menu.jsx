import {XIcon} from 'lucide-react';
import PropTypes from 'prop-types';
import React from 'react';

import DockPanelHeading from './dock-panel-heading.jsx';
import panelStyles from './dock-panel.css';
import styles from './editor-dock.css';

const EditorMoreMenu = ({children, open, onClose, triggerRef}) => {
    const panelRef = React.useRef(null);
    React.useLayoutEffect(() => {
        if (!open) return () => {};
        const panel = panelRef.current;
        const trigger = triggerRef.current;
        panel.focus({preventScroll: true});
        const handleKey = event => {
            if (event.key === 'Escape' && panel.contains(event.target)) {
                event.preventDefault();
                event.stopPropagation();
                onClose();
                if (trigger && trigger.isConnected) trigger.focus({preventScroll: true});
            }
        };
        const handleFocus = event => {
            if (!panel.contains(event.target) && event.target !== trigger) onClose();
        };
        document.addEventListener('keydown', handleKey);
        document.addEventListener('focusin', handleFocus);
        return () => {
            document.removeEventListener('keydown', handleKey);
            document.removeEventListener('focusin', handleFocus);
        };
    }, [open, onClose, triggerRef]);

    const handleClose = React.useCallback(() => {
        onClose();
        if (triggerRef.current) triggerRef.current.focus({preventScroll: true});
    }, [onClose, triggerRef]);

    return (
        <section
            aria-labelledby="editor-more-title"
            className={styles.moreMenu}
            hidden={!open}
            id="editor-more-menu"
            ref={panelRef}
            role="dialog"
            tabIndex={-1}
        >
            <header className={panelStyles.header}>
                <DockPanelHeading id="editor-more-title" illustration="more">{'更多功能'}</DockPanelHeading>
                <button
                    aria-label="关闭更多功能"
                    className={panelStyles.iconButton}
                    type="button"
                    onClick={handleClose}
                >
                    <XIcon aria-hidden="true" />
                </button>
            </header>
            {children}
        </section>
    );
};

EditorMoreMenu.propTypes = {
    children: PropTypes.node,
    onClose: PropTypes.func.isRequired,
    open: PropTypes.bool,
    triggerRef: PropTypes.shape({current: PropTypes.any}).isRequired
};

export default EditorMoreMenu;
