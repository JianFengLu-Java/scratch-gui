import PropTypes from 'prop-types';
import React from 'react';
import {PuzzleIcon} from 'lucide-react';

import {MenuItem, MenuSection} from '../menu/menu.jsx';
import TWDesktopSettings from './tw-desktop-settings.jsx';

const EditorPreferences = ({onClickAddonSettings, onClickDesktopSettings}) => {
    if (!onClickAddonSettings && !onClickDesktopSettings) return null;
    return (
        <MenuSection>
            {onClickAddonSettings && (
                <MenuItem icon={PuzzleIcon} onClick={onClickAddonSettings}>插件设置</MenuItem>
            )}
            {onClickDesktopSettings && <TWDesktopSettings onClick={onClickDesktopSettings} />}
        </MenuSection>
    );
};

EditorPreferences.propTypes = {
    onClickAddonSettings: PropTypes.func,
    onClickDesktopSettings: PropTypes.func
};
export default EditorPreferences;
