import PropTypes from 'prop-types';
import React from 'react';
import styles from './editor-dock.css';

const cells = [
    'sprite', 'backdrop', 'invite', 'chat',
    'permissions', 'extensions', 'assistant', 'backpack',
    'fullscreen', 'exit-fullscreen', 'more'
];

const individual = {costume: styles.costumeIllustration, sound: styles.soundIllustration, save: styles.saveIllustration};

const DockIllustration = ({name}) => {
    if (Object.prototype.hasOwnProperty.call(individual, name)) {
        return (<span
            aria-hidden="true"
            className={individual[name]}
            data-dock-illustration={name}
        />);
    }
    const cell = cells.indexOf(name);
    return (
        <span
            aria-hidden="true"
            className={styles.illustration}
            data-dock-illustration={name}
            style={{backgroundPosition: `${cell % 4 / 3 * 100}% ${Math.floor(cell / 4) * 50}%`}}
        />
    );
};

DockIllustration.propTypes = {name: PropTypes.oneOf([...cells, ...Object.keys(individual)]).isRequired};

export default DockIllustration;
