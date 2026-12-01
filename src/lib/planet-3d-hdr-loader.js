import {
    DataTexture, EquirectangularReflectionMapping, HalfFloatType, LinearFilter, LinearSRGBColorSpace, RGBAFormat
} from 'three';
import {HDRLoader} from 'three/examples/jsm/loaders/HDRLoader.js';
import {assetBytes} from './planet-3d-model-assets';
import {hdrImageInfo} from './planet-3d-hdr-info';

const cancelled = signal => {
    if (signal && signal.aborted) throw Object.assign(new Error('HDR 载入已取消'), {name: 'AbortError'});
};
const invalidPixels = () => new Error('HDR 像素数据不完整或 RLE 编码无效');

// HDRLoader intentionally accepts flat buffers. Validate their complete size,
// and every modern RLE run, before it can allocate the decoded float texture.
export const validateHDRPixels = (bytes, info) => {
    const {width, height, dataOffset} = info;
    let offset = dataOffset;
    const rle = width >= 8 && bytes[offset] === 2 && bytes[offset + 1] === 2 && !(bytes[offset + 2] & 0x80);
    if (!rle) {
        if (bytes.length - offset !== width * height * 4) throw invalidPixels();
        return;
    }
    for (let row = 0; row < height; row++) {
        if (offset + 4 > bytes.length || bytes[offset] !== 2 || bytes[offset + 1] !== 2 ||
            ((bytes[offset + 2] << 8) | bytes[offset + 3]) !== width) throw invalidPixels();
        offset += 4;
        for (let channel = 0; channel < 4; channel++) {
            let written = 0;
            while (written < width) {
                if (offset >= bytes.length) throw invalidPixels();
                const code = bytes[offset++];
                const count = code > 128 ? code - 128 : code;
                if (!count || written + count > width) throw invalidPixels();
                const length = code > 128 ? 1 : count;
                if (offset + length > bytes.length) throw invalidPixels();
                offset += length;
                written += count;
            }
        }
    }
    if (offset !== bytes.length) throw invalidPixels();
};

export const parseHDR = async ({data, signal}, options = {}) => {
    cancelled(signal);
    const bytes = assetBytes(data);
    const info = hdrImageInfo(bytes);
    validateHDRPixels(bytes, info);
    await Promise.resolve();
    cancelled(signal);
    let texture;
    try {
        const loader = options.createLoader ? options.createLoader() : new HDRLoader().setDataType(HalfFloatType);
        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        const parsed = loader.parse(buffer);
        if (parsed.width !== info.width || parsed.height !== info.height ||
            parsed.type !== HalfFloatType || !(parsed.data instanceof Uint16Array) ||
            parsed.data.length !== info.width * info.height * 4) throw invalidPixels();
        texture = options.createTexture ? options.createTexture(parsed) :
            new DataTexture(parsed.data, parsed.width, parsed.height, RGBAFormat, HalfFloatType);
        texture.mapping = EquirectangularReflectionMapping;
        texture.colorSpace = LinearSRGBColorSpace;
        texture.minFilter = LinearFilter;
        texture.magFilter = LinearFilter;
        texture.generateMipmaps = false;
        texture.flipY = true;
        texture.needsUpdate = true;
        texture.userData.planet3dHDR = {width: info.width, height: info.height, format: info.format};
        cancelled(signal);
        return texture;
    } catch (error) {
        if (texture) texture.dispose();
        if (error.name === 'AbortError') throw error;
        throw new Error(`HDR 解析失败：${error.message || '文件无效'}`);
    }
};
