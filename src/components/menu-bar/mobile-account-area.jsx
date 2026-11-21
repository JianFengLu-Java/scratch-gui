import React from 'react';
import PropTypes from 'prop-types';
import {createPortal} from 'react-dom';
import {PLANET_EDITOR_ACCOUNT_SLOT_EVENT} from '../../lib/editor-dock-events';

// Move one portal host between the rail and the Dock so status subscriptions survive a resize.
const MobileAccountArea = ({children, preferDock}) => {
    const anchor = React.useRef(null);
    const [host] = React.useState(() => {
        const element = document.createElement('div');
        element.style.display = 'contents';
        return element;
    });
    React.useLayoutEffect(() => {
        const update = () => {
            const dock = (preferDock || window.matchMedia('(max-width: 1023px)').matches) &&
                document.querySelector('[data-editor-account-slot]');
            const destination = dock || anchor.current;
            if (host.parentNode !== destination) destination.appendChild(host);
        };
        update();
        window.addEventListener('resize', update);
        window.addEventListener(PLANET_EDITOR_ACCOUNT_SLOT_EVENT, update);
        return () => {
            window.removeEventListener('resize', update);
            window.removeEventListener(PLANET_EDITOR_ACCOUNT_SLOT_EVENT, update);
            host.remove();
        };
    }, [host, preferDock]);
    return (
        <React.Fragment>
            <div ref={anchor} style={{display: 'contents'}} />
            {createPortal(children, host)}
        </React.Fragment>
    );
};
MobileAccountArea.propTypes = {children: PropTypes.node, preferDock: PropTypes.bool};
export default MobileAccountArea;
