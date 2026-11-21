import PropTypes from 'prop-types';
import React from 'react';
import {loadPlanetMessageUi} from '../../lib/planet-message-ui';
import {
    clearPlanetSession, readPlanetEnvelope, refreshPlanetSession, resolvePlanetAssetUrl
} from '../../lib/planet-session';
import PlanetMessageText from './planet-message-text.jsx';
import styles from './planet-project-chat.css';

class PlanetBubbleMessage extends React.Component {
    constructor (props) {
        super(props);
        this.host = React.createRef();
        this.state = {ready: false};
        this.loadAppearances = this.loadAppearances.bind(this);
    }
    componentDidMount () {
        this.mounted = true;
        loadPlanetMessageUi().then(runtime => {
            if (!this.mounted || !(runtime.messageUiVersion >= 7) ||
                typeof runtime.mountBubbleMessage !== 'function') return;
            this.appearance = runtime.mountBubbleMessage(this.host.current, this.runtimeProps());
            this.setState({ready: true});
        })
            .catch(() => { /* Keep selectable default text when the optional runtime is unavailable. */ });
    }
    componentDidUpdate (previous) {
        if (previous.message !== this.props.message || previous.own !== this.props.own) {
            if (this.appearance) this.appearance.update(this.runtimeProps());
        }
    }
    componentWillUnmount () {
        this.mounted = false;
        if (this.appearance) this.appearance.unmount();
    }
    async loadAppearances (userIds, signal) {
        const params = new URLSearchParams({userIds: userIds.join(','), projectId: this.props.projectId});
        const request = async retry => {
            const session = await refreshPlanetSession();
            const response = await fetch(`/backend-api/bubble-appearances?${params}`, {
                signal, credentials: 'include', headers: {Authorization: `Bearer ${session.accessToken}`}
            });
            if (response.status === 401 && retry) {
                clearPlanetSession();
                return request(false);
            }
            return readPlanetEnvelope(response);
        };
        const appearances = await request(true);
        return appearances.map(appearance => ({
            ...appearance,
            template: appearance.template ? {...appearance.template,
                thumbnailUrl: appearance.template.thumbnailUrl ?
                    resolvePlanetAssetUrl(appearance.template.thumbnailUrl) : appearance.template.thumbnailUrl} : null,
            assets: appearance.assets.map(asset => ({...asset, previewUrl: resolvePlanetAssetUrl(asset.previewUrl)}))
        }));
    }
    runtimeProps () {
        return {
            projectId: this.props.projectId,
            viewerId: this.props.viewerId,
            userId: String(this.props.message.userId),
            message: this.props.message.content || '',
            side: this.props.own ? 'self' : 'other',
            loadAppearances: this.loadAppearances};
    }
    render () {
        return (
            <div data-slot="bubble">
                <div
                    ref={this.host}
                    style={{display: 'flex'}}
                />
                {!this.state.ready && (
                    <div className={`${styles.bubble} ${this.props.own ? styles.bubbleDefault : styles.bubbleOutline}`}>
                        <div className={styles.bubbleContent}>
                            <PlanetMessageText content={this.props.message.content} />
                        </div>
                    </div>
                )}
            </div>
        );
    }
}

PlanetBubbleMessage.propTypes = {
    projectId: PropTypes.string.isRequired,
    viewerId: PropTypes.string.isRequired,
    own: PropTypes.bool.isRequired,
    message: PropTypes.shape({
        userId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
        content: PropTypes.string
    }).isRequired
};

export default PlanetBubbleMessage;
