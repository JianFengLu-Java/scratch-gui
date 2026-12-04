import {EXTENSION_PREVIEW_CATEGORY_SELECTED, extensionPreviewChannel} from './planet-extension-preview-mode';
import {makeSandboxDocument, makeSandboxProgram} from './planet-extension-preview-sandbox';
import {DEFAULT_EXTENSION_TITLE, normalizeExtensionTitle} from './planet-extension-title';
import log from './log';

export const MAX_EXTENSION_SOURCE_BYTES = 256 * 1024;
const START_TIMEOUT = 8000;
const BLOCK_TIMEOUT = 3000;
const ARGUMENT_TYPES = ['string', 'number', 'Boolean', 'angle', 'color'];
const BLOCK_TYPES = ['command', 'reporter', 'Boolean'];
const ID = /^[a-z][a-z0-9]{0,63}$/;
const KEY = /^[a-z][a-z0-9_]{0,63}$/i;
const RESERVED = ['constructor', 'prototype', 'getInfo', ...Object.getOwnPropertyNames(Object.prototype)];

const isRecord = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const isKey = value => typeof value === 'string' && KEY.test(value) && !RESERVED.includes(value);
const isText = (value, limit) => typeof value === 'string' && value.trim() && value.length <= limit;
const isScalar = value => typeof value === 'boolean' || Number.isFinite(value) ||
    (typeof value === 'string' && value.length <= 16384);
const errorText = error => (typeof error === 'string' && error.trim() ? error.slice(0, 240) : '无法运行扩展');

const readMenus = menus => Object.fromEntries(Object.entries(menus).map(([name, definition]) => {
    const items = Array.isArray(definition) ? definition : definition?.items;
    if (!isKey(name) || !Array.isArray(items) || !items.length || items.length > 64) {
        throw new Error('预览仅支持包含 1–64 个选项的静态菜单');
    }
    const validItems = items.map(item => {
        if (isText(item, 160)) return item;
        if (isRecord(item) && isText(item.text, 160) && isScalar(item.value)) {
            return {text: item.text, value: item.value};
        }
        throw new Error('菜单选项必须包含文字和普通值');
    });
    return [name, {items: validItems, acceptReporters: definition.acceptReporters === true}];
}));

const readArguments = (args, menus) => Object.fromEntries(Object.entries(args).map(([key, arg]) => {
    if (!isKey(key) || !isRecord(arg) || !ARGUMENT_TYPES.includes(arg.type)) {
        throw new Error('预览参数支持文本、数字、布尔值、角度和颜色');
    }
    const value = {type: arg.type};
    if (isScalar(arg.defaultValue)) value.defaultValue = arg.defaultValue;
    if (typeof arg.menu === 'string' && Object.prototype.hasOwnProperty.call(menus, arg.menu)) {
        value.menu = arg.menu;
    } else if (Object.prototype.hasOwnProperty.call(arg, 'menu')) {
        throw new Error('积木引用了未声明的静态菜单');
    }
    return [key, value];
}));

export const readPreviewExtension = (info, extensionId, release = null, projectName = null) => {
    if (!isRecord(info) || typeof info.id !== 'string' || info.id !== extensionId) {
        throw new Error(`getInfo() 中的 id 必须是项目的扩展 ID：${extensionId}`);
    }
    const titleField = Object.prototype.hasOwnProperty.call(info, 'title') ? 'title' : 'name';
    const declaredTitle = normalizeExtensionTitle(info[titleField]);
    const fallback = normalizeExtensionTitle(release ? release.name : projectName, {legacy: true});
    const projectTitle = titleField === 'name' && declaredTitle === DEFAULT_EXTENSION_TITLE ? fallback : null;
    const publishedTitle = release?.title;
    let title = publishedTitle && publishedTitle !== DEFAULT_EXTENSION_TITLE ?
        publishedTitle : projectTitle ?? declaredTitle;
    if (!title && release && isText(info.name, 80)) {
        // Historic releases may contain titles that the older runtime ignored.
        const legacyName = normalizeExtensionTitle(info.name, {legacy: true});
        title = legacyName === DEFAULT_EXTENSION_TITLE && fallback ? fallback : legacyName || extensionId;
    }
    if (!title && publishedTitle) title = fallback ?? publishedTitle;
    if (!title) throw new Error(`getInfo() 中的 ${titleField} 必须为 1–80 个字符的单行纯文本`);
    if (!Array.isArray(info.blocks) || info.blocks.length > 64) {
        throw new Error('请定义最多 64 项积木');
    }
    const menus = readMenus(isRecord(info.menus) ? info.menus : {});
    if (Object.keys(menus).length > 32) throw new Error('预览最多支持 32 个静态菜单');
    const known = new Set();
    const blocks = info.blocks.map(block => {
        if (block === '---') return block;
        if (!isRecord(block) || !isKey(block.opcode) || known.has(block.opcode) ||
            !BLOCK_TYPES.includes(block.blockType) || !isText(block.text, 200)) {
            throw new Error('请定义指令、返回值或布尔积木，并提供唯一的操作名和积木文字');
        }
        known.add(block.opcode);
        const args = isRecord(block.arguments) ? block.arguments : {};
        if (Object.keys(args).length > 16) throw new Error('每个积木最多支持 16 个参数');
        return {
            blockType: block.blockType,
            opcode: block.opcode,
            text: block.text,
            arguments: readArguments(args, menus),
            disableMonitor: block.disableMonitor === true
        };
    });
    if (!known.size) throw new Error('请至少定义一个可试用的积木');
    return {id: info.id, name: title, menus, blocks, ...(!release && projectTitle ? {usesProjectName: true} : {})};
};

export const startExtensionSandbox = sourceCode => {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('aria-hidden', 'true');
    frame.hidden = true;
    frame.srcdoc = makeSandboxDocument(window.location.origin);

    const {port1, port2} = new MessageChannel();
    const pending = new Map();
    let nextId = 0;
    let closed = false;
    let startTimer;
    let rejectStartup;
    const dispose = () => {
        if (closed) return;
        closed = true;
        clearTimeout(startTimer);
        rejectStartup(new Error('扩展沙箱已停止'));
        for (const request of pending.values()) {
            clearTimeout(request.timer);
            request.reject(new Error('扩展预览已停止'));
        }
        pending.clear();
        port1.close();
        frame.remove();
        window.removeEventListener('pagehide', dispose);
    };

    const ready = new Promise((resolve, reject) => {
        rejectStartup = reject;
        startTimer = setTimeout(() => reject(new Error('扩展初始化超时，请检查注册代码或循环')), START_TIMEOUT);
        port1.onmessage = ({data}) => {
            if (!isRecord(data)) return;
            if (data.type === 'ready') {
                clearTimeout(startTimer);
                resolve(data.info);
            } else if (data.type === 'failed') {
                reject(new Error(errorText(data.error)));
                dispose();
            } else if (data.type === 'block' && pending.has(data.id)) {
                const request = pending.get(data.id);
                pending.delete(data.id);
                clearTimeout(request.timer);
                if (typeof data.error === 'string') {
                    request.reject(new Error(errorText(data.error)));
                } else if (typeof data.value === 'undefined' || data.value === null || isScalar(data.value)) {
                    request.resolve(data.value);
                } else {
                    request.reject(new Error('积木返回值必须为文本、数字或布尔值'));
                }
            }
        };
        frame.addEventListener('load', () => {
            if (!closed) {
                frame.contentWindow.postMessage({
                    type: 'PLANET_EXTENSION_PREVIEW_SANDBOX',
                    program: makeSandboxProgram(sourceCode)
                }, '*', [port2]);
            }
        }, {once: true});
        document.body.appendChild(frame);
        window.addEventListener('pagehide', dispose, {once: true});
    }).catch(error => {
        dispose();
        throw error;
    });

    const invoke = (opcode, args) => new Promise((resolve, reject) => {
        if (closed || pending.size >= 64) {
            reject(new Error('扩展预览繁忙或已停止'));
            return;
        }
        const id = ++nextId;
        const timer = setTimeout(() => {
            pending.delete(id);
            reject(new Error(`积木 ${opcode} 执行超时`));
            dispose();
        }, BLOCK_TIMEOUT);
        pending.set(id, {resolve, reject, timer});
        port1.postMessage({id, opcode, args});
    });
    return {ready, invoke, dispose};
};

export const registerSandboxExtension = (vm, details, sandbox, onRuntimeError) => new Promise((resolve, reject) => {
    if (vm.extensionManager.isBuiltinExtension(details.id) || vm.extensionManager.isExtensionLoaded(details.id)) {
        reject(new Error('扩展 ID 已存在'));
        return;
    }
    const handlers = details.blocks.filter(block => block !== '---').map(block => [block.opcode, args => {
        const input = Object.fromEntries(Object.keys(block.arguments).map(key => [
            key, isScalar(args?.[key]) ? args[key] : ''
        ]));
        return sandbox.invoke(block.opcode, input)
            .then(value => (block.blockType === 'Boolean' ? Boolean(value) : (value ?? '')))
            .catch(error => {
                log.warn('Extension preview block failed.', error);
                onRuntimeError(errorText(error.message));
                return block.blockType === 'Boolean' ? false : '';
            });
    }]);
    class PreviewExtension {
        constructor () {
            Object.assign(this, Object.fromEntries(handlers));
        }
        getInfo () {
            return details;
        }
    }
    let timer = null;
    const onExtensionAdded = category => {
        if (category.id !== details.id) return;
        clearTimeout(timer);
        vm.removeListener('EXTENSION_ADDED', onExtensionAdded);
        if (category.blocks && category.blocks.some(block => block && block.json)) {
            resolve();
        } else {
            reject(new Error('TW 未能创建可试用的积木'));
        }
    };
    timer = setTimeout(() => {
        vm.removeListener('EXTENSION_ADDED', onExtensionAdded);
        reject(new Error('TW 加载积木超时'));
    }, START_TIMEOUT);
    vm.addListener('EXTENSION_ADDED', onExtensionAdded);
    try {
        vm.extensionManager.addBuiltinExtension(details.id, PreviewExtension);
        vm.extensionManager.loadExtensionIdSync(details.id);
    } catch (error) {
        clearTimeout(timer);
        vm.removeListener('EXTENSION_ADDED', onExtensionAdded);
        reject(error);
    }
});

export const createExtensionPreviewProps = () => {
    const channel = extensionPreviewChannel;
    let vm;
    let ready = false;
    let started = false;
    let lastRuntimeError = null;
    const send = (type, data = {}) => window.parent.postMessage({type, channel, ...data}, window.location.origin);
    const reportRuntimeError = message => {
        if (message !== lastRuntimeError) {
            lastRuntimeError = message;
            send('PLANET_EXTENSION_PREVIEW_RUNTIME_ERROR', {message});
        }
    };
    const handleLoad = async event => {
        if (!ready || started || event.source !== window.parent || event.origin !== window.location.origin ||
            !event.data || event.data.channel !== channel || event.data.type !== 'PLANET_EXTENSION_PREVIEW_LOAD') {
            return;
        }
        started = true;
        const {sourceCode, extensionId, projectName} = event.data;
        let sandbox;
        try {
            if (typeof extensionId !== 'string' || !ID.test(extensionId)) throw new Error('项目扩展 ID 无效');
            if (typeof sourceCode !== 'string' || sourceCode.length > MAX_EXTENSION_SOURCE_BYTES ||
                !sourceCode.trim() ||
                new TextEncoder().encode(sourceCode).length > MAX_EXTENSION_SOURCE_BYTES) {
                throw new Error('请输入积木代码，大小上限为 256 KiB');
            }
            const {parse} = await import(/* webpackChunkName: "extension-preview-parser" */ 'acorn');
            parse(sourceCode, {ecmaVersion: 'latest', sourceType: 'script'});
            sandbox = startExtensionSandbox(sourceCode);
            const info = await sandbox.ready;
            const {usesProjectName, ...details} = readPreviewExtension(info, extensionId, null, projectName);
            await registerSandboxExtension(vm, details, sandbox, reportRuntimeError);
            vm.emit(EXTENSION_PREVIEW_CATEGORY_SELECTED, details.id);
            send('PLANET_EXTENSION_PREVIEW_RESULT', {
                success: true,
                title: details.name,
                usesProjectName: Boolean(usesProjectName)
            });
        } catch (error) {
            if (sandbox) sandbox.dispose();
            send('PLANET_EXTENSION_PREVIEW_RESULT', {success: false, message: errorText(error.message)});
        }
    };

    window.addEventListener('message', handleLoad);
    return {
        backpackVisible: false,
        canCreateCopy: false,
        canCreateNew: false,
        canEditTitle: false,
        canManageFiles: false,
        canRemix: false,
        canSave: false,
        canShare: false,
        canUseCloud: false,
        enableCommunity: false,
        hasCloudPermission: false,
        onVmInit: value => {
            vm = value;
        },
        onProjectLoaded: () => {
            if (ready || !vm) return;
            ready = true;
            send('PLANET_EXTENSION_PREVIEW_READY');
        },
        securityManager: {
            getSandboxMode: () => 'iframe',
            rewriteExtensionURL: () => {
                throw new Error('预览仅运行当前扩展项目的代码');
            },
            canLoadExtensionFromProject: () => Promise.resolve(false)
        }
    };
};
