import PropTypes from 'prop-types';
import React from 'react';
import {connect} from 'react-redux';

import {GUI_DARK, GUI_LIGHT, Theme} from '../../lib/themes/index.js';
import {setTheme} from '../../reducers/theme.js';
import {persistTheme} from '../../lib/themes/themePersistance.js';
import styles from './menu-bar.css';

const GuiThemeToggle = ({onChangeTheme, theme}) => {
    const dark = theme.gui === GUI_DARK;
    const label = dark ? '切换为亮色主题' : '切换为暗色主题';
    const toggle = React.useCallback(() => onChangeTheme(theme.set('gui', dark ? GUI_LIGHT : GUI_DARK)),
        [dark, onChangeTheme, theme]);
    return (
        <button
            aria-label={label}
            data-guide-target="theme"
            data-menu-icon={dark ? 'sun' : 'moon'}
            className={styles.railAction}
            title={label}
            type="button"
            onClick={toggle}
        >
            <span>{dark ? '亮色' : '暗色'}</span>
        </button>
    );
};

GuiThemeToggle.propTypes = {
    onChangeTheme: PropTypes.func,
    theme: PropTypes.instanceOf(Theme)
};

const mapStateToProps = state => ({
    theme: state.scratchGui.theme.theme
});

const mapDispatchToProps = dispatch => ({
    onChangeTheme: theme => {
        dispatch(setTheme(theme));
        persistTheme(theme);
    }
});

export default connect(
    mapStateToProps,
    mapDispatchToProps
)(GuiThemeToggle);
