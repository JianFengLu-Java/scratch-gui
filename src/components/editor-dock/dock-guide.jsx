/* eslint-disable react/jsx-no-bind, react/jsx-no-literals */
import PropTypes from 'prop-types';
import React from 'react';
import {createPortal} from 'react-dom';
import {XIcon} from 'lucide-react';
import {DOCK_GUIDE_START_EVENT, dockGuideSteps, readDockGuideProgress, saveDockGuideProgress}
    from '../../lib/editor-dock-guide';
import {closeDockPanels} from '../../lib/dock-panel-manager';
import DockIllustration from './dock-illustration.jsx';
import styles from './dock-guide.css';

// Blockly lays its flyout over the workspace SVG. Highlight only the part used for scripts.
const guideBounds = (root, element, id, mobile) => {
    const {left, top, right, bottom, width, height} = element.getBoundingClientRect();
    if (!width || !height) return null;
    if (id !== 'palette' && id !== 'workspace') return {left, top, right, bottom};
    const flyout = root.querySelector('.blocklyFlyoutBackground');
    const palette = flyout && flyout.getBoundingClientRect();
    if (!palette || !palette.width || !palette.height) return {left, top, right, bottom};
    if (id === 'palette') {
        return {
            left: Math.min(left, palette.left),
            top: Math.min(top, palette.top),
            right: Math.max(right, palette.right),
            bottom: Math.max(bottom, palette.bottom)
        };
    }
    if (mobile) {
        const grip = root.querySelector('[data-mobile-blocks-splitter]');
        return {left, top: grip ? grip.getBoundingClientRect().bottom : palette.bottom, right, bottom};
    }
    const rtl = getComputedStyle(root).direction === 'rtl';
    return {left: rtl ? left : palette.right, top, right: rtl ? palette.left : right, bottom};
};

const placeCard = (box, viewport, width, height) => {
    const limit = (value, min, max) => Math.max(min, Math.min(value, max));
    const x = (box.left + box.right - width) / 2;
    const y = (box.top + box.bottom - height) / 2;
    // Prefer a clear spot above or below, then try either side of a tall region.
    const candidates = [
        [x, box.top - height - 12], [x, box.bottom + 12],
        [box.right + 12, y], [box.left - width - 12, y]
    ];
    let best;
    for (const [left, top] of candidates) {
        const cardLeft = limit(left, viewport.left + 12, viewport.right - width - 12);
        const cardTop = limit(top, viewport.top + 12, viewport.bottom - height - 12);
        const overlap = Math.max(0, Math.min(box.right, cardLeft + width) - Math.max(box.left, cardLeft)) *
            Math.max(0, Math.min(box.bottom, cardTop + height) - Math.max(box.top, cardTop));
        if (!best || overlap < best.overlap) best = {cardLeft, cardTop, overlap};
        if (!overlap) break;
    }
    return {cardLeft: best.cardLeft, cardTop: best.cardTop};
};

const DockGuide = ({dockRef, mobileLayout, ready, saveAvailable, onViewChange}) => {
    const [initial] = React.useState(readDockGuideProgress);
    const [open, setOpen] = React.useState(() => !initial || initial.status === 'learning');
    const active = open && ready;
    const root = active && dockRef.current && dockRef.current.closest('[data-editor-workspace]');
    const allSteps = dockGuideSteps(mobileLayout, saveAvailable);
    const steps = allSteps.filter(item => {
        if (!item.optional) return true;
        const anchor = root && root.querySelector(item.selector);
        // Compact menus keep their items mounted until the guide opens the menu.
        return anchor && (item.view === 'commands' || anchor.getBoundingClientRect().width > 0);
    });
    const firstStep = steps[0].id;
    const [stepId, setStepId] = React.useState(() => (initial && initial.step) || firstStep);
    const [rect, setRect] = React.useState(null);
    const card = React.useRef(null);
    const nextButton = React.useRef(null);
    const target = React.useRef(null);
    const savedIndex = allSteps.findIndex(item => item.id === stepId);
    const nextAvailable = allSteps.slice(Math.max(0, savedIndex)).find(item => steps.includes(item));
    const index = nextAvailable ? steps.indexOf(nextAvailable) : steps.length - 1;
    const step = steps[index];

    const finish = status => {
        saveDockGuideProgress(status, step.id);
        setOpen(false);
        const element = target.current;
        requestAnimationFrame(() => {
            const canFocus = element && element.isConnected && !element.disabled &&
                element.matches('button, input, [tabindex]') && element.getBoundingClientRect().width;
            const destination = canFocus ? element :
                root && root.querySelector('[data-slot="morphing-tabs"] [aria-selected="true"]');
            if (destination) destination.focus({preventScroll: true});
        });
    };
    React.useEffect(() => {
        const restart = () => {
            closeDockPanels(); setStepId(firstStep); setOpen(true);
        };
        window.addEventListener(DOCK_GUIDE_START_EVENT, restart);
        return () => window.removeEventListener(DOCK_GUIDE_START_EVENT, restart);
    }, [firstStep]);
    React.useLayoutEffect(() => {
        if (!active || !onViewChange) return;
        onViewChange(step.view || null);
        return () => onViewChange(null);
    }, [active, step.view, onViewChange]);

    React.useLayoutEffect(() => {
        if (!active) return;
        const editor = dockRef.current.closest('[data-editor-workspace]');
        if (!editor) return;
        let revealed = null;
        target.current = null;
        setRect(null);
        const measure = () => {
            const visible = node => {
                const {width, height} = node.getBoundingClientRect();
                return width > 0 && height > 0;
            };
            const element = revealed && revealed.isConnected && visible(revealed) ? revealed :
                Array.from(editor.querySelectorAll(step.selector)).find(visible);
            if (!element) {
                setRect(null);
                target.current = null;
                return;
            }
            if (revealed !== element && element.matches('button, [role="tab"], .sa-find-bar')) {
                element.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'instant'});
            }
            revealed = element;
            target.current = element;
            const bounds = guideBounds(editor, element, step.id, mobileLayout);
            if (!bounds) {
                setRect(null); return;
            }
            const visual = window.visualViewport;
            const left = visual ? visual.offsetLeft : 0;
            const top = visual ? visual.offsetTop : 0;
            const width = visual ? visual.width : window.innerWidth;
            const height = visual ? visual.height : window.innerHeight;
            const viewport = {left, top, right: left + width, bottom: top + height};
            const box = {
                left: Math.max(left, bounds.left - 3),
                top: Math.max(top, bounds.top - 3),
                right: Math.min(viewport.right, bounds.right + 3),
                bottom: Math.min(viewport.bottom, bounds.bottom + 3)
            };
            if (box.right <= box.left || box.bottom <= box.top) {
                setRect(null); return;
            }
            const cardWidth = Math.min(352, width - 24);
            const nextRect = {
                left: box.left,
                top: box.top,
                width: box.right - box.left,
                height: box.bottom - box.top,
                cardWidth,
                ...placeCard(box, viewport, cardWidth, card.current.offsetHeight)
            };
            setRect(previous => (previous && Object.keys(nextRect).every(key =>
                Math.abs(previous[key] - nextRect[key]) < .25) ? previous : nextRect));
        };
        measure();
        saveDockGuideProgress('learning', step.id);
        if (nextButton.current) nextButton.current.focus({preventScroll: true});
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
        if (observer) {
            observer.observe(dockRef.current);
            observer.observe(card.current);
        }
        // Blockly and the Dock can move without resizing while the divider is dragged.
        let frame;
        const trackPosition = () => {
            measure(); frame = requestAnimationFrame(trackPosition);
        };
        frame = requestAnimationFrame(trackPosition);
        const containFocus = event => {
            if (card.current && !card.current.contains(event.target) && nextButton.current) {
                nextButton.current.focus({preventScroll: true});
            }
        };
        document.addEventListener('focusin', containFocus);
        return () => {
            if (observer) observer.disconnect();
            cancelAnimationFrame(frame);
            document.removeEventListener('focusin', containFocus);
        };
    }, [active, dockRef, mobileLayout, step.id, step.selector]);

    if (!active) return null;
    return createPortal(
        <div
            aria-describedby="dock-guide-description"
            aria-labelledby="dock-guide-title"
            aria-modal="true"
            className={styles.root}
            data-dock-guide-step={step.id}
            role="dialog"
            onKeyDown={event => {
                event.stopPropagation();
                if (event.key === 'Escape') {
                    event.preventDefault(); finish('skipped');
                }
                if (event.key === 'Tab') {
                    const buttons = [...card.current.querySelectorAll('button:not(:disabled)')];
                    const offset = event.shiftKey ? -1 : 1;
                    const next = (buttons.indexOf(document.activeElement) + offset + buttons.length) % buttons.length;
                    event.preventDefault(); buttons[next].focus();
                }
            }}
        >
            {rect && <div
                aria-hidden="true"
                className={styles.spotlight}
                style={{
                    left: rect.left, top: rect.top, width: rect.width, height: rect.height
                }}
            />}
            <section
                className={styles.card}
                ref={card}
                style={rect ? {
                    left: rect.cardLeft, top: rect.cardTop, width: rect.cardWidth
                } : null}
            >
                <header className={styles.header}>
                    <span className={styles.progress}>认识编辑器 · {index + 1} / {steps.length}</span>
                    <button
                        aria-label="跳过工具指引"
                        className={styles.close}
                        type="button"
                        onClick={() => finish('skipped')}
                    >
                        <XIcon
                            aria-hidden="true"
                            size={16}
                        />
                    </button>
                </header>
                <div className={styles.title}>
                    {step.illustration && <DockIllustration name={step.illustration} />}
                    <h2
                        aria-live="polite"
                        id="dock-guide-title"
                    >{step.title}</h2>
                </div>
                <p id="dock-guide-description">{step.description}</p>
                {step.instruction && <p className={styles.instruction}>{step.instruction}</p>}
                <footer className={styles.footer}>
                    <button
                        className={styles.textButton}
                        type="button"
                        onClick={() => finish('skipped')}
                    >跳过</button>
                    <div>
                        <button
                            className={styles.textButton}
                            disabled={index === 0}
                            type="button"
                            onClick={() => setStepId(steps[index - 1].id)}
                        >上一步</button>
                        <button
                            className={styles.next}
                            ref={nextButton}
                            type="button"
                            onClick={() => {
                                if (index === steps.length - 1) finish('completed');
                                else setStepId(steps[index + 1].id);
                            }}
                        >{index === steps.length - 1 ? '完成' : '下一步'}</button>
                    </div>
                </footer>
            </section>
        </div>, document.body
    );
};

DockGuide.propTypes = {
    dockRef: PropTypes.shape({current: PropTypes.any}).isRequired,
    mobileLayout: PropTypes.bool,
    saveAvailable: PropTypes.bool,
    onViewChange: PropTypes.func,
    ready: PropTypes.bool
};
export default DockGuide;
