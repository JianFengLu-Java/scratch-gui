import PropTypes from 'prop-types';
import React from 'react';

import DockIllustration from './dock-illustration.jsx';
import styles from './dock-panel.css';

const DockPanelHeading = ({children, id, illustration}) => (
    <h2 className={styles.heading} id={id}>
        {illustration && <DockIllustration name={illustration} />}
        <span>{children}</span>
    </h2>
);

DockPanelHeading.propTypes = {
    children: PropTypes.node.isRequired,
    id: PropTypes.string,
    illustration: PropTypes.string
};

export default DockPanelHeading;
