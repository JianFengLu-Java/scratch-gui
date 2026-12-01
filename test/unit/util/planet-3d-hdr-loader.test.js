import {
    DataTexture, DataUtils, EquirectangularReflectionMapping, HalfFloatType, LinearFilter, LinearSRGBColorSpace
} from 'three';
import {parseHDR} from '../../../src/lib/planet-3d-hdr-loader';

const bytes = (width, height, pixels) => {
    const header = new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`);
    const result = new Uint8Array(header.length + pixels.length);
    result.set(header); result.set(pixels, header.length);
    return result;
};
const flat = () => bytes(2, 1, [128, 64, 32, 129, 32, 64, 128, 128]);
const scanline = (width = 8) => [2, 2, width >> 8, width & 255, 128 + width, 128,
    128 + width, 64, 128 + width, 32, 128 + width, 129];

test('the actual Three HDRLoader decodes RGBE into an independent HalfFloat environment Texture', async () => {
    const texture = await parseHDR({data: flat()});
    expect(texture.isDataTexture).toBe(true);
    expect(texture.image.width).toBe(2);
    expect(texture.image.height).toBe(1);
    expect(texture.image.data).toBeInstanceOf(Uint16Array);
    expect(texture.image.data).toHaveLength(8);
    expect(DataUtils.fromHalfFloat(texture.image.data[0])).toBeGreaterThan(1);
    expect(DataUtils.fromHalfFloat(texture.image.data[3])).toBe(1);
    expect(texture.type).toBe(HalfFloatType);
    expect(texture.mapping).toBe(EquirectangularReflectionMapping);
    expect(texture.colorSpace).toBe(LinearSRGBColorSpace);
    expect(texture.minFilter).toBe(LinearFilter);
    expect(texture.magFilter).toBe(LinearFilter);
    expect(texture.generateMipmaps).toBe(false);
    expect(texture.flipY).toBe(true);
    texture.dispose();
});

test('modern RGBE scanlines decode RLE runs and literal channel packets', async () => {
    const run = await parseHDR({data: bytes(8, 2, [...scanline(), ...scanline()])});
    expect(run.image.data).toHaveLength(8 * 2 * 4);
    const literal = [2, 2, 0, 8];
    for (const value of [128, 64, 32, 129]) literal.push(8, ...new Array(8).fill(value));
    const raw = await parseHDR({data: bytes(8, 1, literal)});
    expect(raw.image.data.slice(0, 4)).toEqual(run.image.data.slice(0, 4));
    run.dispose(); raw.dispose();
});

test('strict payload validation rejects truncation, trailing data, bad runs and width mismatch', async () => {
    const short = flat().slice(0, -1);
    const extra = new Uint8Array([...flat(), 0]);
    const invalidRun = scanline(); invalidRun[4] = 0;
    const overflow = scanline(); overflow[4] = 137;
    const mismatch = scanline(); mismatch[3] = 7;
    for (const data of [short, extra, bytes(8, 1, invalidRun), bytes(8, 1, overflow),
        bytes(8, 1, mismatch), bytes(8, 2, scanline()), bytes(8, 1, scanline().slice(0, -1))]) {
        await expect(parseHDR({data})).rejects.toThrow('像素数据');
    }
});

test('header and dimension validation occurs before any decoder or texture allocation', async () => {
    const loader = {parse: jest.fn()}, createLoader = jest.fn(() => loader), createTexture = jest.fn();
    await expect(parseHDR({data: bytes(4097, 1, [0])}, {createLoader, createTexture})).rejects.toThrow('4096');
    await expect(parseHDR({data: new TextEncoder().encode('not an HDR')}, {createLoader, createTexture}))
        .rejects.toThrow('HDR');
    expect(createLoader).not.toHaveBeenCalled();
    expect(createTexture).not.toHaveBeenCalled();
});

test('aborting during the asynchronous boundary prevents decoder work', async () => {
    const controller = new AbortController();
    const createLoader = jest.fn();
    const loading = parseHDR({data: flat(), signal: controller.signal}, {createLoader});
    controller.abort();
    await expect(loading).rejects.toMatchObject({name: 'AbortError'});
    expect(createLoader).not.toHaveBeenCalled();
});

test('late cancellation after allocation releases the independent HDR texture exactly once', async () => {
    const controller = new AbortController();
    let disposed;
    const createTexture = parsed => {
        const texture = new DataTexture(parsed.data, parsed.width, parsed.height);
        disposed = jest.spyOn(texture, 'dispose');
        controller.abort();
        return texture;
    };
    await expect(parseHDR({data: flat(), signal: controller.signal}, {createTexture}))
        .rejects.toMatchObject({name: 'AbortError'});
    expect(disposed).toHaveBeenCalledTimes(1);
});

test('malformed decoded dimensions cannot produce a partially valid GPU texture', async () => {
    const createTexture = jest.fn();
    await expect(parseHDR({data: flat()}, {createLoader: () => ({parse: () => ({width: 1, height: 1})}), createTexture}))
        .rejects.toThrow('HDR 解析失败');
    expect(createTexture).not.toHaveBeenCalled();
});
