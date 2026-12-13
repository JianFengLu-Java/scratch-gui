const assignmentEntry = new URLSearchParams(location.search).get('assignment') === '1';
import classNames from "classnames";
import { connect } from "react-redux";
import { compose } from "redux";
import {
    defineMessages,
    FormattedMessage,
    injectIntl,
    intlShape,
} from "react-intl";
import PropTypes from "prop-types";
import bindAll from "lodash.bindall";
import bowser from "bowser";
import AssignmentControls from "./assignment-controls.jsx";
import {requestAssignmentSave} from "../../lib/planet-assignment-bridge";
import React from "react";
import {
    AppWindowIcon,
    InfoIcon,
    Clock3Icon,
    CopyIcon,
    DownloadIcon,
    FolderOpenIcon,
    GaugeIcon,
    HistoryIcon,
    SaveIcon,
    ShuffleIcon,
    Undo2Icon,
} from "lucide-react";

import VM from "scratch-vm";

import Box from "../box/box.jsx";
import Button from "../button/button.jsx";
import ShareButton from "./share-button.jsx";
import { ComingSoonTooltip } from "../coming-soon/coming-soon.jsx";
import SaveStatus from "./save-status.jsx";
import ProjectWatcher from "../../containers/project-watcher.jsx";
import MenuBarMenu from "./menu-bar-menu.jsx";
import MenuLabel from "./tw-menu-label.jsx";
import { MenuItem, MenuSection } from "../menu/menu.jsx";
import ProjectTitleInput from "./project-title-input.jsx";
import MobileAccountArea from './mobile-account-area.jsx';
import EditorCommands from './editor-commands.jsx';
import {DOCK_GUIDE_START_EVENT} from '../../lib/editor-dock-guide';
import AuthorInfo from "./author-info.jsx";
import SB3Downloader from "../../containers/sb3-downloader.jsx";
import DeletionRestorer from "../../containers/deletion-restorer.jsx";
import TurboMode from "../../containers/turbo-mode.jsx";
import MenuBarHOC from "../../containers/menu-bar-hoc.jsx";
import EditorPreferences from "./settings-menu.jsx";
import GuiThemeToggle from "./tw-theme-gui.jsx";

import FramerateChanger from "../../containers/tw-framerate-changer.jsx";
import PlanetUserMenu from "./planet-user-menu.jsx";
import PlanetAutosaveManager from "../../containers/planet-autosave-manager.jsx";
import PlanetRemoteCursors from "./planet-remote-cursors.jsx";
import PlanetCollaborationManager from "../../containers/planet-collaboration-manager.jsx";
import PlanetRoleLockOverlay from "../../containers/planet-role-lock-overlay.jsx";
import { capturePlanetStageCover } from "../../lib/planet-stage-cover";

import {
    openTipsLibrary,
    openSettingsModal,
    openRestorePointModal,
} from "../../reducers/modals";
import { setPlayer } from "../../reducers/mode";
import {
    isTimeTravel220022BC,
    isTimeTravel1920,
    isTimeTravel1990,
    isTimeTravel2020,
    isTimeTravelNow,
    setTimeTravel,
} from "../../reducers/time-travel";
import {
    autoUpdateProject,
    getIsUpdating,
    getIsShowingProject,
    manualUpdateProject,
    remixProject,
    saveProjectAsCopy,
} from "../../reducers/project-state";
import {
    openAboutMenu,
    closeAboutMenu,
    aboutMenuOpen,
    openAccountMenu,
    closeAccountMenu,
    accountMenuOpen,
    openFileMenu,
    closeFileMenu,
    fileMenuOpen,
    openEditMenu,
    closeEditMenu,
    editMenuOpen,
    openLoginMenu,
    closeLoginMenu,
    loginMenuOpen,
    openModeMenu,
    closeModeMenu,
    modeMenuOpen,
    errorsMenuOpen,
    openErrorsMenu,
    closeErrorsMenu,
} from "../../reducers/menus";

import collectMetadata from "../../lib/collect-metadata";

import styles from "./menu-bar.css";

import helpIcon from "../../lib/assets/icon--tutorials.svg";
import mystuffIcon from "./icon--mystuff.png";
import profileIcon from "./icon--profile.png";
import remixIcon from "./icon--remix.svg";

import ninetiesLogo from "./nineties_logo.svg";
import catLogo from "./cat_logo.svg";
import prehistoricLogo from "./prehistoric-logo.svg";
import oldtimeyLogo from "./oldtimey-logo.svg";

import sharedMessages from "../../lib/shared-messages";

import WorkspacePlaceholder from "./workspace-placeholder.jsx";
import WorkPublishModal from "../work-publish-modal/work-publish-modal.jsx";
import { notScratchDesktop } from "../../lib/isScratchDesktop.js";
import { setProjectTitle } from "../../reducers/project-title";
import {
    emitPlanetAutosaveStatus,
    PLANET_AUTOSAVE_REQUEST_EVENT,
} from "../../lib/planet-cloud-autosave";
import {
    isPlanetProjectRoute,
    savePlanetProjectName,
} from "../../lib/planet-project-loader";

const ariaMessages = defineMessages({
    tutorials: {
        id: "gui.menuBar.tutorialsLibrary",
        defaultMessage: "Tutorials",
        description: "accessibility text for the tutorials button",
    },
});

const twMessages = defineMessages({
    compileError: {
        id: "tw.menuBar.compileError",
        defaultMessage: "{sprite}: {error}",
        description: "Error message in error menu",
    },
});

const MenuBarItemTooltip = ({
    children,
    className,
    enable,
    id,
    place = "bottom",
}) => {
    if (enable) {
        return <React.Fragment>{children}</React.Fragment>;
    }
    return (
        <ComingSoonTooltip
            className={classNames(styles.comingSoon, className)}
            place={place}
            tooltipClassName={styles.comingSoonTooltip}
            tooltipId={id}
        >
            {children}
        </ComingSoonTooltip>
    );
};

MenuBarItemTooltip.propTypes = {
    children: PropTypes.node,
    className: PropTypes.string,
    enable: PropTypes.bool,
    id: PropTypes.string,
    place: PropTypes.oneOf(["top", "bottom", "left", "right"]),
};

const MenuItemTooltip = ({ id, isRtl, children, className }) => (
    <ComingSoonTooltip
        className={classNames(styles.comingSoon, className)}
        isRtl={isRtl}
        place={isRtl ? "left" : "right"}
        tooltipClassName={styles.comingSoonTooltip}
        tooltipId={id}
    >
        {children}
    </ComingSoonTooltip>
);

MenuItemTooltip.propTypes = {
    children: PropTypes.node,
    className: PropTypes.string,
    id: PropTypes.string,
    isRtl: PropTypes.bool,
};

// Unlike <MenuItem href="">, this uses an actual <a>
const MenuItemLink = (props) => (
    <MenuItem>
        <a
            href={props.href}
            rel="noreferrer"
            target="_blank"
            className={styles.menuItemLink}
        >
            {props.children}
        </a>
    </MenuItem>
);

MenuItemLink.propTypes = {
    children: PropTypes.node.isRequired,
    href: PropTypes.string.isRequired,
};

class MenuBar extends React.Component {
    constructor(props) {
        super(props);
        this.avatarRef = React.createRef();
        this.state = {
            workPublishOpen: false,
        };
        bindAll(this, [
            "handleAddonSettingsKeyDown",
            "handleGenerateWorkCover",
            "handleClickNewWindow",
            "handleClickRemix",
            "handleClickSave",
            "handleClickSaveAsCopy",
            "handleClickRestorePoints",
            "handleClickSeeCommunity",
            "handleClickShare",
            "handleSetMode",
            "handleKeyPress",
            "handleRestoreOption",
            "getSaveToComputerHandler",
            "handleOpenWorkPublish",
            "handleCloseWorkPublish",
            "handleChangeWorkProjectTitle",
            "handleSaveWorkProjectTitle",
            "restoreOptionMessage",
        ]);
    }
    componentDidMount() {
        document.addEventListener("keydown", this.handleKeyPress);
    }
    componentWillUnmount() {
        document.removeEventListener("keydown", this.handleKeyPress);
    }
    handleAddonSettingsKeyDown(event) {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            this.props.onClickAddonSettings();
        }
    }
    handleGenerateWorkCover(title) {
        return capturePlanetStageCover(this.props.vm, title);
    }
    handleClickNewWindow() {
        this.props.onClickNewWindow();
        this.props.onRequestCloseFile();
    }
    handleClickRemix() {
        this.props.onClickRemix();
        this.props.onRequestCloseFile();
    }
    handleClickSave() {
        if (isPlanetProjectRoute()) {
            window.dispatchEvent(new CustomEvent(PLANET_AUTOSAVE_REQUEST_EVENT));
        } else {
            this.props.onClickSave();
        }
        this.props.onRequestCloseFile();
    }
    handleClickSaveAsCopy() {
        this.props.onClickSaveAsCopy();
        this.props.onRequestCloseFile();
    }
    handleClickRestorePoints() {
        this.props.onClickRestorePoints();
        this.props.onRequestCloseFile();
    }
    handleClickSeeCommunity(waitForUpdate) {
        if (this.props.shouldSaveBeforeTransition()) {
            this.props.autoUpdateProject(); // save before transitioning to project page
            waitForUpdate(true); // queue the transition to project page
        } else {
            waitForUpdate(false); // immediately transition to project page
        }
    }
    handleClickShare(waitForUpdate) {
        if (!this.props.isShared) {
            if (this.props.canShare) {
                // save before transitioning to project page
                this.props.onShare();
            }
            if (this.props.canSave) {
                // save before transitioning to project page
                this.props.autoUpdateProject();
                waitForUpdate(true); // queue the transition to project page
            } else {
                waitForUpdate(false); // immediately transition to project page
            }
        }
    }
    handleSetMode(mode) {
        return () => {
            // Turn on/off filters for modes.
            if (mode === "1920") {
                document.documentElement.style.filter =
                    "brightness(.9)contrast(.8)sepia(1.0)";
                document.documentElement.style.height = "100%";
            } else if (mode === "1990") {
                document.documentElement.style.filter = "hue-rotate(40deg)";
                document.documentElement.style.height = "100%";
            } else {
                document.documentElement.style.filter = "";
                document.documentElement.style.height = "";
            }

            // Change logo for modes
            if (mode === "1990") {
                document.getElementById("logo_img").src = ninetiesLogo;
            } else if (mode === "2020") {
                document.getElementById("logo_img").src = catLogo;
            } else if (mode === "1920") {
                document.getElementById("logo_img").src = oldtimeyLogo;
            } else if (mode === "220022BC") {
                document.getElementById("logo_img").src = prehistoricLogo;
            } else {
                document.getElementById("logo_img").src = this.props.logo;
            }

            this.props.onSetTimeTravelMode(mode);
        };
    }
    handleRestoreOption(restoreFun) {
        return () => {
            restoreFun();
            this.props.onRequestCloseEdit();
        };
    }
    handleKeyPress(event) {
        const modifier = bowser.mac ? event.metaKey : event.ctrlKey;
        if (this.props.readOnly && modifier && ['s', 'o'].includes(event.key.toLowerCase())) {
            event.preventDefault();
            return;
        }
        if (modifier) {
            if (event.key.toLowerCase() === "s") {
                if (assignmentEntry) {
                    requestAssignmentSave();
                } else if (isPlanetProjectRoute()) {
                    window.dispatchEvent(new CustomEvent(PLANET_AUTOSAVE_REQUEST_EVENT));
                } else {
                    this.props.handleSaveProject();
                }
                event.preventDefault();
            } else if (event.key.toLowerCase() === "o") {
                event.preventDefault();
                this.props.onStartSelectingFileUpload();
            }
        }
    }
    getSaveToComputerHandler(downloadProjectCallback) {
        return () => {
            this.props.onRequestCloseFile();
            downloadProjectCallback();
            if (this.props.onProjectTelemetryEvent) {
                const metadata = collectMetadata(
                    this.props.vm,
                    this.props.projectTitle,
                    this.props.locale,
                );
                this.props.onProjectTelemetryEvent("projectDidSave", metadata);
            }
        };
    }
    handleOpenWorkPublish() {
        this.props.onRequestCloseAccount();
        this.setState({workPublishOpen: true});
    }
    handleCloseWorkPublish() {
        this.setState({workPublishOpen: false});
    }
    handleChangeWorkProjectTitle(title) {
        this.props.onSetProjectTitle(title);
    }
    handleSaveWorkProjectTitle(title) {
        this.props.onSetProjectTitle(title);
        if (!isPlanetProjectRoute()) return Promise.resolve();
        emitPlanetAutosaveStatus({status: "saving"});
        return savePlanetProjectName(this.props.projectId, title)
            .then(() => emitPlanetAutosaveStatus({
                status: "saved",
                savedAt: new Date().toISOString(),
            }))
            .catch((error) => {
                emitPlanetAutosaveStatus({status: "error", message: error.message});
                throw new Error(`作品名称同步失败：${error.message}`);
            });
    }
    restoreOptionMessage(deletedItem) {
        switch (deletedItem) {
            case "Sprite":
                return (
                    <FormattedMessage
                        defaultMessage="Restore Sprite"
                        description="Menu bar item for restoring the last deleted sprite."
                        id="gui.menuBar.restoreSprite"
                    />
                );
            case "Sound":
                return (
                    <FormattedMessage
                        defaultMessage="Restore Sound"
                        description="Menu bar item for restoring the last deleted sound."
                        id="gui.menuBar.restoreSound"
                    />
                );
            case "Costume":
                return (
                    <FormattedMessage
                        defaultMessage="Restore Costume"
                        description="Menu bar item for restoring the last deleted costume."
                        id="gui.menuBar.restoreCostume"
                    />
                );
            default: {
                return (
                    <FormattedMessage
                        defaultMessage="Restore"
                        description="Menu bar item for restoring the last deleted item in its disabled state." /* eslint-disable-line max-len */
                        id="gui.menuBar.restore"
                    />
                );
            }
        }
    }
    buildAboutMenu(onClickAbout) {
        if (!onClickAbout) {
            // hide the button
            return null;
        }
        if (typeof onClickAbout === "function") {
            // make a button which calls a function
            return (
                <button
                    data-guide-target="about"
                    data-menu-icon="about"
                    className={styles.commandButton}
                    type="button"
                    onClick={onClickAbout}
                >关于</button>
            );
        }
        // assume it's an array of objects
        // each item must have a 'title' FormattedMessage and a 'handleClick' function
        // generate a menu with items for each object in the array
        return (
            <MenuLabel
                guideTarget="about"
                label="关于"
                open={this.props.aboutMenuOpen}
                onOpen={this.props.onRequestOpenAbout}
                onClose={this.props.onRequestCloseAbout}
            >
                <MenuBarMenu
                    className={classNames(styles.menuBarMenu)}
                    open={this.props.aboutMenuOpen}
                    place={this.props.isRtl ? "right" : "left"}
                >
                    <MenuSection>
                        {onClickAbout.map((itemProps) => (
                            <MenuItem
                                key={itemProps.title}
                                isRtl={this.props.isRtl}
                                onClick={this.wrapAboutMenuCallback(
                                    itemProps.onClick,
                                )}
                            >
                                {itemProps.title}
                            </MenuItem>
                        ))}
                    </MenuSection>
                </MenuBarMenu>
            </MenuLabel>
        );
    }
    wrapAboutMenuCallback(callback) {
        return () => {
            callback();
            this.props.onRequestCloseAbout();
        };
    }
    render() {
        const saveNowMessage = (
            <FormattedMessage
                defaultMessage="Save now"
                description="Menu bar item for saving now"
                id="gui.menuBar.saveNow"
            />
        );
        const createCopyMessage = (
            <FormattedMessage
                defaultMessage="Save as a copy"
                description="Menu bar item for saving as a copy"
                id="gui.menuBar.saveAsCopy"
            />
        );
        const remixMessage = (
            <FormattedMessage
                defaultMessage="Remix"
                description="Menu bar item for remixing"
                id="gui.menuBar.remix"
            />
        );
        const remixButton = (
            <Button
                className={classNames(styles.menuBarButton, styles.remixButton)}
                iconClassName={styles.remixButtonIcon}
                iconSrc={remixIcon}
                onClick={this.handleClickRemix}
            >
                {remixMessage}
            </Button>
        );
        // Show the About button only if we have a handler for it (like in the desktop app)
        const aboutButton = this.buildAboutMenu(this.props.onClickAbout);
        const editableProject = !this.props.isPlayerOnly && !this.props.readOnly && !assignmentEntry;
        const renderEditorCommands = returnFocusRef => (
            <React.Fragment>
                {this.props.canManageFiles && (
                    <MenuLabel
                        guideTarget="file"
                        label={this.props.intl.formatMessage({id: "gui.menuBar.file", defaultMessage: "File"})}
                        open={this.props.fileMenuOpen}
                        onOpen={this.props.onClickFile}
                        onClose={this.props.onRequestCloseFile}
                    >
                        <MenuBarMenu
                            className={classNames(styles.menuBarMenu)}
                            open={this.props.fileMenuOpen}
                            place={this.props.isRtl ? "left" : "right"}
                        >
                            <MenuSection>
                                {this.props.onClickNewWindow && (
                                    <MenuItem
                                        icon={AppWindowIcon}
                                        isRtl={this.props.isRtl}
                                        onClick={this.handleClickNewWindow}
                                    >
                                        <FormattedMessage
                                            defaultMessage="New window"
                                            // eslint-disable-next-line max-len
                                            description="Part of desktop app. Menu bar item that creates a new window."
                                            id="tw.menuBar.newWindow"
                                        />
                                    </MenuItem>
                                )}
                            </MenuSection>
                            {(this.props.canSave ||
                                this.props.canCreateCopy ||
                                this.props.canRemix) && (
                                <MenuSection>
                                    {this.props.canSave && (
                                        <MenuItem
                                            icon={SaveIcon}
                                            onClick={
                                                this.handleClickSave
                                            }
                                        >
                                            {saveNowMessage}
                                        </MenuItem>
                                    )}
                                    {this.props.canCreateCopy && (
                                        <MenuItem
                                            icon={CopyIcon}
                                            onClick={
                                                this
                                                    .handleClickSaveAsCopy
                                            }
                                        >
                                            {createCopyMessage}
                                        </MenuItem>
                                    )}
                                    {this.props.canRemix && (
                                        <MenuItem
                                            icon={ShuffleIcon}
                                            onClick={
                                                this.handleClickRemix
                                            }
                                        >
                                            {remixMessage}
                                        </MenuItem>
                                    )}
                                </MenuSection>
                            )}
                            <MenuSection>
                                <MenuItem
                                    icon={FolderOpenIcon}
                                    onClick={
                                        this.props
                                            .onStartSelectingFileUpload
                                    }
                                >
                                    {this.props.intl.formatMessage(
                                        sharedMessages.loadFromComputerTitle,
                                    )}
                                </MenuItem>
                                <SB3Downloader
                                    showSaveFilePicker={
                                        this.props.showSaveFilePicker
                                    }
                                >
                                    {(
                                        _className,
                                        downloadProject,
                                        extended,
                                    ) => (
                                        <React.Fragment>
                                            {extended.available && (
                                                <React.Fragment>
                                                    {extended.name !==
                                                        null && (
                                                        // eslint-disable-next-line max-len
                                                        <MenuItem
                                                            icon={SaveIcon}
                                                            onClick={this.getSaveToComputerHandler(
                                                                extended.saveToLastFile,
                                                            )}
                                                        >
                                                            <FormattedMessage
                                                                defaultMessage="Save to {file}"
                                                                // eslint-disable-next-line max-len
                                                                description="Menu bar item to save project to an existing file on the user's computer"
                                                                id="tw.saveTo"
                                                                values={{
                                                                    file: extended.name,
                                                                }}
                                                            />
                                                        </MenuItem>
                                                    )}
                                                    {/* eslint-disable-next-line max-len */}
                                                    <MenuItem
                                                        icon={SaveIcon}
                                                        onClick={this.getSaveToComputerHandler(
                                                            extended.saveAsNew,
                                                        )}
                                                    >
                                                        <FormattedMessage
                                                            defaultMessage="Save as..."
                                                            // eslint-disable-next-line max-len
                                                            description="Menu bar item to select a new file to save the project as"
                                                            id="tw.saveAs"
                                                        />
                                                    </MenuItem>
                                                </React.Fragment>
                                            )}
                                            {notScratchDesktop() && (
                                                <MenuItem
                                                    icon={DownloadIcon}
                                                    onClick={this.getSaveToComputerHandler(
                                                        downloadProject,
                                                    )}
                                                >
                                                    {extended.available ? (
                                                        <FormattedMessage
                                                            defaultMessage="Save to separate file..."
                                                            // eslint-disable-next-line max-len
                                                            description="Download the project once, without being able to easily save to the same spot"
                                                            id="tw.oldDownload"
                                                        />
                                                    ) : (
                                                        <FormattedMessage
                                                            defaultMessage="Save to your computer"
                                                            description="Menu bar item for downloading a project to your computer" // eslint-disable-line max-len
                                                            id="gui.menuBar.downloadToComputer"
                                                        />
                                                    )}
                                                </MenuItem>
                                            )}
                                        </React.Fragment>
                                    )}
                                </SB3Downloader>
                            </MenuSection>
                            <MenuSection>
                                <MenuItem
                                    icon={HistoryIcon}
                                    onClick={
                                        this.handleClickRestorePoints
                                    }
                                >
                                    <FormattedMessage
                                        defaultMessage="Restore points"
                                        description="Menu bar item to manage restore points"
                                        id="tw.menuBar.restorePoints"
                                    />
                                </MenuItem>
                            </MenuSection>
                        </MenuBarMenu>
                    </MenuLabel>
                )}
                <MenuLabel
                    guideTarget="edit"
                    label={this.props.intl.formatMessage({id: "gui.menuBar.edit", defaultMessage: "Edit"})}
                    open={this.props.editMenuOpen}
                    onOpen={this.props.onClickEdit}
                    onClose={this.props.onRequestCloseEdit}
                >
                    <MenuBarMenu
                        className={classNames(styles.menuBarMenu)}
                        open={this.props.editMenuOpen}
                        place={this.props.isRtl ? "left" : "right"}
                    >
                        {this.props.isPlayerOnly ? null : (
                            <MenuSection>
                                <DeletionRestorer>
                                    {(
                                        handleRestore,
                                        { restorable, deletedItem },
                                    ) => (
                                        <MenuItem
                                            icon={Undo2Icon}
                                            className={classNames({
                                                [styles.disabled]:
                                                    !restorable,
                                            })}
                                            onClick={this.handleRestoreOption(
                                                handleRestore,
                                            )}
                                        >
                                            {this.restoreOptionMessage(
                                                deletedItem,
                                            )}
                                        </MenuItem>
                                    )}
                                </DeletionRestorer>
                            </MenuSection>
                        )}
                        <MenuSection>
                            <TurboMode>
                                {(toggleTurboMode, { turboMode }) => (
                                    <MenuItem
                                        icon={GaugeIcon}
                                        onClick={toggleTurboMode}
                                    >
                                        {turboMode ? (
                                            <FormattedMessage
                                                defaultMessage="Turn off Turbo Mode"
                                                description="Menu bar item for turning off turbo mode"
                                                id="gui.menuBar.turboModeOff"
                                            />
                                        ) : (
                                            <FormattedMessage
                                                defaultMessage="Turn on Turbo Mode"
                                                description="Menu bar item for turning on turbo mode"
                                                id="gui.menuBar.turboModeOn"
                                            />
                                        )}
                                    </MenuItem>
                                )}
                            </TurboMode>
                            <FramerateChanger>
                                {(changeFramerate, { framerate }) => (
                                    <MenuItem
                                        icon={Clock3Icon}
                                        onClick={changeFramerate}
                                    >
                                        {framerate === 60 ? (
                                            <FormattedMessage
                                                defaultMessage="Turn off 60 FPS Mode"
                                                description="Menu bar item for turning off 60 FPS mode"
                                                id="tw.menuBar.60off"
                                            />
                                        ) : (
                                            <FormattedMessage
                                                defaultMessage="Turn on 60 FPS Mode"
                                                description="Menu bar item for turning on 60 FPS mode"
                                                id="tw.menuBar.60on"
                                            />
                                        )}
                                    </MenuItem>
                                )}
                            </FramerateChanger>
                        </MenuSection>
                        <EditorPreferences
                            onClickAddonSettings={this.props.readOnly || assignmentEntry ?
                                undefined : this.props.onClickAddonSettings}
                            onClickDesktopSettings={this.props.onClickDesktopSettings}
                        />
                        <MenuSection>
                            <MenuItem icon={InfoIcon} onClick={() => {
                                this.props.onRequestCloseEdit();
                                window.dispatchEvent(new CustomEvent(DOCK_GUIDE_START_EVENT));
                            }}>编辑器使用指引</MenuItem>
                        </MenuSection>
                    </MenuBarMenu>
                </MenuLabel>
                {this.props.errors.length > 0 && (
                    <div>
                        <MenuLabel
                            guideTarget="errors"
                            label="运行错误"
                            open={this.props.errorsMenuOpen}
                            onOpen={this.props.onClickErrors}
                            onClose={this.props.onRequestCloseErrors}
                        >
                            <MenuBarMenu
                                className={classNames(
                                    styles.menuBarMenu,
                                )}
                                open={this.props.errorsMenuOpen}
                                place={
                                    this.props.isRtl ? "left" : "right"
                                }
                            >
                                <MenuSection>
                                    <MenuItemLink href="https://scratch.mit.edu/users/GarboMuffin/#comments">
                                        <FormattedMessage
                                            defaultMessage="Some scripts encountered errors."
                                            description="Link in error menu"
                                            id="tw.menuBar.reportError1"
                                        />
                                    </MenuItemLink>
                                    <MenuItemLink href="https://scratch.mit.edu/users/GarboMuffin/#comments">
                                        <FormattedMessage
                                            defaultMessage="This is a bug. Please report it."
                                            description="Link in error menu"
                                            id="tw.menuBar.reportError2"
                                        />
                                    </MenuItemLink>
                                </MenuSection>
                                <MenuSection>
                                    {this.props.errors.map(
                                        ({ id, sprite, error }) => (
                                            <MenuItem key={id}>
                                                {this.props.intl.formatMessage(
                                                    twMessages.compileError,
                                                    {
                                                        sprite,
                                                        error,
                                                    },
                                                )}
                                            </MenuItem>
                                        ),
                                    )}
                                </MenuSection>
                            </MenuBarMenu>
                        </MenuLabel>
                    </div>
                )}
                <WorkspacePlaceholder
                    vm={this.props.vm}
                    isShowingProject={this.props.isShowingProject}
                    projectId={this.props.projectId}
                    returnFocusRef={returnFocusRef}
                    portalTarget={document.body}
                />
                {aboutButton}
                <div data-editor-addon-commands />
            </React.Fragment>
        );
        const accountMenu = (
            <PlanetUserMenu
                loadAccount={editableProject}
                projectId={this.props.projectId}
                open={this.props.accountMenuOpen}
                triggerRef={this.avatarRef}
                onOpen={this.props.onClickAccount}
                onClose={this.props.onRequestCloseAccount}
            />
        );
        const projectControls = (
            <div className={styles.mainMenu}>
                {this.props.canEditTitle ? (
                    <div className={classNames(styles.menuBarItem, styles.titleItem)} data-guide-target="project-name">
                        <ProjectTitleInput />
                    </div>
                ) : this.props.authorUsername &&
                  this.props.authorUsername !== this.props.username ? (
                    <AuthorInfo
                        className={styles.authorInfo}
                        imageUrl={this.props.authorThumbnailUrl}
                        projectId={this.props.projectId}
                        projectTitle={this.props.projectTitle}
                        userId={this.props.authorId}
                        username={this.props.authorUsername}
                    />
                ) : null}
                {this.props.canShare ? (
                    (this.props.isShowingProject ||
                        this.props.isUpdating) && (
                        <div className={classNames(styles.menuBarItem)}>
                            <ProjectWatcher
                                onDoneUpdating={this.props.onSeeCommunity}
                            >
                                {(waitForUpdate) => (
                                    <ShareButton
                                        className={styles.menuBarButton}
                                        isShared={this.props.isShared}
                                        /* eslint-disable react/jsx-no-bind */
                                        onClick={() => {
                                            this.handleClickShare(
                                                waitForUpdate,
                                            );
                                        }}
                                        /* eslint-enable react/jsx-no-bind */
                                    />
                                )}
                            </ProjectWatcher>
                        </div>
                    )
                ) : this.props.showComingSoon ? (
                    <div className={classNames(styles.menuBarItem)}>
                        <MenuBarItemTooltip id="share-button">
                            <ShareButton className={styles.menuBarButton} />
                        </MenuBarItemTooltip>
                    </div>
                ) : null}
                {this.props.canRemix && (
                    <div className={classNames(styles.menuBarItem)}>
                        {remixButton}
                    </div>
                )}
            </div>
        );
        const menuBar = (
            <Box className={classNames(this.props.className, styles.menuBar)}>
                <EditorCommands project={projectControls} guideOpen={this.props.guideShowsCommands}>{renderEditorCommands}</EditorCommands>
                {!this.props.readOnly && !assignmentEntry && this.props.onClickSettingsModal && (
                    <button
                        data-guide-target="advanced"
                        data-menu-icon="advanced"
                        aria-label="高级设置"
                        aria-haspopup="dialog"
                        className={styles.railAction}
                        title="高级设置"
                        type="button"
                        onClick={this.props.onClickSettingsModal}
                    >
                        <span>高级设置</span>
                    </button>
                )}
                {this.props.canChangeTheme && <GuiThemeToggle />}
                {editableProject && (
                    <button data-guide-target="publish" data-menu-icon="publish" aria-label="发布作品" className={styles.publishButton} title="发布作品" type="button"
                        onClick={this.handleOpenWorkPublish}>
                        <span>发布作品</span>
                    </button>
                )}
                <MobileAccountArea preferDock={editableProject}>
                    <div aria-label="项目与账户" className={styles.accountInfoGroup}>
                        {assignmentEntry && <AssignmentControls readOnly={this.props.readOnly} />}
                        {this.props.readOnly && !assignmentEntry && (
                            <div className={styles.reviewModeBadge}>{'审核模式 · 仅查看'}</div>
                        )}
                        {accountMenu}
                    </div>
                </MobileAccountArea>
            </Box>
        );

        return (
            <React.Fragment>
                {menuBar}
                {editableProject && (
                    <React.Fragment>
                        <PlanetAutosaveManager projectId={this.props.projectId} vm={this.props.vm} />
                        <PlanetCollaborationManager projectId={this.props.projectId} vm={this.props.vm} />
                        <PlanetRemoteCursors />
                        <PlanetRoleLockOverlay />
                    </React.Fragment>
                )}
                {this.state.workPublishOpen && (
                    <SB3Downloader>
                        {(_className, downloadProject) => (
                            <WorkPublishModal
                                onCancel={this.handleCloseWorkPublish}
                                onChangeProjectTitle={this.handleChangeWorkProjectTitle}
                                onExport={downloadProject}
                                onGenerateCover={this.handleGenerateWorkCover}
                                onSaveProjectTitle={this.handleSaveWorkProjectTitle}
                                onSerializeProject={() => this.props.vm.saveProjectSb3()}
                                projectId={this.props.projectId}
                                projectTitle={this.props.projectTitle}
                                stageHeight={this.props.vm.runtime.stageHeight}
                                stageWidth={this.props.vm.runtime.stageWidth}
                            />
                        )}
                    </SB3Downloader>
                )}
            </React.Fragment>
        );
    }
}

MenuBar.propTypes = {
    enableSeeInside: PropTypes.bool,
    onClickSeeInside: PropTypes.func,
    aboutMenuOpen: PropTypes.bool,
    accountMenuOpen: PropTypes.bool,
    authorId: PropTypes.oneOfType([PropTypes.string, PropTypes.bool]),
    authorThumbnailUrl: PropTypes.string,
    authorUsername: PropTypes.oneOfType([PropTypes.string, PropTypes.bool]),
    autoUpdateProject: PropTypes.func,
    guideShowsCommands: PropTypes.bool,
    canChangeLanguage: PropTypes.bool,
    canChangeTheme: PropTypes.bool,
    canCreateCopy: PropTypes.bool,
    canEditTitle: PropTypes.bool,
    canManageFiles: PropTypes.bool,
    canRemix: PropTypes.bool,
    canSave: PropTypes.bool,
    canShare: PropTypes.bool,
    className: PropTypes.string,
    errors: PropTypes.arrayOf(
        PropTypes.shape({
            sprite: PropTypes.string,
            error: PropTypes.string,
            id: PropTypes.number,
        }),
    ),
    errorsMenuOpen: PropTypes.bool,
    onClickErrors: PropTypes.func,
    onRequestCloseErrors: PropTypes.func,
    currentLocale: PropTypes.string.isRequired,
    editMenuOpen: PropTypes.bool,
    enableCommunity: PropTypes.bool,
    fileMenuOpen: PropTypes.bool,
    handleSaveProject: PropTypes.func,
    intl: intlShape,
    isPlayerOnly: PropTypes.bool,
    isRtl: PropTypes.bool,
    isShared: PropTypes.bool,
    isShowingProject: PropTypes.bool,
    isTotallyNormal: PropTypes.bool,
    isUpdating: PropTypes.bool,
    locale: PropTypes.string.isRequired,
    readOnly: PropTypes.bool,
    loginMenuOpen: PropTypes.bool,
    mode1920: PropTypes.bool,
    mode1990: PropTypes.bool,
    mode2020: PropTypes.bool,
    mode220022BC: PropTypes.bool,
    modeMenuOpen: PropTypes.bool,
    modeNow: PropTypes.bool,
    onClickAbout: PropTypes.oneOfType([
        PropTypes.func, // button mode: call this callback when the About button is clicked
        PropTypes.arrayOf(
            // menu mode: list of items in the About menu
            PropTypes.shape({
                title: PropTypes.string, // text for the menu item
                onClick: PropTypes.func, // call this callback when the menu item is clicked
            }),
        ),
    ]),
    onClickAccount: PropTypes.func,
    onClickAddonSettings: PropTypes.func,
    onClickDesktopSettings: PropTypes.func,
    onClickRestorePoints: PropTypes.func,
    onClickEdit: PropTypes.func,
    onClickFile: PropTypes.func,
    onClickLogin: PropTypes.func,
    onClickMode: PropTypes.func,
    onClickNewWindow: PropTypes.func,
    onClickRemix: PropTypes.func,
    onClickSave: PropTypes.func,
    onClickSaveAsCopy: PropTypes.func,
    onClickSettingsModal: PropTypes.func,
    onSetProjectTitle: PropTypes.func.isRequired,
    onLogOut: PropTypes.func,
    onOpenRegistration: PropTypes.func,
    onOpenTipLibrary: PropTypes.func,
    onProjectTelemetryEvent: PropTypes.func,
    onRequestCloseAbout: PropTypes.func,
    onRequestCloseAccount: PropTypes.func,
    onRequestCloseEdit: PropTypes.func,
    onRequestCloseFile: PropTypes.func,
    onRequestCloseLogin: PropTypes.func,
    onRequestCloseMode: PropTypes.func,
    onRequestOpenAbout: PropTypes.func,
    onSeeCommunity: PropTypes.func,
    onSetTimeTravelMode: PropTypes.func,
    onShare: PropTypes.func,
    onStartSelectingFileUpload: PropTypes.func,
    onToggleLoginOpen: PropTypes.func,
    projectId: PropTypes.string,
    projectTitle: PropTypes.string,
    renderLogin: PropTypes.func,
    sessionExists: PropTypes.bool,
    shouldSaveBeforeTransition: PropTypes.func,
    showSaveFilePicker: PropTypes.func,
    showComingSoon: PropTypes.bool,
    username: PropTypes.string,
    userOwnsProject: PropTypes.bool,
    vm: PropTypes.instanceOf(VM).isRequired,
};

MenuBar.defaultProps = {
    onShare: () => {},
    readOnly: false
};

const mapStateToProps = (state, ownProps) => {
    const loadingState = state.scratchGui.projectState.loadingState;
    const user =
        state.session && state.session.session && state.session.session.user;
    return {
        authorUsername: state.scratchGui.tw.author.username,
        authorThumbnailUrl: state.scratchGui.tw.author.thumbnail,
        projectId: state.scratchGui.projectState.projectId,
        aboutMenuOpen: aboutMenuOpen(state),
        accountMenuOpen: accountMenuOpen(state),
        currentLocale: state.locales.locale,
        fileMenuOpen: fileMenuOpen(state),
        editMenuOpen: editMenuOpen(state),
        errors: state.scratchGui.tw.compileErrors,
        errorsMenuOpen: errorsMenuOpen(state),
        isPlayerOnly: state.scratchGui.mode.isPlayerOnly,
        isRtl: state.locales.isRtl,
        isUpdating: getIsUpdating(loadingState),
        isShowingProject: getIsShowingProject(loadingState),
        locale: state.locales.locale,
        loginMenuOpen: loginMenuOpen(state),
        modeMenuOpen: modeMenuOpen(state),
        projectTitle: state.scratchGui.projectTitle,
        sessionExists:
            state.session && typeof state.session.session !== "undefined",
        username: user ? user.username : null,
        userOwnsProject:
            ownProps.authorUsername &&
            user &&
            ownProps.authorUsername === user.username,
        vm: state.scratchGui.vm,
        mode220022BC: isTimeTravel220022BC(state),
        mode1920: isTimeTravel1920(state),
        mode1990: isTimeTravel1990(state),
        mode2020: isTimeTravel2020(state),
        modeNow: isTimeTravelNow(state),
    };
};

const mapDispatchToProps = (dispatch) => ({
    onClickSeeInside: () => dispatch(setPlayer(false)),
    autoUpdateProject: () => dispatch(autoUpdateProject()),
    onOpenTipLibrary: () => dispatch(openTipsLibrary()),
    onClickAccount: () => dispatch(openAccountMenu()),
    onRequestCloseAccount: () => dispatch(closeAccountMenu()),
    onClickFile: () => dispatch(openFileMenu()),
    onRequestCloseFile: () => dispatch(closeFileMenu()),
    onClickEdit: () => dispatch(openEditMenu()),
    onRequestCloseEdit: () => dispatch(closeEditMenu()),
    onClickErrors: () => dispatch(openErrorsMenu()),
    onRequestCloseErrors: () => dispatch(closeErrorsMenu()),
    onClickLogin: () => dispatch(openLoginMenu()),
    onRequestCloseLogin: () => dispatch(closeLoginMenu()),
    onClickMode: () => dispatch(openModeMenu()),
    onRequestCloseMode: () => dispatch(closeModeMenu()),
    onRequestOpenAbout: () => dispatch(openAboutMenu()),
    onRequestCloseAbout: () => dispatch(closeAboutMenu()),
    onClickRestorePoints: () => dispatch(openRestorePointModal()),
    onClickSettingsModal: () => {
        dispatch(closeEditMenu());
        dispatch(openSettingsModal());
    },
    onClickRemix: () => dispatch(remixProject()),
    onClickSave: () => dispatch(manualUpdateProject()),
    onClickSaveAsCopy: () => dispatch(saveProjectAsCopy()),
    onSetProjectTitle: title => dispatch(setProjectTitle(title)),
    onSeeCommunity: () => dispatch(setPlayer(true)),
    onSetTimeTravelMode: (mode) => dispatch(setTimeTravel(mode)),
});

export default compose(
    injectIntl,
    MenuBarHOC,
    connect(mapStateToProps, mapDispatchToProps),
)(MenuBar);
