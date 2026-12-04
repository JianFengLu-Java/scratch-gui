const assignmentEntry = new URLSearchParams(location.search).get('assignment') === '1';
import classNames from 'classnames';
import omit from 'lodash.omit';
import PropTypes from 'prop-types';
import React from 'react';
import {createPortal} from 'react-dom';
import {FormattedMessage, injectIntl, intlShape} from 'react-intl';
import {connect} from 'react-redux';
import MediaQuery from 'react-responsive';
import {Tab, Tabs, TabList, TabPanel} from 'react-tabs';
import tabStyles from 'react-tabs/style/react-tabs.css';
import VM from 'scratch-vm';

import Blocks from '../../containers/blocks.jsx';
import CostumeTab from '../../containers/costume-tab.jsx';
import TargetPane from '../../containers/target-pane.jsx';
import SoundTab from '../../containers/sound-tab.jsx';
import StageWrapper from '../../containers/stage-wrapper.jsx';
import Loader from '../loader/loader.jsx';
import Box from '../box/box.jsx';
import MenuBar from '../menu-bar/menu-bar.jsx';
import CostumeLibrary from '../../containers/costume-library.jsx';
import BackdropLibrary from '../../containers/backdrop-library.jsx';
import Watermark from '../../containers/watermark.jsx';

import Backpack from '../../containers/backpack.jsx';
import BrowserModal from '../browser-modal/browser-modal.jsx';
import TipsLibrary from '../../containers/tips-library.jsx';
import Cards from '../../containers/cards.jsx';
import Alerts from '../../containers/alerts.jsx';
import DragLayer from '../../containers/drag-layer.jsx';
import ConnectionModal from '../../containers/connection-modal.jsx';
import TelemetryModal from '../telemetry-modal/telemetry-modal.jsx';
import TWUsernameModal from '../../containers/tw-username-modal.jsx';
import TWSettingsModal from '../../containers/tw-settings-modal.jsx';
import TWSecurityManager from '../../containers/tw-security-manager.jsx';
import TWCustomExtensionModal from '../../containers/tw-custom-extension-modal.jsx';
import TWRestorePointManager from '../../containers/tw-restore-point-manager.jsx';
import TWFontsModal from '../../containers/tw-fonts-modal.jsx';
import TWUnknownPlatformModal from '../../containers/tw-unknown-platform-modal.jsx';
import TWInvalidProjectModal from '../../containers/tw-invalid-project-modal.jsx';
import PlanetAiAssistant from '../planet-ai-assistant/planet-ai-assistant.jsx';
import PlanetProjectChat from '../menu-bar/planet-project-chat.jsx';
import EditorBrand from './editor-brand.jsx';
import MorphingTabSurface from './morphing-tab-surface.jsx';
import {StageDivider, useStageSplit} from './stage-divider.jsx';
import codeTabIcon from './tab-code.png';
import costumesTabIcon from './tab-costumes.png';
import soundsTabIcon from './tab-sounds.png';
import EditorDock from '../editor-dock/editor-dock.jsx';
import PlanetCollaborationInvite from '../editor-dock/planet-collaboration-invite.jsx';
import PlanetCollaborationPermissions from '../editor-dock/planet-collaboration-permissions.jsx';

import {
    STAGE_DISPLAY_SIZES, STAGE_SIZE_MODES, FIXED_WIDTH, UNCONSTRAINED_NON_STAGE_WIDTH
} from '../../lib/layout-constants';
import {getMinWidth, getStageDimensions, resolveStageSize} from '../../lib/screen-utils';
import {setStageDisplayWidth} from '../../reducers/stage-size';
import lockMobileEditorViewport from '../../lib/mobile-editor-viewport';
import {Theme} from '../../lib/themes';
import {isExtensionPreview} from '../../lib/planet-extension-preview-mode';

import {isRendererSupported, isBrowserSupported} from '../../lib/tw-environment-support-prober';

import styles from './gui.css';

const getFullscreenBackgroundColor = () => {
    const params = new URLSearchParams(location.search);
    if (params.has('fullscreen-background')) {
        return params.get('fullscreen-background');
    }
    if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
        return '#111';
    }
    return 'white';
};

const fullscreenBackgroundColor = getFullscreenBackgroundColor();

const GUIComponent = props => {
    React.useLayoutEffect(() => {
        if (!props.isPlayerOnly && !props.children) return lockMobileEditorViewport();
        return () => {};
    }, [props.isPlayerOnly, props.children]);
    const [mobileLayout, setMobileLayout] = React.useState(() =>
        window.matchMedia('(max-width: 1023px)').matches
    );
    const [selectedMobilePanel, setMobilePanel] = React.useState('blocks');
    const [guideView, setGuideView] = React.useState(null);
    const guideShowsWorkspace = guideView === 'blocks' || guideView === 'scene';
    const mobilePanel = guideShowsWorkspace ? guideView : selectedMobilePanel;
    const splitEnabled = !mobileLayout && !props.isFullScreen && !props.isPlayerOnly && !props.children;
    const {setLayout, maxWidth, canvasBounds} = useStageSplit(splitEnabled, props.stageDisplayWidth);
    const [previewSize, setPreviewSize] = React.useState(null);
    const [stagePreviewHost, setStagePreviewHost] = React.useState(null);
    const [mobilePreviewHost, setMobilePreviewHost] = React.useState(null);
    const [stageTargetsHost, setStageTargetsHost] = React.useState(null);
    const [mobileTargetsHost, setMobileTargetsHost] = React.useState(null);
    const [previewMount] = React.useState(() => {
        const node = document.createElement('div');
        node.className = styles.stagePreview;
        return node;
    });
    const [targetsMount] = React.useState(() => {
        const node = document.createElement('div');
        node.className = styles.targetWrapper;
        return node;
    });
    const previewInLibrary = mobileLayout && !props.isFullScreen;
    React.useLayoutEffect(() => {
        const host = previewInLibrary ? mobilePreviewHost : stagePreviewHost;
        // Move a stable portal container, retaining the stage canvas and its
        // listeners when opening fullscreen or changing the responsive layout.
        if (host) host.appendChild(previewMount);
        return () => {
            if (previewMount.parentNode) previewMount.parentNode.removeChild(previewMount);
        };
    }, [previewInLibrary, mobilePreviewHost, stagePreviewHost, previewMount]);
    React.useLayoutEffect(() => {
        const host = previewInLibrary ? mobileTargetsHost : stageTargetsHost;
        if (host) host.appendChild(targetsMount);
        return () => {
            if (targetsMount.parentNode) targetsMount.parentNode.removeChild(targetsMount);
        };
    }, [previewInLibrary, mobileTargetsHost, stageTargetsHost, targetsMount]);
    React.useLayoutEffect(() => {
        if (mobileTargetsHost) mobileTargetsHost.parentElement.scrollTop = 0;
    }, [mobilePanel, mobileTargetsHost]);
    React.useLayoutEffect(() => {
        if (!previewInLibrary || !mobilePreviewHost) return () => {};
        const preview = mobilePreviewHost.parentElement;
        const measure = () => {
            if (mobilePanel !== 'scene') return;
            const canvasArea = mobilePreviewHost.querySelector('[data-stage-canvas-area]');
            const width = canvasArea ? canvasArea.clientWidth : 0;
            if (width <= 0) return;
            const controlsHeight = 0;
            const height = canvasArea.clientHeight;
            if (height <= 0) return;
            setPreviewSize(previous => (previous && previous.width === width && previous.height === height &&
                previous.controlsHeight === controlsHeight ? previous : {width, height, controlsHeight}));
        };
        measure();
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
        if (observer) {
            observer.observe(preview);
            const canvasArea = mobilePreviewHost.querySelector('[data-stage-canvas-area]');
            if (canvasArea) observer.observe(canvasArea);
        }
        window.addEventListener('resize', measure);
        return () => {
            if (observer) observer.disconnect();
            window.removeEventListener('resize', measure);
        };
    }, [previewInLibrary, mobilePanel, previewMount, mobilePreviewHost]);
    React.useEffect(() => {
        const resize = () => {
            setMobileLayout(window.matchMedia('(max-width: 1023px)').matches);
        };
        window.addEventListener('resize', resize);
        return () => window.removeEventListener('resize', resize);
    }, []);
    React.useEffect(() => {
        const frame = requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
        return () => cancelAnimationFrame(frame);
    }, [mobileLayout, mobilePanel]);
    const {
        accountNavOpen,
        activeTabIndex,
        alertsVisible,
        authorId,
        authorThumbnailUrl,
        authorUsername,
        basePath,
        backdropLibraryVisible,
        backpackHost,
        backpackVisible,
        blocksId,
        blocksTabVisible,
        cardsVisible,
        canChangeLanguage,
        canChangeTheme,
        canCreateNew,
        canEditTitle,
        canManageFiles,
        canRemix,
        canSave,
        canCreateCopy,
        canShare,
        canUseCloud,
        children,
        connectionModalVisible,
        costumeLibraryVisible,
        costumesTabVisible,
        customStageSize,
        enableCommunity,
        intl,
        isCreating,
        isEmbedded,
        isFullScreen,
        isPlayerOnly,
        isRtl,
        isShared,
        isWindowFullScreen,
        isTelemetryEnabled,
        isTotallyNormal,
        loading,
        logo,
        renderLogin,
        readOnly,
        onClickAbout,
        onClickAccountNav,
        onCloseAccountNav,
        onClickAddonSettings,
        onClickDesktopSettings,
        onClickNewWindow,
        onClickPackager,
        onLogOut,
        onOpenRegistration,
        onToggleLoginOpen,
        onActivateCostumesTab,
        onActivateSoundsTab,
        onActivateTab,
        onClickLogo,
        onOpenCustomExtensionModal,
        extensionLibraryVisible,
        onOpenExtensionLibrary,
        onProjectTelemetryEvent,
        onResizeStage,
        onRequestCloseBackdropLibrary,
        onRequestCloseCostumeLibrary,
        onRequestCloseTelemetryModal,
        onSeeCommunity,
        onShare,
        onShowPrivacyPolicy,
        onStartSelectingFileUpload,
        onTelemetryModalCancel,
        onTelemetryModalOptIn,
        onTelemetryModalOptOut,
        securityManager,
        showComingSoon,
        showOpenFilePicker,
        showSaveFilePicker,
        soundsTabVisible,
        stageSizeMode,
        targetIsStage,
        telemetryModalVisible,
        theme,
        tipsLibraryVisible,
        usernameModalVisible,
        settingsModalVisible,
        customExtensionModalVisible,
        fontsModalVisible,
        unknownPlatformModalVisible,
        invalidProjectModalVisible,
        vm,
        ...componentProps
    } = omit(props, 'dispatch', 'stageDisplayWidth');
    if (children) {
        return <Box {...componentProps}>{children}</Box>;
    }

    const tabClassNames = {
        tab: classNames(tabStyles.reactTabsTab, styles.tab),
        tabList: classNames(tabStyles.reactTabsTabList, styles.tabList),
        tabPanel: classNames(tabStyles.reactTabsTabPanel, styles.tabPanel),
        tabPanelSelected: classNames(tabStyles.reactTabsTabPanelSelected, styles.isSelected),
        tabSelected: classNames(tabStyles.reactTabsTabSelected, styles.isSelected)
    };

    const unconstrainedWidth = (
        UNCONSTRAINED_NON_STAGE_WIDTH +
        FIXED_WIDTH +
        Math.max(0, customStageSize.width - FIXED_WIDTH)
    );
    return (<MediaQuery minWidth={unconstrainedWidth}>{isUnconstrained => {
        const stageSize = mobileLayout && !isPlayerOnly ? STAGE_DISPLAY_SIZES.mobile :
            resolveStageSize(stageSizeMode, isUnconstrained);
        const availableSize = mobileLayout ? previewSize : canvasBounds;
        let paneSize = stageSize;
        if (canvasBounds) {
            if (canvasBounds.width >= FIXED_WIDTH) {
                paneSize = STAGE_DISPLAY_SIZES.full;
            } else if (canvasBounds.width >= getMinWidth(STAGE_DISPLAY_SIZES.constrained)) {
                paneSize = STAGE_DISPLAY_SIZES.constrained;
            } else {
                paneSize = STAGE_DISPLAY_SIZES.small;
            }
        }

        const alwaysEnabledModals = (
            <React.Fragment>
                <TWSecurityManager securityManager={securityManager} />
                {!isExtensionPreview && <TWRestorePointManager />}
                {usernameModalVisible && <TWUsernameModal />}
                {settingsModalVisible && <TWSettingsModal />}
                {customExtensionModalVisible && !isExtensionPreview && <TWCustomExtensionModal />}
                {fontsModalVisible && <TWFontsModal />}
                {unknownPlatformModalVisible && <TWUnknownPlatformModal />}
                {invalidProjectModalVisible && <TWInvalidProjectModal />}
            </React.Fragment>
        );

        return isPlayerOnly ? (
            <React.Fragment>
                {/* TW: When the window is fullscreen, use an element to display the background color */}
                {/* The default color for transparency is inconsistent between browsers and there isn't an existing */}
                {/* element for us to style that fills the entire screen. */}
                {isWindowFullScreen ? (
                    <div
                        className={styles.fullscreenBackground}
                        style={{
                            backgroundColor: fullscreenBackgroundColor
                        }}
                    />
                ) : null}
                <StageWrapper
                    isFullScreen={isFullScreen}
                    isEmbedded={isEmbedded}
                    isRendererSupported={isRendererSupported()}
                    isRtl={isRtl}
                    loading={loading}
                    stageSize={STAGE_SIZE_MODES.full}
                    vm={vm}
                >
                    {alertsVisible ? (
                        <Alerts className={styles.alertsContainer} />
                    ) : null}
                </StageWrapper>
                {alwaysEnabledModals}
            </React.Fragment>
        ) : (
            <Box
                className={classNames(styles.pageWrapper, {[styles.mobileLayout]: mobileLayout})}
                data-editor-workspace
                data-stage-fullscreen={isFullScreen ? 'true' : 'false'}
                data-read-only={readOnly ? 'true' : undefined}
                dir={isRtl ? 'rtl' : 'ltr'}
                style={{
                    minWidth: mobileLayout ? 0 : 1024 + (canvasBounds ? 0 : Math.max(0, customStageSize.width - 480)),
                    minHeight: mobileLayout ? 0 : 640 + (canvasBounds ? 0 : Math.max(0, customStageSize.height - 360))
                }}
                {...componentProps}
            >
                {alwaysEnabledModals}
                {telemetryModalVisible ? (
                    <TelemetryModal
                        isRtl={isRtl}
                        isTelemetryEnabled={isTelemetryEnabled}
                        onCancel={onTelemetryModalCancel}
                        onOptIn={onTelemetryModalOptIn}
                        onOptOut={onTelemetryModalOptOut}
                        onRequestClose={onRequestCloseTelemetryModal}
                        onShowPrivacyPolicy={onShowPrivacyPolicy}
                    />
                ) : null}
                {loading ? (
                    <Loader isFullScreen />
                ) : null}
                {isCreating ? (
                    <Loader
                        isFullScreen
                        messageId="gui.loader.creating"
                    />
                ) : null}
                {isBrowserSupported() ? null : (
                    <BrowserModal
                        isRtl={isRtl}
                        onClickDesktopSettings={onClickDesktopSettings}
                    />
                )}
                {tipsLibraryVisible ? (
                    <TipsLibrary />
                ) : null}
                {cardsVisible ? (
                    <Cards />
                ) : null}
                {alertsVisible ? (
                    <Alerts className={styles.alertsContainer} />
                ) : null}
                {connectionModalVisible ? (
                    <ConnectionModal
                        vm={vm}
                    />
                ) : null}
                {costumeLibraryVisible ? (
                    <CostumeLibrary
                        vm={vm}
                        onRequestClose={onRequestCloseCostumeLibrary}
                    />
                ) : null}
                {backdropLibraryVisible ? (
                    <BackdropLibrary
                        vm={vm}
                        onRequestClose={onRequestCloseBackdropLibrary}
                    />
                ) : null}
                <Box className={styles.bodyWrapper}>
                    <Box
                        className={styles.flexWrapper}
                        componentRef={setLayout}
                    >
                        <Box className={styles.editorWrapper}>
                            <Tabs
                                forceRenderTabPanel
                                className={styles.editorShell}
                                selectedIndex={guideShowsWorkspace ? 0 : activeTabIndex}
                                selectedTabClassName={tabClassNames.tabSelected}
                                selectedTabPanelClassName={tabClassNames.tabPanelSelected}
                                onSelect={onActivateTab}
                            >
                                <div className={styles.editorHeader} data-editor-rail>
                                    {!isExtensionPreview && <EditorBrand />}
                                    <TabList
                                        className={tabClassNames.tabList}
                                        data-slot="morphing-tabs"
                                    >
                                        <Tab
                                            className={tabClassNames.tab}
                                            data-guide-target="tab-code"
                                            title={intl.formatMessage({id: 'gui.gui.codeTab', defaultMessage: 'Code'})}
                                        >
                                            <img
                                                alt=""
                                                className={styles.tabIllustration}
                                                draggable={false}
                                                src={codeTabIcon}
                                            />
                                            <span className={styles.tabLabel}>
                                                <FormattedMessage
                                                    defaultMessage="Code"
                                                    description="Button to get to the code panel"
                                                    id="gui.gui.codeTab"
                                                />
                                            </span>
                                        </Tab>
                                        <Tab
                                            className={tabClassNames.tab}
                                            data-guide-target="tab-costumes"
                                            title={intl.formatMessage(targetIsStage ?
                                                {id: 'gui.gui.backdropsTab', defaultMessage: 'Backdrops'} :
                                                {id: 'gui.gui.costumesTab', defaultMessage: 'Costumes'})}
                                            onClick={onActivateCostumesTab}
                                        >
                                            <img
                                                alt=""
                                                className={styles.tabIllustration}
                                                draggable={false}
                                                src={costumesTabIcon}
                                            />
                                            <span className={styles.tabLabel}>{targetIsStage ? (
                                                <FormattedMessage
                                                    defaultMessage="Backdrops"
                                                    description="Button to get to the backdrops panel"
                                                    id="gui.gui.backdropsTab"
                                                />
                                            ) : (
                                                <FormattedMessage
                                                    defaultMessage="Costumes"
                                                    description="Button to get to the costumes panel"
                                                    id="gui.gui.costumesTab"
                                                />
                                            )}</span>
                                        </Tab>
                                        <Tab
                                            className={tabClassNames.tab}
                                            data-guide-target="tab-sounds"
                                            title={intl.formatMessage({id: 'gui.gui.soundsTab', defaultMessage: 'Sounds'})}
                                            onClick={onActivateSoundsTab}
                                        >
                                            <img
                                                alt=""
                                                className={styles.tabIllustration}
                                                draggable={false}
                                                src={soundsTabIcon}
                                            />
                                            <span className={styles.tabLabel}>
                                                <FormattedMessage
                                                    defaultMessage="Sounds"
                                                    description="Button to get to the sounds panel"
                                                    id="gui.gui.soundsTab"
                                                />
                                            </span>
                                        </Tab>
                                        <MorphingTabSurface />
                                    </TabList>
                                    {!isExtensionPreview && <MenuBar
                                        guideShowsCommands={guideView === 'commands'}
                                        accountNavOpen={accountNavOpen}
                                        authorId={authorId}
                                        authorThumbnailUrl={authorThumbnailUrl}
                                        authorUsername={authorUsername}
                                        canChangeLanguage={canChangeLanguage}
                                        canChangeTheme={canChangeTheme}
                                        canCreateCopy={canCreateCopy}
                                        canCreateNew={canCreateNew}
                                        canEditTitle={canEditTitle}
                                        canManageFiles={canManageFiles}
                                        canRemix={canRemix}
                                        canSave={canSave}
                                        canShare={canShare}
                                        readOnly={readOnly}
                                        enableCommunity={enableCommunity}
                                        isShared={isShared}
                                        isTotallyNormal={isTotallyNormal}
                                        logo={logo}
                                        renderLogin={renderLogin}
                                        showComingSoon={showComingSoon}
                                        showOpenFilePicker={showOpenFilePicker}
                                        showSaveFilePicker={showSaveFilePicker}
                                        onClickAbout={onClickAbout}
                                        onClickAccountNav={onClickAccountNav}
                                        onClickAddonSettings={onClickAddonSettings}
                                        onClickDesktopSettings={onClickDesktopSettings}
                                        onClickNewWindow={onClickNewWindow}
                                        onClickPackager={onClickPackager}
                                        onClickLogo={onClickLogo}
                                        onCloseAccountNav={onCloseAccountNav}
                                        onLogOut={onLogOut}
                                        onOpenRegistration={onOpenRegistration}
                                        onProjectTelemetryEvent={onProjectTelemetryEvent}
                                        onSeeCommunity={onSeeCommunity}
                                        onShare={onShare}
                                        onStartSelectingFileUpload={onStartSelectingFileUpload}
                                        onToggleLoginOpen={onToggleLoginOpen}
                                    />}
                                </div>
                                <Box className={classNames(styles.editorContent, {
                                    [styles.assetWorkspace]: !guideShowsWorkspace && !readOnly && (costumesTabVisible || soundsTabVisible)
                                })}>
                                    <Box className={styles.tabs}>
                                        <TabPanel className={tabClassNames.tabPanel}>
                                            <Box className={styles.blocksWrapper}>
                                                <Blocks
                                                    key={`${blocksId}/${theme.id}/${mobileLayout ? 'mobile-vertical' : 'desktop'}`}
                                                    canUseCloud={canUseCloud}
                                                    grow={1}
                                                    isVisible={blocksTabVisible || guideShowsWorkspace}
                                                    guideExpandPalette={mobileLayout && guideShowsWorkspace}
                                                    mobileLayout={mobileLayout}
                                                    mobilePanel={mobilePanel}
                                                    onMobilePreviewHost={setMobilePreviewHost}
                                                    onMobileTargetsHost={setMobileTargetsHost}
                                                    onSelectMobilePanel={setMobilePanel}
                                                    options={{
                                                        media: `${basePath}static/${theme.getBlocksMediaFolder()}/`,
                                                        horizontalLayout: false,
                                                        toolboxPosition: 'start'
                                                    }}
                                                    readOnly={readOnly}
                                                    stageSize={stageSize}
                                                    onOpenCustomExtensionModal={onOpenCustomExtensionModal}
                                                    theme={theme}
                                                    vm={vm}
                                                />
                                            </Box>
                                            <Box className={styles.watermark}>
                                                <Watermark />
                                            </Box>
                                        </TabPanel>
                                        <TabPanel className={tabClassNames.tabPanel}>
                                            {costumesTabVisible ? <CostumeTab
                                                readOnly={readOnly}
                                                vm={vm}
                                            /> : null}
                                        </TabPanel>
                                        <TabPanel className={tabClassNames.tabPanel}>
                                            {soundsTabVisible ? <SoundTab
                                                readOnly={readOnly}
                                                vm={vm}
                                            /> : null}
                                        </TabPanel>
                                    </Box>
                                    {backpackVisible ? (
                                        <Backpack host={backpackHost} />
                                    ) : null}
                                    {!isPlayerOnly && !readOnly && !isExtensionPreview && (
                                        <EditorDock
                                            extensionLibraryVisible={extensionLibraryVisible || customExtensionModalVisible}
                                            hasBackpack={backpackVisible && Boolean(backpackHost)}
                                            guideReady={!loading}
                                            onGuideViewChange={setGuideView}
                                            saveAvailable={!assignmentEntry}
                                            showSaveFilePicker={showSaveFilePicker}
                                            isRtl={isRtl}
                                            key={intl.locale}
                                            mobileLayout={mobileLayout}
                                            readOnly={readOnly}
                                            onOpenExtensionLibrary={onOpenExtensionLibrary}
                                        />
                                    )}
                                </Box>
                            </Tabs>
                        </Box>

                        {splitEnabled && <StageDivider
                            maxWidth={maxWidth}
                            width={canvasBounds ? canvasBounds.width : Math.max(getMinWidth(stageSize),
                                getStageDimensions(stageSize, customStageSize, false).width)}
                            onResize={onResizeStage}
                        />}
                        <Box className={classNames(styles.stageAndTargetWrapper, styles[paneSize])}>
                            <Box
                                className={styles.stagePreviewHost}
                                componentRef={setStagePreviewHost}
                            />
                            {createPortal(
                                <StageWrapper
                                    availableSize={availableSize}
                                    inScenePanel={previewInLibrary}
                                    isFullScreen={isFullScreen}
                                    isRendererSupported={isRendererSupported()}
                                    isRtl={isRtl}
                                    readOnly={readOnly}
                                    stageSize={paneSize}
                                    vm={vm}
                                />,
                                previewMount
                            )}
                            <Box
                                className={styles.stageTargetsHost}
                                componentRef={setStageTargetsHost}
                            />
                            {createPortal(
                                <TargetPane
                                    mobilePanel={mobileLayout ? mobilePanel : undefined}
                                    readOnly={readOnly}
                                    stageSize={paneSize}
                                    vm={vm}
                                />,
                                targetsMount
                            )}
                        </Box>
                    </Box>
                </Box>
                <DragLayer />
                {!readOnly && !assignmentEntry && !isExtensionPreview && <PlanetAiAssistant vm={vm} />}
                {!isPlayerOnly && !readOnly && !assignmentEntry && !isExtensionPreview && <PlanetProjectChat />}
                {!isPlayerOnly && !readOnly && !assignmentEntry && !isExtensionPreview && <PlanetCollaborationInvite />}
                {!isPlayerOnly && !readOnly && !assignmentEntry && !isExtensionPreview &&
                    <PlanetCollaborationPermissions />}
            </Box>
        );
    }}</MediaQuery>);
};

GUIComponent.propTypes = {
    accountNavOpen: PropTypes.bool,
    activeTabIndex: PropTypes.number,
    authorId: PropTypes.oneOfType([PropTypes.string, PropTypes.bool]), // can be false
    authorThumbnailUrl: PropTypes.string,
    authorUsername: PropTypes.oneOfType([PropTypes.string, PropTypes.bool]), // can be false
    backdropLibraryVisible: PropTypes.bool,
    backpackHost: PropTypes.string,
    backpackVisible: PropTypes.bool,
    basePath: PropTypes.string,
    blocksTabVisible: PropTypes.bool,
    blocksId: PropTypes.string,
    canChangeLanguage: PropTypes.bool,
    canChangeTheme: PropTypes.bool,
    canCreateCopy: PropTypes.bool,
    canCreateNew: PropTypes.bool,
    canEditTitle: PropTypes.bool,
    canManageFiles: PropTypes.bool,
    canRemix: PropTypes.bool,
    canSave: PropTypes.bool,
    canShare: PropTypes.bool,
    canUseCloud: PropTypes.bool,
    cardsVisible: PropTypes.bool,
    children: PropTypes.node,
    costumeLibraryVisible: PropTypes.bool,
    costumesTabVisible: PropTypes.bool,
    customStageSize: PropTypes.shape({
        width: PropTypes.number,
        height: PropTypes.number
    }),
    enableCommunity: PropTypes.bool,
    intl: intlShape.isRequired,
    isCreating: PropTypes.bool,
    isEmbedded: PropTypes.bool,
    isFullScreen: PropTypes.bool,
    isPlayerOnly: PropTypes.bool,
    isRtl: PropTypes.bool,
    isShared: PropTypes.bool,
    isWindowFullScreen: PropTypes.bool,
    isTotallyNormal: PropTypes.bool,
    loading: PropTypes.bool,
    logo: PropTypes.string,
    onActivateCostumesTab: PropTypes.func,
    onActivateSoundsTab: PropTypes.func,
    onActivateTab: PropTypes.func,
    onClickAccountNav: PropTypes.func,
    onClickAddonSettings: PropTypes.func,
    onClickDesktopSettings: PropTypes.func,
    onClickNewWindow: PropTypes.func,
    onClickPackager: PropTypes.func,
    onClickLogo: PropTypes.func,
    onCloseAccountNav: PropTypes.func,
    onOpenCustomExtensionModal: PropTypes.func,
    extensionLibraryVisible: PropTypes.bool,
    onOpenExtensionLibrary: PropTypes.func,
    onLogOut: PropTypes.func,
    onOpenRegistration: PropTypes.func,
    onRequestCloseBackdropLibrary: PropTypes.func,
    onRequestCloseCostumeLibrary: PropTypes.func,
    onRequestCloseTelemetryModal: PropTypes.func,
    onSeeCommunity: PropTypes.func,
    onShare: PropTypes.func,
    onShowPrivacyPolicy: PropTypes.func,
    onStartSelectingFileUpload: PropTypes.func,
    onTabSelect: PropTypes.func,
    onTelemetryModalCancel: PropTypes.func,
    onTelemetryModalOptIn: PropTypes.func,
    onTelemetryModalOptOut: PropTypes.func,
    onToggleLoginOpen: PropTypes.func,
    renderLogin: PropTypes.func,
    readOnly: PropTypes.bool,
    securityManager: PropTypes.shape({}),
    showComingSoon: PropTypes.bool,
    showOpenFilePicker: PropTypes.func,
    showSaveFilePicker: PropTypes.func,
    soundsTabVisible: PropTypes.bool,
    stageSizeMode: PropTypes.oneOf(Object.keys(STAGE_SIZE_MODES)),
    stageDisplayWidth: PropTypes.number,
    onResizeStage: PropTypes.func.isRequired,
    targetIsStage: PropTypes.bool,
    telemetryModalVisible: PropTypes.bool,
    theme: PropTypes.instanceOf(Theme),
    tipsLibraryVisible: PropTypes.bool,
    usernameModalVisible: PropTypes.bool,
    settingsModalVisible: PropTypes.bool,
    customExtensionModalVisible: PropTypes.bool,
    fontsModalVisible: PropTypes.bool,
    unknownPlatformModalVisible: PropTypes.bool,
    invalidProjectModalVisible: PropTypes.bool,
    vm: PropTypes.instanceOf(VM).isRequired
};
GUIComponent.defaultProps = {
    backpackHost: null,
    backpackVisible: false,
    basePath: './',
    blocksId: 'original',
    canChangeLanguage: true,
    canChangeTheme: true,
    canCreateNew: false,
    canEditTitle: false,
    canManageFiles: true,
    canRemix: false,
    canSave: false,
    canCreateCopy: false,
    canShare: false,
    canUseCloud: false,
    enableCommunity: false,
    isCreating: false,
    isShared: false,
    isTotallyNormal: false,
    loading: false,
    readOnly: false,
    showComingSoon: false,
    stageSizeMode: STAGE_SIZE_MODES.large
};

const mapStateToProps = state => ({
    customStageSize: state.scratchGui.customStageSize,
    isWindowFullScreen: state.scratchGui.tw.isWindowFullScreen,
    // This is the button's mode, as opposed to the actual current state
    blocksId: state.scratchGui.timeTravel.year.toString(),
    stageSizeMode: state.scratchGui.stageSize.stageSize,
    stageDisplayWidth: state.scratchGui.stageSize.displayWidth,
    theme: state.scratchGui.theme.theme
});

export default injectIntl(connect(
    mapStateToProps,
    {onResizeStage: setStageDisplayWidth}
)(GUIComponent));
