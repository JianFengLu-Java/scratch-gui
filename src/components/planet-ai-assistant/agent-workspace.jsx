import React from 'react';
import PropTypes from 'prop-types';
import styles from './planet-ai-assistant.css';

let loading;
const loadUi = () => {
    if (window.PlanetAgentUi) return Promise.resolve(window.PlanetAgentUi);
    if (!loading) loading = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '/create/agent-ui.js';
        script.onload = () => {
            if (window.PlanetAgentUi && typeof window.PlanetAgentUi.mount === 'function') resolve(window.PlanetAgentUi);
            else script.onerror();
        };
        script.onerror = () => {
            loading = null;
            script.remove();
            reject(new Error('助手界面加载失败，请重新打开'));
        };
        document.head.appendChild(script);
    });
    return loading;
};

// The beUI workspace owns its React 19 root; Scratch retains the VM and conversation lifecycle.
const AgentWorkspace = ({workspace}) => {
    const host = React.useRef(null);
    const ui = React.useRef(null);
    const latest = React.useRef(workspace);
    const [error, setError] = React.useState(null);
    latest.current = workspace;
    React.useEffect(() => {
        let mounted = true;
        loadUi().then(runtime => {
            if (mounted) ui.current = runtime.mount(host.current, latest.current);
        }).catch(reason => { if (mounted) setError(reason.message); });
        return () => {
            mounted = false;
            if (ui.current) ui.current.unmount();
            ui.current = null;
        };
    }, []);
    React.useLayoutEffect(() => { if (ui.current) ui.current.update(workspace); }, [workspace]);
    return <div className={styles.workspace} ref={host}>{error && <span role="alert">{error}</span>}</div>;
};
AgentWorkspace.propTypes = {workspace: PropTypes.object.isRequired};
export default AgentWorkspace;
