import {Texture, SRGBColorSpace} from 'three';
import {assetBytes} from './planet-3d-model-assets';
import {textureImageInfo, validateTextureSize} from './planet-3d-image-info';

const abortError = () => Object.assign(new Error('已取消贴图载入'), {name: 'AbortError'});
const checkSignal = signal => {
    if (signal && signal.aborted) throw abortError();
};

const decodeLocalImage = (blob, signal) => {
    checkSignal(signal);
    if (typeof createImageBitmap === 'function') {
        return createImageBitmap(blob, {imageOrientation: 'flipY',
            premultiplyAlpha: 'none',
            colorSpaceConversion: 'none'});
    }
    return new Promise((resolve, reject) => {
        const image = new Image();
        const url = URL.createObjectURL(blob);
        let abort = null;
        const cleanup = () => {
            image.onload = null;
            image.onerror = null;
            if (signal) signal.removeEventListener('abort', abort);
            URL.revokeObjectURL(url);
        };
        abort = () => {
            cleanup();
            image.src = '';
            reject(abortError());
        };
        image.onload = () => {
            cleanup();
            resolve(image);
        };
        image.onerror = () => {
            cleanup();
            reject(new Error('无法解码贴图，请重新导入图片'));
        };
        if (signal) signal.addEventListener('abort', abort, {once: true});
        image.src = url;
    });
};

// Each call creates an independent image owner. Do not cache this Texture across
// different scene objects; applyMaterial consumes it and transfers image ownership.
export const parseTexture = async ({data, mime = '', signal}, {decodeImage = decodeLocalImage} = {}) => {
    checkSignal(signal);
    const info = textureImageInfo(data, mime);
    const bytes = assetBytes(data);
    let image;
    try {
        image = await decodeImage(new Blob([bytes], {type: info.mime}), signal);
        checkSignal(signal);
        validateTextureSize(image.width || image.naturalWidth, image.height || image.naturalHeight);
        const texture = new Texture(image);
        texture.colorSpace = SRGBColorSpace;
        // ImageBitmap does not honor Texture.flipY; decodeLocalImage flips it.
        texture.flipY = typeof image.close !== 'function';
        texture.needsUpdate = true;
        texture.userData.planet3dTextureMime = info.mime;
        return texture;
    } catch (error) {
        if (image && typeof image.close === 'function') image.close();
        throw error;
    }
};

export {disposeTexture} from './planet-3d-texture-assets';
