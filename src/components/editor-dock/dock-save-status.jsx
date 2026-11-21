import classNames from 'classnames';
import PropTypes from 'prop-types';
import React from 'react';
import {connect} from 'react-redux';

import {getPlanetAutosaveStatus, PLANET_AUTOSAVE_STATUS_EVENT} from '../../lib/planet-cloud-autosave';
import {isPlanetProjectRoute} from '../../lib/planet-project-loader';
import {filterInlineAlerts} from '../../reducers/alerts';
import PlanetAutosaveStatus from '../menu-bar/planet-autosave-status.jsx';
import PlanetCollaborationStatus from '../menu-bar/planet-collaboration-status.jsx';
import TWSaveStatus, {LocalProjectStatus} from '../menu-bar/tw-save-status.jsx';
import DockIllustration from './dock-illustration.jsx';
import DockPanelHeading from './dock-panel-heading.jsx';
import panelStyles from './dock-panel.css';
import styles from './editor-dock.css';

const cloudLabels = {saved: '已保存', saving: '保存中', pending: '待保存', error: '保存失败', conflict: '版本冲突'};
const saveType = PropTypes.shape({status: PropTypes.string, message: PropTypes.string});

export const useDockSaveStatus = enabled => {
    const [save, setSave] = React.useState(() => (enabled ? getPlanetAutosaveStatus() : null));
    React.useEffect(() => {
        if (!enabled) return;
        const update = event => setSave(event.detail);
        window.addEventListener(PLANET_AUTOSAVE_STATUS_EVENT, update);
        setSave(getPlanetAutosaveStatus());
        return () => window.removeEventListener(PLANET_AUTOSAVE_STATUS_EVENT, update);
    }, [enabled]);
    return save;
};

const SaveButton = ({localLabel, open, save, onClick}) => {
    const cloud = isPlanetProjectRoute();
    const state = cloud && save ? save.status : null;
    const label = cloud ? cloudLabels[state] || '保存' : localLabel;
    return (
        <button
            aria-controls="editor-dock-save-panel"
            aria-expanded={open}
            aria-label={`保存状态，${label}`}
            className={classNames(styles.item, styles.saveButton, {[styles.active]: open})}
            data-dock-item
            data-dock-tool="save"
            data-state={state}
            title={`保存状态 · ${label}`}
            type="button"
            onClick={onClick}
        >
            <DockIllustration name="save" />
            <span
                aria-live="polite"
                className={styles.label}
            >{label}</span>
        </button>
    );
};
SaveButton.propTypes = {localLabel: PropTypes.string, open: PropTypes.bool, save: saveType, onClick: PropTypes.func};
export const DockSaveButton = connect(({scratchGui: {alerts, projectChanged, tw}}) => ({
    localLabel: filterInlineAlerts(alerts.alertsList).some(alert => alert.iconSpinner) ? '保存中' :
        projectChanged ? '未保存' : tw.fileHandle ? '已保存' : '本地作品'
}))(SaveButton);

export const DockSavePanel = ({open, save, showSaveFilePicker}) => (
    <section
        aria-label="保存状态"
        className={styles.savePanel}
        hidden={!open}
        id="editor-dock-save-panel"
        tabIndex={-1}
    >
        <header className={panelStyles.header}>
            <DockPanelHeading illustration="save">{'保存状态'}</DockPanelHeading>
        </header>
        <div className={styles.saveActions}>
            <PlanetAutosaveStatus save={save} />
            <LocalProjectStatus />
            <TWSaveStatus showSaveFilePicker={showSaveFilePicker} />
            <PlanetCollaborationStatus />
        </div>
    </section>
);
DockSavePanel.propTypes = {open: PropTypes.bool, save: saveType, showSaveFilePicker: PropTypes.func};
