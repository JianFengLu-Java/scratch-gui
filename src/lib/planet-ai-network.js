import {rewriteExtensionURL} from './planet-extension-mirror';
import {enableExtension} from './planet-extension-management';

export const READ_URL = 'network.read_url';
export const IMPORT_URL = 'extensions.import_url';

export const httpsURL = value => {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 2048) {
        throw new Error('请输入不含登录信息的 HTTPS 地址');
    }
    return url.href;
};

export const readURL = async (vm, value, signal, byteLimit = 10000) => {
    const url = httpsURL(value);
    if (!await vm.securityManager.canFetch(url)) throw new Error('编辑器未允许访问该地址');
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal && signal.aborted) abort();
    if (signal) signal.addEventListener('abort', abort);
    const timeout = setTimeout(abort, 15000);
    try {
        const response = await fetch(await rewriteExtensionURL(url), {
            credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: controller.signal
        });
        if (!response.ok) throw new Error(`读取失败（HTTP ${response.status}）`);
        if (!response.body) return {url, text: '', truncated: false};
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let remaining = byteLimit;
        let text = '';
        while (true) {
            const {done, value: chunk} = await reader.read();
            if (done) return {url, text: text + decoder.decode(), truncated: false};
            text += decoder.decode(chunk.subarray(0, remaining), {stream: true});
            remaining -= chunk.length;
            if (remaining < 0) {
                await reader.cancel();
                return {url, text: text + decoder.decode(), truncated: true};
            }
        }
    } finally {
        clearTimeout(timeout);
        if (signal) signal.removeEventListener('abort', abort);
    }
};

export const importExtensionURL = async (vm, value, checkTarget) => {
    const url = httpsURL(value);
    const rewritten = await rewriteExtensionURL(url);
    const registeredIds = () => Object.entries(vm.extensionManager.getExtensionURLs())
        .filter(([, source]) => source === url || source === rewritten).map(([id]) => id);
    if (!registeredIds().length) {
        if (!await vm.securityManager.canLoadExtensionFromProject(url)) throw new Error('编辑器未允许引入该扩展');
        checkTarget();
        await enableExtension(vm, url, url);
        // Sandboxed workers can report script initialization before their getInfo RPC returns.
        const deadline = Date.now() + 3000;
        while (!registeredIds().length && Date.now() < deadline) {
            await new Promise(done => setTimeout(done, 30));
        }
    }
    const ids = registeredIds();
    if (!ids.length) throw new Error('URL 未注册可用的扩展');
    for (const id of ids) await enableExtension(vm, id, url);
    return ids;
};
