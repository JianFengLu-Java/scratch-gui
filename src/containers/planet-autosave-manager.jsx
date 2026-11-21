import PropTypes from 'prop-types';
import React from 'react';
import {connect} from 'react-redux';
import VM from 'scratch-vm';

import {
    emitPlanetAutosaveStatus,
    openPlanetWriteSession,
    PLANET_AUTOSAVE_REQUEST_EVENT,
    savePlanetCloudAutosave
} from '../lib/planet-cloud-autosave';
import {isPlanetProjectRoute} from '../lib/planet-project-loader';
import {capturePlanetStageCover} from '../lib/planet-stage-cover';
import {PLANET_COLLABORATION_REMOTE_APPLIED_EVENT} from '../lib/planet-collaboration';
import {refreshPlanetSession} from '../lib/planet-session';
import {getIsShowingProject} from '../reducers/project-state';
import {setProjectUnchanged} from '../reducers/project-changed';

const DEBOUNCE_MS = 20000;
const DEBOUNCE_JITTER_MS = 5000;
const MAX_WAIT_MS = 60000;
const RETRY_MS = 15000;

class PlanetAutosaveManager extends React.Component {
    constructor (props) {
        super(props);
        this.changeRevision = 0;
        this.savedRevision = 0;
        this.saving = false;
        this.saveQueuedForce = false;
        this.generation = 0;
        this.mounted = false;
        this.handleProjectChanged = this.handleProjectChanged.bind(this);
        this.handleRemoteProjectApplied = this.handleRemoteProjectApplied.bind(this);
        this.handleSaveRequest = this.handleSaveRequest.bind(this);
        this.handleVisibilityChange = this.handleVisibilityChange.bind(this);
        this.queueDebouncedSave = this.queueDebouncedSave.bind(this);
        this.save = this.save.bind(this);
    }
    componentDidMount () {
        this.mounted = true;
        this.props.vm.on('PROJECT_CHANGED', this.handleProjectChanged);
        window.addEventListener(PLANET_AUTOSAVE_REQUEST_EVENT, this.handleSaveRequest);
        window.addEventListener(PLANET_COLLABORATION_REMOTE_APPLIED_EVENT,
            this.handleRemoteProjectApplied);
        document.addEventListener('visibilitychange', this.handleVisibilityChange);
        if (this.active()) {
            this.applyProjectPreset();
            emitPlanetAutosaveStatus({status: 'saved'});
        }
    }
    componentDidUpdate (prevProps) {
        if (String(prevProps.projectId) !== String(this.props.projectId)) this.reset();
        if (this.active() && !prevProps.isShowingProject) {
            this.applyProjectPreset();
            emitPlanetAutosaveStatus({status: 'saved'});
        }
    }
    componentWillUnmount () {
        this.generation++;
        this.mounted = false;
        this.clearTimers();
        this.props.vm.off('PROJECT_CHANGED', this.handleProjectChanged);
        window.removeEventListener(PLANET_AUTOSAVE_REQUEST_EVENT, this.handleSaveRequest);
        window.removeEventListener(PLANET_COLLABORATION_REMOTE_APPLIED_EVENT,
            this.handleRemoteProjectApplied);
        document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    active () {
        return isPlanetProjectRoute() && this.props.isShowingProject && this.props.projectId &&
            String(this.props.projectId) !== '0';
    }
    reset () {
        this.generation++;
        this.saveQueued = false;
        this.clearTimers();
        this.presetApplied = false;
        this.changeRevision = 0;
        this.savedRevision = 0;
        this.editorSession = null;
        this.saving = false;
        this.saveQueuedForce = false;
    }
    clearTimers () {
        clearTimeout(this.debounceTimer);
        clearTimeout(this.maxWaitTimer);
        clearTimeout(this.retryTimer);
        this.debounceTimer = null;
        this.maxWaitTimer = null;
        this.retryTimer = null;
    }
    handleProjectChanged () {
        if (!this.active()) return;
        this.changeRevision += 1;
        emitPlanetAutosaveStatus({status: 'pending'});
        clearTimeout(this.debounceTimer);
        this.queueDebouncedSave();
        if (!this.maxWaitTimer) this.maxWaitTimer = setTimeout(this.save, MAX_WAIT_MS);
    }
    handleRemoteProjectApplied () {
        this.savedRevision = this.changeRevision;
        this.props.onProjectUnchanged();
        emitPlanetAutosaveStatus({status: 'saved'});
    }
    applyProjectPreset () {
        if (this.presetApplied) return;
        this.presetApplied = true;
        const url = new URL(location.href);
        const preset = url.searchParams.get('preset');
        const dimensions = {
            wide: [640, 360],
            portrait: [360, 640]
        }[preset];
        if (!dimensions) return;
        url.searchParams.delete('preset');
        history.replaceState(history.state, '', url);
        if (
            this.props.vm.runtime.stageWidth === dimensions[0] &&
            this.props.vm.runtime.stageHeight === dimensions[1]
        ) return;
        this.props.vm.setStageSize(dimensions[0], dimensions[1]);
        this.props.vm.storeProjectOptions();
    }
    queueDebouncedSave () {
        const delay = DEBOUNCE_MS + Math.floor(Math.random() * DEBOUNCE_JITTER_MS);
        this.debounceTimer = setTimeout(this.save, delay);
    }
    handleSaveRequest () {
        if (this.active()) this.save(true);
    }
    handleVisibilityChange () {
        if (document.visibilityState === 'hidden' && this.active()) this.save();
    }
    async writeSessionToken (projectId) {
        const expiresAt = this.editorSession && Date.parse(this.editorSession.expiresAt);
        if (this.editorSession && expiresAt > Date.now() + 30000) {
            return this.editorSession.sessionToken;
        }
        const session = await refreshPlanetSession();
        const editorSession = await openPlanetWriteSession(session, projectId);
        if (projectId === this.props.projectId) this.editorSession = editorSession;
        return editorSession.sessionToken;
    }
    async save (force = false) {
        if (!this.active() || (!force && this.changeRevision <= this.savedRevision)) return;
        if (this.saving) {
            this.saveQueued = true;
            this.saveQueuedForce = this.saveQueuedForce || force;
            return;
        }
        clearTimeout(this.debounceTimer);
        clearTimeout(this.maxWaitTimer);
        this.debounceTimer = null;
        this.maxWaitTimer = null;
        this.saving = true;
        const generation = this.generation;
        const capturedRevision = this.changeRevision;
        emitPlanetAutosaveStatus({status: 'saving'});
        try {
            const projectId = this.props.projectId;
            const files = this.props.vm.saveProjectSb3DontZip();
            await savePlanetCloudAutosave({
                projectId,
                files,
                getEditorSessionToken: () => {
                    if (generation !== this.generation) throw new Error('项目已切换');
                    return this.writeSessionToken(projectId);
                },
                captureCover: () => capturePlanetStageCover(this.props.vm, `project-${projectId}`, {compress: true})
            });
            if (generation !== this.generation) return;
            this.savedRevision = capturedRevision;
            if (this.mounted && this.changeRevision === capturedRevision) {
                this.props.onProjectUnchanged();
            }
            emitPlanetAutosaveStatus({status: 'saved', savedAt: new Date().toISOString()});
        } catch (error) {
            if (generation !== this.generation) return;
            if (error.status === 401) this.editorSession = null;
            emitPlanetAutosaveStatus({
                status: error.autosaveConflict ? 'conflict' : 'error',
                message: error.message
            });
            if (!error.autosaveConflict) {
                this.retryTimer = setTimeout(() => this.save(force), RETRY_MS);
            }
        } finally {
            if (generation === this.generation) this.finishSave(capturedRevision);
        }
    }
    finishSave (capturedRevision) {
        this.saving = false;
        if (this.saveQueuedForce) {
            this.saveQueued = false;
            this.saveQueuedForce = false;
            this.save(true);
        } else if (this.saveQueued || this.changeRevision > capturedRevision) {
            this.saveQueued = false;
            clearTimeout(this.debounceTimer);
            this.queueDebouncedSave();
        }
    }
    render () {
        return null;
    }
}

PlanetAutosaveManager.propTypes = {
    isShowingProject: PropTypes.bool,
    onProjectUnchanged: PropTypes.func.isRequired,
    projectId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    vm: PropTypes.instanceOf(VM).isRequired
};

const mapStateToProps = state => ({
    isShowingProject: getIsShowingProject(state.scratchGui.projectState.loadingState)
});

const mapDispatchToProps = dispatch => ({
    onProjectUnchanged: () => dispatch(setProjectUnchanged())
});

export default connect(mapStateToProps, mapDispatchToProps)(PlanetAutosaveManager);
