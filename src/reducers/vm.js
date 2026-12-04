import VM from 'scratch-vm';
import {installGameRooms} from '../lib/planet-game-rooms';
import {installPlanetAchievements} from '../lib/planet-achievement-extension';
import {installPlanet3D} from '../lib/planet-3d-extension';
import {installExtensionManagement} from '../lib/planet-extension-management';
import {installNativeExtensionTitles} from '../lib/planet-native-extension-titles';
import {installUserExtensionRuntime} from '../lib/planet-user-extensions';
import storage from '../lib/storage';
import {MAXIMUM_CLOUD_VARIABLES} from '../lib/tw-cloud-limits';

const SET_VM = 'scratch-gui/vm/SET_VM';
const defaultVM = new VM();
installGameRooms(defaultVM);
installPlanetAchievements(defaultVM);
installPlanet3D(defaultVM);
installExtensionManagement(defaultVM);
installNativeExtensionTitles(defaultVM);
installUserExtensionRuntime(defaultVM);
defaultVM.setCompatibilityMode(true);
defaultVM.runtime.cloudOptions.limit = MAXIMUM_CLOUD_VARIABLES;
defaultVM.attachStorage(storage);
const initialState = defaultVM;

const reducer = function (state, action) {
    if (typeof state === 'undefined') state = initialState;
    switch (action.type) {
    case SET_VM:
        installGameRooms(action.vm);
        installPlanetAchievements(action.vm);
        installPlanet3D(action.vm);
        installExtensionManagement(action.vm);
        installNativeExtensionTitles(action.vm);
        installUserExtensionRuntime(action.vm);
        return action.vm;
    default:
        return state;
    }
};
const setVM = function (vm) {
    return {
        type: SET_VM,
        vm: vm
    };
};

export {
    reducer as default,
    initialState as vmInitialState,
    setVM
};
