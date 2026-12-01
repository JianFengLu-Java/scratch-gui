import {assetBytes, MAX_MODEL_LIBRARY_BYTES} from './planet-3d-model-assets';

export const MAX_HDR_EDGE = 4096;
export const MAX_HDR_PIXELS = 16 * 1024 * 1024;
const MAX_HEADER_BYTES = 16 * 1024;
const invalid = () => new Error('HDR 文件无效，请选择 RGBE 格式的 .hdr 环境贴图');

export const validateHDRSize = (width, height) => {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw invalid();
    if (width > MAX_HDR_EDGE || height > MAX_HDR_EDGE || width * height > MAX_HDR_PIXELS) {
        throw new Error('HDR 边长不能超过 4096，像素总量不能超过 1600 万');
    }
    return {width, height};
};

// Match the installed Three HDRLoader's supported RGBE ordering, but bound
// header scanning and dimensions before any decoded pixel buffer is allocated.
// The renderer's loader separately validates the complete RGBE/RLE pixel stream.
export const hdrImageInfo = data => {
    const bytes = assetBytes(data);
    if (!bytes.length || bytes.length > MAX_MODEL_LIBRARY_BYTES) throw new Error('HDR 文件不能超过 8 MB');
    let offset = 0;
    let format = '';
    const header = [];
    while (offset < bytes.length && offset < MAX_HEADER_BYTES) {
        const start = offset;
        while (offset < bytes.length && offset < MAX_HEADER_BYTES && bytes[offset] !== 10) offset++;
        if (offset >= bytes.length || offset >= MAX_HEADER_BYTES || offset - start > 1024) {
            throw new Error('HDR 文件头过长或不完整');
        }
        const raw = String.fromCharCode(...bytes.subarray(start, ++offset));
        const line = raw.replace(/\r?\n$/, '');
        header.push(raw);
        if (start === 0) {
            if (!/^#\?(?:RADIANCE|RGBE)$/.test(line)) throw invalid();
            continue;
        }
        if (line.startsWith('#') || !line.trim()) continue;
        const formatMatch = /^\s*FORMAT=(\S+)\s*$/.exec(line);
        if (formatMatch) {
            if (formatMatch[1] !== '32-bit_rle_rgbe' || (format && format !== formatMatch[1])) {
                throw new Error('仅支持 FORMAT=32-bit_rle_rgbe 的 RGBE HDR 文件');
            }
            format = formatMatch[1];
            continue;
        }
        const dimensions = /^\s*-Y\s+(\d+)\s+\+X\s+(\d+)\s*$/.exec(line);
        if (dimensions) {
            if (!format || offset >= bytes.length) throw invalid();
            return {...validateHDRSize(Number(dimensions[2]), Number(dimensions[1])),
                format,
                dataOffset: offset,
                header: header.join('')};
        }
        if (/^[+-][XY]\s/.test(line.trim())) throw new Error('HDR 仅支持 -Y 高度 +X 宽度的像素排列');
    }
    throw invalid();
};
