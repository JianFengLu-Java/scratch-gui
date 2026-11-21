import {STAGE_DISPLAY_SIZES} from '../lib/layout-constants.js';

const SET_STAGE_SIZE = 'scratch-gui/StageSize/SET_STAGE_SIZE';
const SET_DISPLAY_WIDTH = 'scratch-gui/StageSize/SET_DISPLAY_WIDTH';

const initialState = {
    stageSize: STAGE_DISPLAY_SIZES.full
};

const reducer = function (state, action) {
    if (typeof state === 'undefined') state = initialState;
    switch (action.type) {
    case SET_STAGE_SIZE:
        return {
            stageSize: action.stageSize
        };
    case SET_DISPLAY_WIDTH:
        return state.displayWidth === action.width ? state : {...state, displayWidth: action.width};
    default:
        return state;
    }
};

const setStageSize = function (stageSize) {
    return {
        type: SET_STAGE_SIZE,
        stageSize: stageSize
    };
};

const setStageDisplayWidth = width => ({type: SET_DISPLAY_WIDTH, width});

export {
    reducer as default,
    initialState as stageSizeInitialState,
    setStageSize,
    setStageDisplayWidth
};
