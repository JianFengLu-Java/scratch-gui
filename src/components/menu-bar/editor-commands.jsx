/* eslint-disable react/jsx-no-bind */
import PropTypes from 'prop-types';
import React from 'react';
import EditorCommandContext from './editor-command-context';
import styles from './menu-bar.css';

const EditorCommands = ({children, project, guideOpen}) => {
    const root = React.useRef(null);
    const trigger = React.useRef(null);
    const [compact, setCompact] = React.useState(false);
    const [open, setOpen] = React.useState(false);
    const dismiss = React.useCallback(() => {
        trigger.current.focus();
        setOpen(false);
    }, []);
    React.useLayoutEffect(() => {
        const rail = root.current.closest('[data-editor-rail]');
        if (!rail) return;
        const measure = () => {
            const narrow = rail.clientWidth < 880;
            setCompact(narrow);
            if (!narrow) setOpen(false);
        };
        measure();
        if (typeof ResizeObserver === 'undefined') {
            window.addEventListener('resize', measure);
            return () => window.removeEventListener('resize', measure);
        }
        const observer = new ResizeObserver(measure);
        observer.observe(rail);
        return () => observer.disconnect();
    }, []);
    React.useEffect(() => {
        if (!open) return;
        const dismissOutside = event => {
            if (!root.current.contains(event.target)) setOpen(false);
        };
        const escape = event => {
            if (event.key === 'Escape' && !event.defaultPrevented) {
                event.preventDefault();
                dismiss();
            }
        };
        document.addEventListener('keydown', escape);
        document.addEventListener('pointerdown', dismissOutside);
        document.addEventListener('focusin', dismissOutside);
        return () => {
            document.removeEventListener('keydown', escape);
            document.removeEventListener('pointerdown', dismissOutside);
            document.removeEventListener('focusin', dismissOutside);
        };
    }, [open, dismiss]);
    return (
        <div
            className={styles.railCommands}
            data-compact={compact}
            ref={root}
        >
            {compact && <button
                data-guide-target="commands"
                data-menu-icon="commands"
                aria-expanded={open || Boolean(guideOpen)}
                aria-label="编辑器菜单"
                className={styles.railMenuToggle}
                ref={trigger}
                title="编辑器菜单"
                type="button"
                onClick={() => setOpen(!open)}
            ><span>{'菜单'}</span></button>}
            <div
                className={styles.railMenuContent}
                hidden={compact && !open && !guideOpen}
            >
                <EditorCommandContext.Provider value={!compact}>
                    {project}
                    <div
                        aria-label="编辑器操作"
                        className={styles.editorCommands}
                        data-editor-commands
                        role="group"
                        onClick={event => {
                            if (!compact || !event.currentTarget.contains(event.target)) return;
                            const action = event.target.closest('[role="menuitem"],button,a');
                            if (action && !action.hasAttribute('aria-expanded') &&
                                !action.querySelector(':scope > [data-submenu]')) dismiss();
                        }}
                    >{children(compact ? trigger : null)}</div>
                </EditorCommandContext.Provider>
            </div>
        </div>
    );
};
EditorCommands.propTypes = {guideOpen: PropTypes.bool, children: PropTypes.func.isRequired, project: PropTypes.node};
export default EditorCommands;
