/* eslint-disable react/jsx-no-bind */
import PropTypes from 'prop-types';
import React from 'react';
import {createPortal} from 'react-dom';
import {ChevronDownIcon} from 'lucide-react';
import EditorCommandContext from './editor-command-context';
import styles from './menu-bar.css';

const MenuLabel = ({label, guideTarget, shortLabel, popup = 'menu', children, open, onOpen, onClose}) => {
    const root = React.useRef(null);
    const trigger = React.useRef(null);
    const menu = React.useRef(null);
    const floating = React.useContext(EditorCommandContext);
    const [host] = React.useState(() => document.createElement('div'));
    React.useLayoutEffect(() => {
        // Move the popup without remounting save and collaboration status listeners.
        (floating ? document.body : root.current).appendChild(host);
        return () => host.remove();
    }, [host, floating]);
    const [position, setPosition] = React.useState({left: 8, top: 48});
    const moveFocus = React.useRef(false);
    const firstItem = () => menu.current.querySelector(
        '[role="menuitem"], button:not(:disabled), a[href]'
    );
    React.useLayoutEffect(() => {
        if (!open) return;
        const measure = () => {
            const rect = trigger.current.getBoundingClientRect();
            const width = Math.min(popup === 'dialog' ? 272 : 244, window.innerWidth - 16);
            const start = getComputedStyle(trigger.current).direction === 'rtl' ? rect.right - width : rect.left;
            const left = Math.max(8, Math.min(start, window.innerWidth - width - 8));
            const top = rect.bottom + 4;
            setPosition({left, top, width, maxHeight: Math.max(0, window.innerHeight - top - 8)});
        };
        const outside = event => {
            if (!root.current.contains(event.target) && !menu.current.contains(event.target)) onClose();
        };
        if (floating) {
            measure();
            window.addEventListener('resize', measure);
            window.addEventListener('scroll', measure, true);
        }
        document.addEventListener('pointerdown', outside);
        document.addEventListener('focusin', outside);
        return () => {
            window.removeEventListener('resize', measure);
            window.removeEventListener('scroll', measure, true);
            document.removeEventListener('pointerdown', outside);
            document.removeEventListener('focusin', outside);
        };
    }, [floating, open, onClose, popup]);
    React.useLayoutEffect(() => {
        if (open && moveFocus.current) {
            moveFocus.current = false;
            const first = firstItem();
            if (first) first.focus();
        }
    }, [open]);
    const onKeyDown = event => {
        if (event.key === 'Escape' && open) {
            event.stopPropagation();
            event.preventDefault();
            trigger.current.focus();
            onClose();
        } else if (event.target === trigger.current && event.key === 'ArrowDown') {
            event.preventDefault();
            if (open) {
                const first = firstItem();
                if (first) first.focus();
            } else {
                moveFocus.current = true;
                onOpen();
            }
        }
    };
    return (
        <div
            ref={root}
            onKeyDown={onKeyDown}
        >
            <button
                aria-expanded={open}
                aria-haspopup={popup}
                aria-label={label}
                data-guide-target={guideTarget}
                data-menu-icon={guideTarget}
                className={styles.commandButton}
                ref={trigger}
                title={label}
                type="button"
                onClick={event => {
                    moveFocus.current = !open && event.detail === 0;
                    if (open) onClose();
                    else onOpen();
                }}
            >
                <span>{shortLabel || label}</span>
                <ChevronDownIcon
                    aria-hidden="true"
                    className={styles.commandCaret}
                />
            </button>
            {createPortal(<div
                className={floating ? styles.floatingMenu : styles.inlineMenu}
                data-editor-popup
                aria-label={popup === 'dialog' ? label : null}
                hidden={!open}
                ref={menu}
                role={popup === 'dialog' ? 'dialog' : null}
                style={floating ? position : null}
                onClick={event => {
                    const action = event.target.closest('[role="menuitem"], button, a');
                    if (!action || action.hasAttribute('aria-expanded') ||
                        action.querySelector(':scope > [data-submenu]')) return;
                    if (menu.current.contains(document.activeElement)) trigger.current.focus();
                    onClose();
                }}
            >{children}</div>, host)}
        </div>
    );
};

MenuLabel.propTypes = {
    children: PropTypes.node,
    label: PropTypes.string.isRequired,
    shortLabel: PropTypes.string,
    guideTarget: PropTypes.string.isRequired,
    popup: PropTypes.oneOf(['menu', 'dialog']),
    open: PropTypes.bool,
    onOpen: PropTypes.func.isRequired,
    onClose: PropTypes.func.isRequired
};
export default MenuLabel;
