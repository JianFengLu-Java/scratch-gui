/* eslint-disable react/jsx-no-bind */
import {DicesIcon, MicIcon, PaintbrushIcon, SearchIcon, UploadIcon} from 'lucide-react';
import PropTypes from 'prop-types';
import React from 'react';

import DockPanelHeading from './dock-panel-heading.jsx';
import panelStyles from './dock-panel.css';
import styles from './editor-dock.css';

export const resourceLabels = {costume: '造型', sprite: '角色', backdrop: '背景', sound: '声音'};
const menus = {
    sound: [
        {command: 'sound-library', icon: SearchIcon, label: '从素材库选择'},
        {command: 'sound-record', icon: MicIcon, label: '录制声音'},
        {command: 'sound-surprise', icon: DicesIcon, label: '随机声音'},
        {command: 'sound-upload', icon: UploadIcon, label: '上传声音'}
    ],
    costume: [
        {command: 'costume-library', icon: SearchIcon, label: '从素材库选择'},
        {command: 'costume-paint', icon: PaintbrushIcon, label: '绘制造型'},
        {command: 'costume-surprise', icon: DicesIcon, label: '随机造型'},
        {command: 'costume-upload', icon: UploadIcon, label: '上传造型'}
    ],
    sprite: [
        {command: 'sprite-library', icon: SearchIcon, label: '从素材库选择'},
        {command: 'sprite-paint', icon: PaintbrushIcon, label: '绘制角色'},
        {command: 'sprite-surprise', icon: DicesIcon, label: '随机角色'},
        {command: 'sprite-upload', icon: UploadIcon, label: '上传角色'}
    ],
    backdrop: [
        {command: 'backdrop-library', icon: SearchIcon, label: '从素材库选择'},
        {command: 'backdrop-paint', icon: PaintbrushIcon, label: '绘制背景'},
        {command: 'backdrop-surprise', icon: DicesIcon, label: '随机背景'},
        {command: 'backdrop-upload', icon: UploadIcon, label: '上传背景'}
    ]
};

const EditorResourceMenu = ({kind, onSelect}) => {
    const title = `添加${resourceLabels[kind]}`;
    const actions = menus[kind].map(item => {
        const Icon = item.icon;
        return (
            <button
                className={styles.resourceMenuItem}
                key={item.command}
                type="button"
                onClick={() => onSelect(item.command)}
            >
                <Icon aria-hidden="true" />
                <span>{item.label}</span>
            </button>
        );
    });

    return (
        <div
            aria-label={title}
            className={styles.resourceMenu}
            role="group"
        >
            <header className={panelStyles.header}>
                <DockPanelHeading illustration={kind}>{title}</DockPanelHeading>
            </header>
            <div className={styles.resourceMenuActions}>{actions}</div>
        </div>
    );
};

EditorResourceMenu.propTypes = {
    kind: PropTypes.oneOf(['costume', 'sprite', 'backdrop', 'sound']).isRequired,
    onSelect: PropTypes.func.isRequired
};

export default EditorResourceMenu;
