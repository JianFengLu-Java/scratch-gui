import PropTypes from 'prop-types';
import classNames from 'classnames';
import React from 'react';
import {ChevronDownIcon, ChevronUpIcon, Code2Icon, MonitorIcon} from 'lucide-react';
import Box from '../box/box.jsx';
import styles from './blocks.css';

const panels = {
    blocks: {icon: Code2Icon, label: '积木', panelId: 'mobile-blocks-library'},
    scene: {icon: MonitorIcon, label: '场景', panelId: 'mobile-blocks-scene'}
};
const panelIds = Object.keys(panels);

const BlocksComponent = props => {
    const {
        containerRef,
        dragOver,
        mobileLayout,
        mobilePanel,
        paletteExpanded,
        onMobilePreviewHost,
        onMobileTargetsHost,
        onSelectPalette,
        onTogglePalette,
        readOnly,
        ...componentProps
    } = props;
    const handleTabKeyDown = event => {
        const tabs = Array.from(event.currentTarget.querySelectorAll('[role="tab"]'));
        const index = tabs.indexOf(event.target);
        if (index < 0) return;
        let nextIndex;
        if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = tabs.length - 1;
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            const rtl = window.getComputedStyle(event.currentTarget).direction === 'rtl';
            const step = (event.key === 'ArrowRight' ? 1 : -1) * (rtl ? -1 : 1);
            nextIndex = (index + step + tabs.length) % tabs.length;
        } else return;
        event.preventDefault();
        event.stopPropagation();
        tabs[nextIndex].focus({preventScroll: true});
        onSelectPalette(panelIds[nextIndex]);
    };
    return (
        <Box
            className={classNames(styles.blocks, {
                [styles.dragOver]: dragOver,
                [styles.mobile]: mobileLayout,
                [styles.readOnly]: readOnly
            })}
            {...componentProps}
            componentRef={containerRef}
            data-desktop-blocks={mobileLayout ? null : 'true'}
            data-mobile-blocks={mobileLayout ? 'true' : undefined}
            data-palette-expanded={paletteExpanded ? 'true' : 'false'}
            data-palette-panel={mobilePanel}
        >
            {mobileLayout ? (
                <React.Fragment>
                    <div className={styles.paletteHeader}>
                        {/* react-tabs uses this boundary to ignore tabs owned by a nested container. */}
                        <div
                            aria-label="上方区域内容"
                            aria-orientation="horizontal"
                            className={styles.paletteTabs}
                            data-tabs="true"
                            role="tablist"
                            onKeyDown={handleTabKeyDown}
                        >
                            {panelIds.map(id => {
                                const panel = panels[id];
                                const Icon = panel.icon;
                                return (
                                    <button
                                        key={id}
                                        aria-controls={panel.panelId}
                                        aria-selected={mobilePanel === id}
                                        className={styles.paletteTab}
                                        id={`mobile-blocks-tab-${id}`}
                                        role="tab"
                                        tabIndex={mobilePanel === id ? 0 : -1}
                                        title={id === 'blocks' ? '积木：拖动积木，滑动空白处浏览' :
                                            '场景：预览作品，管理角色与背景'}
                                        type="button"
                                        onClick={() => onSelectPalette(id)}
                                    >
                                        <Icon aria-hidden="true" />
                                        <span>{panel.label}</span>
                                    </button>
                                );
                            })}
                        </div>
                        <button
                            aria-expanded={paletteExpanded}
                            aria-label={paletteExpanded ? '收起上方区域' : '展开上方区域'}
                            className={styles.paletteToggle}
                            title={paletteExpanded ? '收起上方区域' : '展开上方区域'}
                            type="button"
                            onClick={onTogglePalette}
                        >
                            {paletteExpanded ? <ChevronUpIcon aria-hidden="true" /> :
                                <ChevronDownIcon aria-hidden="true" />}
                        </button>
                    </div>
                    <div
                        aria-labelledby="mobile-blocks-tab-scene"
                        className={styles.paletteScene}
                        id="mobile-blocks-scene"
                        role="tabpanel"
                    >
                        <div
                            className={styles.palettePreview}
                            ref={onMobilePreviewHost}
                        />
                        <div
                            className={styles.paletteTargets}
                            ref={onMobileTargetsHost}
                        />
                    </div>
                    <div
                        aria-label="调整上方区域与工作画布的高度"
                        aria-orientation="horizontal"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={38}
                        className={styles.paletteSplitter}
                        data-mobile-blocks-splitter="true"
                        role="separator"
                        tabIndex={0}
                        title="上下拖动调整高度，也可使用方向键"
                    >
                        <span aria-hidden="true" />
                    </div>
                </React.Fragment>
            ) : (
                <div
                    aria-label="调整积木列表宽度"
                    aria-orientation="vertical"
                    aria-valuemax={640}
                    aria-valuemin={160}
                    aria-valuenow={250}
                    className={styles.desktopPaletteSplitter}
                    data-desktop-blocks-splitter="true"
                    role="separator"
                    tabIndex={0}
                    title="左右拖动调整积木列表宽度；方向键微调，双击或 Enter 恢复默认"
                >
                    <span aria-hidden="true" />
                </div>
            )}
        </Box>
    );
};
BlocksComponent.propTypes = {
    containerRef: PropTypes.func,
    dragOver: PropTypes.bool,
    mobileLayout: PropTypes.bool,
    mobilePanel: PropTypes.oneOf(['blocks', 'scene']),
    paletteExpanded: PropTypes.bool,
    onMobilePreviewHost: PropTypes.func,
    onMobileTargetsHost: PropTypes.func,
    onSelectPalette: PropTypes.func,
    onTogglePalette: PropTypes.func,
    readOnly: PropTypes.bool
};
BlocksComponent.defaultProps = {
    mobilePanel: 'blocks',
    readOnly: false
};
export default BlocksComponent;
