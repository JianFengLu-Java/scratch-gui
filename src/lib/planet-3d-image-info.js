import {assetBytes, MAX_MODEL_LIBRARY_BYTES} from './planet-3d-model-assets';

export const MAX_TEXTURE_EDGE = 4096;
export const MAX_TEXTURE_PIXELS = 16 * 1024 * 1024;
const text = (bytes, offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));
const sizeError = () => new Error('贴图边长不能超过 4096，像素总量不能超过 1600 万');
const invalid = () => new Error('贴图文件无效或损坏，请选择 PNG、JPEG 或 WebP 图片');

export const validateTextureSize = (width, height) => {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw invalid();
    if (width > MAX_TEXTURE_EDGE || height > MAX_TEXTURE_EDGE || width * height > MAX_TEXTURE_PIXELS) {
        throw sizeError();
    }
    return {width, height};
};

// Inspect dimensions before browser decoding, so an undersized compressed file
// cannot allocate an unexpectedly large image. Actual decoding still validates it.
export const textureImageInfo = (data, mime = '') => {
    const bytes = assetBytes(data);
    if (!bytes.length || bytes.byteLength > MAX_MODEL_LIBRARY_BYTES) throw new Error('贴图文件不能超过 8 MB');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let format;
    let width;
    let height;
    if (bytes.length >= 24 && text(bytes, 0, 8) === '\x89PNG\r\n\x1a\n' && text(bytes, 12, 4) === 'IHDR') {
        format = 'image/png';
        width = view.getUint32(16);
        height = view.getUint32(20);
    } else if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
        format = 'image/jpeg';
        let offset = 2;
        while (offset < bytes.length) {
            if (bytes[offset++] !== 0xff) throw invalid();
            while (bytes[offset] === 0xff) offset++;
            const marker = bytes[offset++];
            if ([0xd9, 0xda].includes(marker)) break;
            if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
            if (offset + 2 > bytes.length) throw invalid();
            const length = view.getUint16(offset);
            if (length < 2 || offset + length > bytes.length) throw invalid();
            if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
                if (length < 8) throw invalid();
                height = view.getUint16(offset + 3);
                width = view.getUint16(offset + 5);
                break;
            }
            offset += length;
        }
    } else if (bytes.length >= 20 && text(bytes, 0, 4) === 'RIFF' && text(bytes, 8, 4) === 'WEBP') {
        format = 'image/webp';
        const end = view.getUint32(4, true) + 8;
        if (end > bytes.length || end < 20) throw invalid();
        let offset = 12;
        while (offset + 8 <= end) {
            const type = text(bytes, offset, 4);
            const length = view.getUint32(offset + 4, true);
            const start = offset + 8;
            if (start + length > end) throw invalid();
            if (type === 'VP8X' && length >= 10) {
                width = 1 + bytes[start + 4] + (bytes[start + 5] << 8) + (bytes[start + 6] << 16);
                height = 1 + bytes[start + 7] + (bytes[start + 8] << 8) + (bytes[start + 9] << 16);
                break;
            }
            if (type === 'VP8L' && length >= 5 && bytes[start] === 0x2f) {
                const packed = view.getUint32(start + 1, true);
                width = 1 + (packed & 0x3fff);
                height = 1 + ((packed >>> 14) & 0x3fff);
                break;
            }
            if (type === 'VP8 ' && length >= 10 && bytes[start + 3] === 0x9d &&
                bytes[start + 4] === 0x01 && bytes[start + 5] === 0x2a) {
                width = view.getUint16(start + 6, true) & 0x3fff;
                height = view.getUint16(start + 8, true) & 0x3fff;
                break;
            }
            offset = start + length + (length % 2);
        }
    } else throw invalid();
    const requested = mime === 'image/jpg' ? 'image/jpeg' : mime;
    if (requested && requested !== format) throw new Error('贴图类型与文件内容不一致');
    return {mime: format, ...validateTextureSize(width, height), bytes: bytes.byteLength};
};
