import classNames from 'classnames';
import PropTypes from 'prop-types';
import React from 'react';
import {createPortal} from 'react-dom';

import {dispatchEditorResourceCommand} from '../../lib/editor-dock-events';
import DockIllustration from './dock-illustration.jsx';
import EditorResourceMenu, {resourceLabels} from './editor-resource-menu.jsx';
import styles from './editor-dock.css';

const EditorResourceButton = ({className, disabled, kind, onSelect = dispatchEditorResourceCommand}) => {
    const [open, setOpen] = React.useState(false);
    const trigger = React.useRef(null);
    const panel = React.useRef(null);
    const focusFirst = React.useRef(false);
    const label = `添加${resourceLabels[kind]}`;

    React.useLayoutEffect(() => {
        if (!open || disabled) return;
        const button = trigger.current;
        const popup = panel.current;
        const place = () => {
            const rect = button.getBoundingClientRect();
            if (!rect.width || !rect.height) {
                setOpen(false);
                return;
            }
            const {offsetWidth: width, offsetHeight: height} = popup;
            const left = rect.left + ((rect.width - width) / 2);
            const above = rect.top - height - 6;
            const top = above >= 8 ? above : Math.min(rect.bottom + 6, window.innerHeight - height - 8);
            popup.style.left = `${Math.max(8, Math.min(left, window.innerWidth - width - 8))}px`;
            popup.style.top = `${Math.max(8, top)}px`;
        };
        const outside = event => {
            if (!button.contains(event.target) && !popup.contains(event.target)) setOpen(false);
        };
        const escape = event => {
            if (event.key === 'Escape') {
                event.preventDefault();
                button.focus({preventScroll: true});
                setOpen(false);
            }
        };
        place();
        if (focusFirst.current) popup.querySelector('button').focus({preventScroll: true});
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
        if (observer) {
            observer.observe(popup);
            observer.observe(button.parentElement.parentElement);
        }
        window.addEventListener('resize', place);
        window.addEventListener('scroll', place, true);
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('focusin', outside);
        document.addEventListener('keydown', escape);
        return () => {
            if (observer) observer.disconnect();
            window.removeEventListener('resize', place);
            window.removeEventListener('scroll', place, true);
            document.removeEventListener('pointerdown', outside, true);
            document.removeEventListener('focusin', outside);
            document.removeEventListener('keydown', escape);
        };
    }, [open, disabled]);

    const toggle = React.useCallback(event => {
        focusFirst.current = event.detail === 0;
        setOpen(previous => !previous);
    }, []);
    const select = React.useCallback(command => {
        trigger.current.focus({preventScroll: true});
        setOpen(false);
        onSelect(command);
    }, [onSelect]);
    return (
        <div className={classNames(styles.surface, styles.resourceAnchor, className)}>
            <button
                aria-expanded={open && !disabled}
                aria-haspopup="dialog"
                aria-label={label}
                className={classNames(styles.item, {[styles.active]: open})}
                data-resource-trigger={kind}
                disabled={disabled}
                ref={trigger}
                title={label}
                type="button"
                onClick={toggle}
            >
                <DockIllustration name={kind} />
                <span className={styles.label}>{resourceLabels[kind]}</span>
            </button>
            {open && !disabled && createPortal(
                <div
                    aria-label={label}
                    className={classNames(styles.surface, styles.resourcePopup)}
                    ref={panel}
                    role="dialog"
                >
                    <EditorResourceMenu
                        kind={kind}
                        onSelect={select}
                    />
                </div>, document.body)}
        </div>
    );
};
EditorResourceButton.propTypes = {
    className: PropTypes.string,
    disabled: PropTypes.bool,
    kind: PropTypes.oneOf(Object.keys(resourceLabels)).isRequired,
    onSelect: PropTypes.func
};
export default EditorResourceButton;
