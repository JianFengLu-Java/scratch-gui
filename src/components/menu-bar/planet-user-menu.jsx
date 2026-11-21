import classNames from 'classnames';
import React from 'react';
import PropTypes from 'prop-types';
import {ChevronDownIcon, UserRoundIcon} from 'lucide-react';

import {
    readPlanetEnvelope,
    refreshPlanetSession,
    resolvePlanetAssetUrl
} from '../../lib/planet-session';

import {PLANET_EDITOR_ACCOUNT_OPEN_EVENT} from '../../lib/editor-dock-events';
import {getPlanetCollaborationPresence, PLANET_COLLABORATION_PRESENCE_EVENT} from '../../lib/planet-collaboration';
import PlanetUserAvatar from '../editor-dock/planet-user-avatar.jsx';
import styles from './planet-user-menu.css';

const PROFILE_ENDPOINT = '/backend-api/users/me';

const MAX_AVATARS = 3;

const onlineMembers = presence => {
    if (!presence) return [];
    const members = new Map();
    for (const member of presence.participants) {
        if (member.userId == null) continue;
        const id = String(member.userId);
        if (!members.has(id) || member.sessionId === presence.sessionId) members.set(id, member);
    }
    return [...members.values()].sort((left, right) =>
        Number(right.sessionId === presence.sessionId) - Number(left.sessionId === presence.sessionId) ||
        String(left.userId).localeCompare(String(right.userId)));
};

class PlanetUserMenu extends React.Component {
    constructor (props) {
        super(props);
        this.state = {
            avatarFailed: false,
            presence: null,
            profile: null,
            status: props.loadAccount ? 'loading' : 'guest'
        };
        this.handleAvatarError = this.handleAvatarError.bind(this);
        this.handleOutsidePointer = this.handleOutsidePointer.bind(this);
        this.handleKeyDown = this.handleKeyDown.bind(this);
        this.handleSelect = this.handleSelect.bind(this);
        this.handlePresence = this.handlePresence.bind(this);
        this.menuRef = React.createRef();
        this.panelRef = React.createRef();
    }
    componentDidMount () {
        this.abortController = new AbortController();
        window.addEventListener(PLANET_COLLABORATION_PRESENCE_EVENT, this.handlePresence);
        this.handlePresence();
        if (this.props.loadAccount) this.loadProfile();
        document.addEventListener('pointerdown', this.handleOutsidePointer);
        document.addEventListener('focusin', this.handleOutsidePointer);
    }
    componentDidUpdate (previous) {
        if (previous.projectId !== this.props.projectId || previous.loadAccount !== this.props.loadAccount) {
            this.handlePresence();
        }
        if (this.props.open && !previous.open) {
            if (this.menuRef.current.closest('[data-editor-account-slot]')) {
                window.dispatchEvent(new CustomEvent(PLANET_EDITOR_ACCOUNT_OPEN_EVENT));
            }
            const panel = this.panelRef.current;
            panel.scrollTop = 0;
            if (this.openedWithKeyboard) {
                this.openedWithKeyboard = false;
                const first = panel.querySelector('button:not(:disabled), a[href]');
                if (first) first.focus();
            }
        }
    }
    componentWillUnmount () {
        this.abortController.abort();
        window.removeEventListener(PLANET_COLLABORATION_PRESENCE_EVENT, this.handlePresence);
        document.removeEventListener('pointerdown', this.handleOutsidePointer);
        document.removeEventListener('focusin', this.handleOutsidePointer);
    }
    handlePresence () {
        this.setState({presence: this.props.loadAccount ? getPlanetCollaborationPresence(this.props.projectId) : null});
    }
    async loadProfile () {
        try {
            const session = await refreshPlanetSession();
            if (this.abortController.signal.aborted) return;
            const profile = await fetch(PROFILE_ENDPOINT, {
                method: 'GET',
                credentials: 'include',
                headers: {
                    Accept: 'application/json',
                    Authorization: `${session.tokenType || 'Bearer'} ${session.accessToken}`
                },
                signal: this.abortController.signal
            }).then(readPlanetEnvelope);
            this.setState({
                profile: {
                    ...profile,
                    avatarUrl: resolvePlanetAssetUrl(profile.avatarUrl)
                },
                status: 'ready'
            });
        } catch (error) {
            if (this.abortController.signal.aborted) return;
            this.setState({status: [401, 403].includes(error.status) ? 'signedOut' : 'error'});
        }
    }
    handleAvatarError () {
        this.setState({avatarFailed: true});
    }
    handleOutsidePointer (event) {
        if (this.props.open && !this.menuRef.current.contains(event.target)) this.props.onClose();
    }
    handleKeyDown (event) {
        if (event.key === 'ArrowDown' && event.target === this.props.triggerRef.current && !this.props.open) {
            event.preventDefault();
            this.openedWithKeyboard = true;
            this.props.onOpen();
        } else if (event.key === 'Escape' && this.props.open) {
            event.preventDefault();
            event.stopPropagation();
            this.props.triggerRef.current.focus();
            this.props.onClose();
        }
    }
    handleSelect (event) {
        // Keep disclosures open while browsing. A leaf command can open its own dialog.
        const action = event.target.closest('button, a, [role="menuitem"]');
        if (!action || !event.currentTarget.contains(action) || action.hasAttribute('aria-expanded') ||
            action.querySelector(':scope > [data-submenu]')) return;
        if (event.currentTarget.contains(document.activeElement)) this.props.triggerRef.current.focus();
        this.props.onClose();
    }
    renderProfileDetails () {
        const {profile} = this.state;
        const region = [profile.province, profile.city].filter(Boolean).join(' · ');
        return (
            <div className={styles.profile}>
                <div className={styles.profileHeader}>
                    <span
                        aria-hidden="true"
                        className={styles.largeAvatar}
                    >
                        {(profile.nickname || '').trim().charAt(0) || '星'}
                        {profile.avatarUrl && !this.state.avatarFailed ? (
                            <img
                                alt=""
                                height="48"
                                src={profile.avatarUrl}
                                width="48"
                                onError={this.handleAvatarError}
                            />
                        ) : null}
                    </span>
                    <span className={styles.profileIdentity}>
                        <strong
                            className={classNames({[styles.memberName]: profile.member})}
                            title={profile.nickname}
                        >
                            {profile.nickname}
                        </strong>
                        {profile.uid && <span>{`UID ${profile.uid}`}</span>}
                    </span>
                </div>
                {(profile.school || region) && <dl className={styles.details}>
                    {profile.school ? (
                        <div>
                            <dt>{'学校'}</dt>
                            <dd title={profile.school}>{profile.school}</dd>
                        </div>
                    ) : null}
                    {region ? (
                        <div>
                            <dt>{'地区'}</dt>
                            <dd title={region}>{region}</dd>
                        </div>
                    ) : null}
                </dl>}
            </div>
        );
    }
    render () {
        const {profile, status} = this.state;
        const {children, open, triggerRef, onOpen, onClose} = this.props;
        const name = profile && (profile.nickname || '').trim();
        const members = onlineMembers(this.state.presence);
        const menuLabel = members.length ? `账户菜单，${members.length} 人在线` : name ? `${name}，账户菜单` : '账户菜单';
        return (
            <div className={styles.userMenu} ref={this.menuRef} onKeyDown={this.handleKeyDown}>
                <button
                    aria-controls="planet-account-menu"
                    aria-expanded={open}
                    aria-haspopup="dialog"
                    aria-label={menuLabel}
                    className={styles.trigger}
                    ref={triggerRef}
                    title={menuLabel}
                    type="button"
                    onClick={event => {
                        this.openedWithKeyboard = !open && event.detail === 0;
                        if (open) onClose();
                        else onOpen();
                    }}
                >
                    {members.length > 0 ? (
                        <span aria-hidden="true" className={styles.avatarGroup}>
                            {members.slice(0, MAX_AVATARS).map(member => (
                                <PlanetUserAvatar className={styles.onlineAvatar} key={member.userId} member={member} />
                            ))}
                            {members.length > MAX_AVATARS &&
                                <span className={styles.overflowCount}>{`+${members.length - MAX_AVATARS}`}</span>}
                        </span>
                    ) : <span aria-hidden="true" className={styles.avatar}>
                        {name ? name.charAt(0) : <UserRoundIcon size={15} />}
                        {profile && profile.avatarUrl && !this.state.avatarFailed && (
                            <img alt="" src={profile.avatarUrl} onError={this.handleAvatarError} />
                        )}
                    </span>}
                    <ChevronDownIcon aria-hidden="true" className={styles.caret} />
                </button>
                <div
                    aria-label="账户菜单"
                    className={styles.popover}
                    hidden={!open}
                    id="planet-account-menu"
                    ref={this.panelRef}
                    role="dialog"
                    onClick={this.handleSelect}
                >
                    {profile && this.renderProfileDetails()}
                    {members.length > 0 && <section className={styles.onlineMembers} aria-label="在线成员">
                        <h3>{`在线成员 · ${members.length}`}</h3>
                        <ul>{members.map(member => (
                            <li key={member.userId}>
                                <PlanetUserAvatar member={member} />
                                <span>{member.nickname || '用户'}</span>
                                {member.sessionId === this.state.presence.sessionId && <small>我</small>}
                            </li>
                        ))}</ul>
                    </section>}
                    {(status === 'signedOut' || status === 'error') &&
                        <a className={styles.loginLink} href="/">返回首页登录</a>}
                    {children}
                </div>
            </div>
        );
    }
}

PlanetUserMenu.propTypes = {
    children: PropTypes.node,
    loadAccount: PropTypes.bool,
    projectId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    open: PropTypes.bool,
    triggerRef: PropTypes.shape({current: PropTypes.any}).isRequired,
    onClose: PropTypes.func.isRequired,
    onOpen: PropTypes.func.isRequired
};

export default PlanetUserMenu;
