import PropTypes from 'prop-types';
import React from 'react';
import {PencilIcon} from 'lucide-react';
import {createPortal} from 'react-dom';

import VM from 'scratch-vm';

import SpriteLibrary from '../../containers/sprite-library.jsx';
import EditorResourceButton from '../editor-dock/editor-resource-button.jsx';
import SpriteSelectorComponent from '../sprite-selector/sprite-selector.jsx';
import StageSelector from '../../containers/stage-selector.jsx';
import AssetLoadingToast from './asset-loading-toast.jsx';
import {STAGE_DISPLAY_SIZES} from '../../lib/layout-constants';

import styles from './target-pane.css';

/*
 * Pane that contains the sprite selector, sprite info, stage selector,
 * and the new sprite, costume and backdrop buttons
 * @param {object} props Props for the component
 * @returns {React.Component} rendered component
 */
const TargetPane = ({
    editingTarget,
    fileInputRef,
    hoveredTarget,
    mobilePanel,
    spriteLibraryVisible,
    assetLoadNotice,
    onActivateBlocksTab,
    onChangeSpriteDirection,
    onChangeSpriteName,
    onChangeSpriteRotationStyle,
    onChangeSpriteSize,
    onChangeSpriteVisibility,
    onChangeSpriteX,
    onChangeSpriteY,
    onDeleteSprite,
    onDrop,
    onDuplicateSprite,
    onExportSprite,
    onEditStage,
    onFileUploadClick,
    onNewSpriteClick,
    onPaintSpriteClick,
    onRequestCloseSpriteLibrary,
    onSelectSprite,
    onSpriteUpload,
    onSurpriseSpriteClick,
    raiseSprites,
    readOnly,
    stage,
    stageSize,
    sprites,
    vm,
    ...componentProps
}) => (
    <div
        className={styles.targetPane}
        data-mobile-panel={mobilePanel}
        data-stage-selected={stage.id === editingTarget ? 'true' : 'false'}
        {...componentProps}
    >
        {createPortal(<AssetLoadingToast notice={assetLoadNotice} />, document.body)}

        <div className={styles.spriteSection}>
            <SpriteSelectorComponent
                editingTarget={editingTarget}
                hoveredTarget={hoveredTarget}
                mobileStandalone={mobilePanel === 'scene'}
                raised={raiseSprites}
                selectedId={editingTarget}
                readOnly={readOnly}
                spriteFileInput={fileInputRef}
                sprites={sprites}
                stageSize={stageSize}
                onChangeSpriteDirection={onChangeSpriteDirection}
                onChangeSpriteName={onChangeSpriteName}
                onChangeSpriteRotationStyle={onChangeSpriteRotationStyle}
                onChangeSpriteSize={onChangeSpriteSize}
                onChangeSpriteVisibility={onChangeSpriteVisibility}
                onChangeSpriteX={onChangeSpriteX}
                onChangeSpriteY={onChangeSpriteY}
                onDeleteSprite={onDeleteSprite}
                onDrop={onDrop}
                onDuplicateSprite={onDuplicateSprite}
                onExportSprite={onExportSprite}
                onFileUploadClick={onFileUploadClick}
                onNewSpriteClick={onNewSpriteClick}
                onPaintSpriteClick={onPaintSpriteClick}
                onSelectSprite={onSelectSprite}
                onSpriteUpload={onSpriteUpload}
                onSurpriseSpriteClick={onSurpriseSpriteClick}
            />
        </div>
        <div
            className={styles.stageSelectorWrapper}
            data-stage-info-area
        >
            {stage.id && <StageSelector
                asset={
                    stage.costume &&
                    stage.costume.asset
                }
                backdropCount={stage.costumeCount}
                backdropName={stage.costume && stage.costume.name}
                id={stage.id}
                standalone={mobilePanel === 'scene'}
                readOnly={readOnly}
                selected={stage.id === editingTarget}
                onSelect={onSelectSprite}
            />}
            {stage.id && !readOnly && <EditorResourceButton className={styles.backdropAction} kind="backdrop" />}
            <div className={styles.stageDetails}>
                <span>{'当前背景'}</span>
                <strong>{(stage.costume && stage.costume.name) || '暂无背景'}</strong>
                <span>{`${stage.costumeCount || 0} 个背景`}</span>
                <button
                    aria-label={readOnly ? '查看背景' : '编辑背景'}
                    disabled={!stage.id}
                    title={readOnly ? '查看背景' : '编辑背景'}
                    type="button"
                    onClick={onEditStage}
                >
                    <PencilIcon aria-hidden="true" />
                    <span>{readOnly ? '查看背景' : '编辑背景'}</span>
                </button>
            </div>
            {spriteLibraryVisible && !readOnly ? (
                <SpriteLibrary
                    vm={vm}
                    onActivateBlocksTab={onActivateBlocksTab}
                    onRequestClose={onRequestCloseSpriteLibrary}
                />
            ) : null}
        </div>
    </div>
);

const spriteShape = PropTypes.shape({
    costume: PropTypes.shape({
        // asset is defined in scratch-storage's Asset.js
        asset: PropTypes.object, // eslint-disable-line react/forbid-prop-types
        url: PropTypes.string,
        name: PropTypes.string.isRequired,
        // The following are optional because costumes uploaded from disk
        // will not have these properties available
        bitmapResolution: PropTypes.number,
        rotationCenterX: PropTypes.number,
        rotationCenterY: PropTypes.number
    }),
    costumeCount: PropTypes.number,
    direction: PropTypes.number,
    id: PropTypes.string,
    name: PropTypes.string,
    order: PropTypes.number,
    size: PropTypes.number,
    visibility: PropTypes.bool,
    x: PropTypes.number,
    y: PropTypes.number
});

TargetPane.propTypes = {
    assetLoadNotice: PropTypes.shape({
        assetType: PropTypes.oneOf(['backdrop', 'sprite']).isRequired,
        finished: PropTypes.number.isRequired,
        name: PropTypes.string.isRequired,
        status: PropTypes.oneOf(['loading', 'success', 'error']).isRequired,
        total: PropTypes.number.isRequired
    }),
    editingTarget: PropTypes.string,
    mobilePanel: PropTypes.oneOf(['blocks', 'scene']),
    extensionLibraryVisible: PropTypes.bool,
    fileInputRef: PropTypes.func,
    hoveredTarget: PropTypes.shape({
        hoveredSprite: PropTypes.string,
        receivedBlocks: PropTypes.bool
    }),
    onActivateBlocksTab: PropTypes.func.isRequired,
    onChangeSpriteDirection: PropTypes.func,
    onChangeSpriteName: PropTypes.func,
    onChangeSpriteRotationStyle: PropTypes.func,
    onChangeSpriteSize: PropTypes.func,
    onChangeSpriteVisibility: PropTypes.func,
    onChangeSpriteX: PropTypes.func,
    onChangeSpriteY: PropTypes.func,
    onDeleteSprite: PropTypes.func,
    onDrop: PropTypes.func,
    onDuplicateSprite: PropTypes.func,
    onExportSprite: PropTypes.func,
    onEditStage: PropTypes.func,
    onFileUploadClick: PropTypes.func,
    onNewSpriteClick: PropTypes.func,
    onPaintSpriteClick: PropTypes.func,
    onRequestCloseExtensionLibrary: PropTypes.func,
    onRequestCloseSpriteLibrary: PropTypes.func,
    onSelectSprite: PropTypes.func,
    onSpriteUpload: PropTypes.func,
    onSurpriseSpriteClick: PropTypes.func,
    raiseSprites: PropTypes.bool,
    readOnly: PropTypes.bool,
    spriteLibraryVisible: PropTypes.bool,
    sprites: PropTypes.objectOf(spriteShape),
    stage: spriteShape,
    stageSize: PropTypes.oneOf(Object.keys(STAGE_DISPLAY_SIZES)).isRequired,
    vm: PropTypes.instanceOf(VM)
};

export default TargetPane;
