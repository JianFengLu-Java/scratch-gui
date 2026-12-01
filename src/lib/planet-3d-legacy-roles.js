// Fingerprints and exact bytes verified against the archived native-role probe:
// output/tw-3d-environment-20261201/environment-roles-no-blocks.sb3.
const labels = {scene: '场景', camera: '相机', model: '模型', light: '光源'};
const icons = {
    scene: ['88f38ffea6fe0f769ade693ed0a32717', '#4b75a8',
        '<path d="M17 20h46v34H17zM28 64h24M40 54v10"/>'],
    camera: ['192c0f71b7fb0bd3ede2b8c6ec88c5c6', '#26856b',
        '<path d="M16 25h35v31H16zM51 34l14-8v29l-14-8Z"/>'],
    model: ['bb29a93541cebf02259105db58ff5815', '#247b9e',
        '<path d="m40 14 25 14v26L40 68 15 54V28Zm-25 14 25 14 25-14M40 42v26"/>'],
    light: ['6594375fa8915f61467aab3761131b69', '#a77818', '<circle cx="40" cy="40" r="13"/>' +
        '<path d="M40 12v8m0 40v8M12 40h8m40 0h8M20 20l6 6m28 28 6 6M20 60l6-6m28-28 6-6"/>']
};
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const empty = value => record(value) && Object.keys(value).length === 0;
const bytesFor = asset => {
    const data = asset && asset.data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    return null;
};
const blocksFor = target => target && target.blocks && (target.blocks._blocks || target.blocks);
const nameFor = target => (typeof target.getName === 'function' ? target.getName() :
    (target.sprite && target.sprite.name) || target.name);
const costumesFor = target => (typeof target.getCostumes === 'function' ? target.getCostumes() :
    (target.sprite && target.sprite.costumes) || target.costumes);
const soundsFor = target => (typeof target.getSounds === 'function' ? target.getSounds() :
    (target.sprite && target.sprite.sounds) || target.sounds);

const originalSVG = (costume, kind, data) => {
    const [assetId, background, shape] = icons[kind];
    if (costume.assetId !== assetId || costume.bitmapResolution !== 1 ||
        costume.rotationCenterX !== 40 || costume.rotationCenterY !== 40) return false;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80">' +
        `<rect width="80" height="80" rx="16" fill="${background}"/>` +
        `<g fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${shape}</g>` +
        '</svg>';
    return data.length === svg.length && data.every((value, index) => value === svg.charCodeAt(index));
};
const generatedPNG = (costume, extension, data) => {
    const marker = extension.thumbnail;
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    if (!record(marker) || marker.version !== 1 || marker.assetId !== costume.assetId ||
        marker.name !== costume.name || data.length < 24 || data.length > 256 * 1024 ||
        !signature.every((value, index) => data[index] === value) ||
        String.fromCharCode(...data.subarray(12, 16)) !== 'IHDR') return false;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    return width > 0 && width <= 512 && height > 0 && height <= 512 && costume.bitmapResolution === 2 &&
        costume.rotationCenterX === width / 2 && costume.rotationCenterY === height / 2;
};
const placeholder = target => {
    if (!target || target.isOriginal !== true || target.isStage || target.visible !== false) return false;
    const storage = target.extensionStorage;
    const extension = storage && storage.planet3d;
    const binding = extension && extension.binding;
    if (!record(binding) || binding.version !== 1 || !own(labels, binding.kind) ||
        typeof binding.name !== 'string' || !binding.name || binding.name !== binding.name.trim() ||
        binding.name.length > 128 || nameFor(target) !== `${labels[binding.kind]} · ${binding.name}`) return false;
    // Unknown extension content might belong to the author, even without blocks.
    if (Object.keys(storage).some(key => key !== 'planet3d') ||
        Object.keys(extension).some(key => !['binding', 'thumbnail'].includes(key))) return false;
    if (!empty(blocksFor(target)) || !empty(target.comments) || !empty(target.variables) ||
        (target.lists && !empty(target.lists))) return false;
    const sounds = soundsFor(target);
    const costumes = costumesFor(target);
    if (!Array.isArray(sounds) || sounds.length || !Array.isArray(costumes) || costumes.length !== 1) return false;
    const costume = costumes[0];
    const data = bytesFor(costume.asset);
    if (!data || costume.broken || !/^[a-f0-9]{32}$/.test(costume.assetId) ||
        costume.name !== labels[binding.kind] ||
        !costume.asset || costume.asset.assetId !== costume.assetId) return false;
    if (costume.dataFormat === 'svg') return originalSVG(costume, binding.kind, data);
    return costume.dataFormat === 'png' && generatedPNG(costume, extension, data);
};
const containsName = (value, name) => {
    const pending = [value];
    const seen = new Set();
    while (pending.length) {
        const current = pending.pop();
        if (current === name) return true;
        if (!current || typeof current !== 'object' || seen.has(current)) continue;
        seen.add(current);
        pending.push(...Object.values(current));
    }
    return false;
};

// Detection only. The manager must explicitly ask the VM to delete selected
// candidates, and re-run this detector immediately before each deletion.
export const legacyPlaceholders = runtime => {
    const targets = runtime && Array.isArray(runtime.targets) ? runtime.targets : [];
    return targets.filter(target => {
        try {
            if (!placeholder(target)) return false;
            const name = nameFor(target);
            return !targets.some(other => other !== target &&
                Object.values(blocksFor(other) || {}).some(block => containsName(block && block.fields, name)));
        } catch (error) {
            return false;
        }
    });
};

export default legacyPlaceholders;
