import React from 'react';
import PropTypes from 'prop-types';
import {CloudIcon} from 'lucide-react';

import {PLANET_AUTOSAVE_REQUEST_EVENT} from '../../lib/planet-cloud-autosave';
import {isPlanetProjectRoute} from '../../lib/planet-project-loader';

import styles from './menu-bar.css';

const labels = {
    conflict: '云端有更新，点击重新加载',
    error: '云端保存失败，点击重试',
    pending: '等待保存',
    saved: '已保存到云端',
    saving: '正在保存…'
};

const handleSaveClick = event => {
    const {state} = event.currentTarget.dataset;
    if (state === 'conflict') window.location.reload();
    else if (state === 'error' || state === 'pending') {
        window.dispatchEvent(new CustomEvent(PLANET_AUTOSAVE_REQUEST_EVENT));
    }
};

const PlanetAutosaveStatus = ({save}) => {
    if (!isPlanetProjectRoute()) return null;
    const {status, message} = save || {};
    const label = labels[status] || '云端作品';
    const interactive = ['conflict', 'error', 'pending'].includes(status);
    return (
        <button
            aria-busy={status === 'saving'}
            aria-label={message ? `${label}：${message}` : label}
            className={styles.commandButton}
            data-state={status}
            disabled={!interactive}
            title={message || label}
            type="button"
            onClick={handleSaveClick}
        >
            <CloudIcon aria-hidden="true" />
            <span id="planet-cloud-save-label">{label}</span>
            <span
                aria-hidden="true"
                className={styles.statusDot}
            />
        </button>
    );
};
PlanetAutosaveStatus.propTypes = {save: PropTypes.shape({status: PropTypes.string, message: PropTypes.string})};

export default PlanetAutosaveStatus;
