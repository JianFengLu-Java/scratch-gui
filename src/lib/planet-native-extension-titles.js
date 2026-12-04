import {normalizeExtensionTitle} from './planet-extension-title';

const installed = new WeakSet();
const externalService = /^(?:extension\.\d+\.\d+|unsandboxed\.\d+\.[a-z0-9]+)$/i;

export const installNativeExtensionTitles = vm => {
    const manager = vm.extensionManager;
    if (installed.has(manager)) return;
    installed.add(manager);
    const prepareExtensionInfo = manager._prepareExtensionInfo.bind(manager);

    // Both native registration and refresh use this metadata hook. Internal
    // services use a separate naming convention, including managed releases.
    manager._prepareExtensionInfo = (service, info) => {
        const title = externalService.test(service) && normalizeExtensionTitle(info?.title);
        return prepareExtensionInfo(service, title ? {...info, name: title} : info);
    };
};
