/** @jest-environment node */
import {
    fetchUserExtensionMetadata,
    fetchVerifiedUserExtensionCode,
    getUserExtensionReference,
    isUserExtensionAssetURL
} from '../../../src/lib/planet-user-extension-assets';

const canonical = '/backend-api/editor-assets/user-extensions/901/extension.js';
const originalFetch = global.fetch;
const reference = getUserExtensionReference(canonical);
const release = {
    id: '901',
    extensionId: 'planettest',
    authorId: '99',
    name: '测试插件',
    version: 1,
    sha256: 'a'.repeat(64),
    sizeBytes: 17,
    publishedAt: '2026-12-04T00:00:00Z',
    jsUrl: canonical
};

afterEach(() => {
    global.fetch = originalFetch;
});

describe('user extension release references', () => {
    test('normalizes relative, same-origin and platform alias links to an immutable reference', () => {
        const local = 'http://localhost:3000/create/editor.html';
        expect(getUserExtensionReference(canonical, local)).toEqual(reference);
        expect(getUserExtensionReference(
            'http://localhost:3000/api/v1/editor-assets/user-extensions/901/extension.js', local
        )).toEqual(reference);
        expect(getUserExtensionReference(
            `https://www.letcu.com${canonical}`, 'https://test.letcu.com/create/embed.html'
        )).toEqual(reference);
    });

    test.each(['tw-editor://localhost', 'http://tw-editor.localhost', 'https://tw-editor.localhost'])(
        'routes saved references through the isolated desktop bridge on %s', origin => {
            const desktop = `${origin}/create/editor.html`;
            for (const url of [canonical, `${origin}${canonical}`, `https://letcu.com${canonical}`,
                `https://www.letcu.com${canonical}`, `https://test.letcu.com${canonical}`]) {
                expect(getUserExtensionReference(url, desktop)).toEqual(reference);
            }
            for (const url of [`https://other.example${canonical}`, `tw-editor://other.example${canonical}`,
                `https://tw-editor.localhost.other.example${canonical}`]) {
                expect(getUserExtensionReference(url, desktop)).toBeNull();
            }
        });

    test('rejects bridge privileges on unrecognized custom schemes, hosts and ports', () => {
        for (const base of ['editor://localhost', 'tw-editor://other.example', 'tw-editor://localhost:5175',
            'http://tw-editor.localhost:5175', 'https://tw-editor.localhost.other.example']) {
            expect(getUserExtensionReference(`https://letcu.com${canonical}`, base)).toBeNull();
        }
        expect(getUserExtensionReference(canonical, 'tw-editor://other.example')).toBeNull();
        expect(getUserExtensionReference(`tw-editor://localhost${canonical}`, 'https://letcu.com')).toBeNull();
    });

    test('blocks reserved paths that could bypass version metadata or accidentally load native code', () => {
        const untrusted = [
            `https://unrelated.example${canonical}`,
            `${canonical}?delivery=proxy`,
            `${canonical}#fragment`,
            canonical.replace('user-extensions', 'user%2Dextensions'),
            `https://cdn.example/prefix/user-extension-releases/9/${'a'.repeat(64)}.js?signed=1`
        ];
        for (const path of untrusted) {
            expect(isUserExtensionAssetURL(path)).toBe(true);
            expect(getUserExtensionReference(path)).toBeNull();
        }
        expect(isUserExtensionAssetURL('https://extensions.turbowarp.org/example.js')).toBe(false);
    });
});

describe('user extension metadata contract', () => {
    test.each(['PENDING', 'APPROVED', 'REJECTED'])('allows %s releases using public metadata', async reviewStatus => {
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            json: () => ({code: 'OK', data: {...release, reviewStatus, securityStatus: 'PASSED'}})
        });
        const signal = new AbortController().signal;
        await expect(fetchUserExtensionMetadata(reference, signal)).resolves.toMatchObject({
            id: release.id,
            authorName: '作者 #99',
            publishedAt: release.publishedAt,
            title: null,
            jsUrl: canonical,
            reviewStatus,
            securityStatus: 'PASSED'
        });
        expect(global.fetch).toHaveBeenCalledWith(reference.metadataUrl, {
            credentials: 'omit', redirect: 'error', cache: 'no-store', signal
        });
    });

    test.each([
        ['  发布积木 < 10  ', '发布积木 < 10'],
        [null, null]
    ])('normalizes a published title and accepts historical null titles', async (title, expectedTitle) => {
        global.fetch = jest.fn().mockResolvedValue({ok: true, json: async () => ({
            code: 'OK',
            data: {...release, title, reviewStatus: 'PENDING'}
        })});
        await expect(fetchUserExtensionMetadata(reference, new AbortController().signal)).resolves.toMatchObject({
            title: expectedTitle,
            name: release.name
        });
    });

    test('rejects a malformed published title', async () => {
        global.fetch = jest.fn().mockResolvedValue({ok: true, json: async () => ({
            code: 'OK',
            data: {...release, title: '标题\n换行', reviewStatus: 'PENDING'}
        })});
        await expect(fetchUserExtensionMetadata(reference, new AbortController().signal))
            .rejects.toThrow('用户扩展发布标题无效');
    });

    test('rejects mismatched immutable references and unsupported release metadata', async () => {
        global.fetch = jest.fn()
            .mockResolvedValueOnce({
                ok: true,
                json: () => ({
                    code: 'OK',
                    data: {...release, reviewStatus: 'PENDING', jsUrl: canonical.replace('901', '902')}
                })
            })
            .mockResolvedValueOnce({
                ok: true,
                json: () => ({code: 'OK', data: {...release, reviewStatus: 'UNPUBLISHED'}})
            });
        const signal = new AbortController().signal;
        await expect(fetchUserExtensionMetadata(reference, signal)).rejects.toThrow('版本地址不一致');
        await expect(fetchUserExtensionMetadata(reference, signal)).rejects.toThrow('版本信息无效');
    });
});

describe('user extension artifact integrity', () => {
    test.each(['PENDING', 'BLOCKED', 'REVIEW_REQUIRED', 'UNKNOWN', null, undefined])(
        'does not fetch artifacts with security decision %s', async securityStatus => {
            global.fetch = jest.fn();
            await expect(fetchVerifiedUserExtensionCode(
                {...release, securityStatus}, new AbortController().signal
            )).rejects.toThrow('尚未通过安全检查');
            expect(global.fetch).not.toHaveBeenCalled();
        }
    );

    test('checks SHA-256 when browser SubtleCrypto is unavailable', async () => {
        const metadata = {
            jsUrl: canonical,
            sizeBytes: 3,
            securityStatus: 'PASSED',
            sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
        };
        global.fetch = jest.fn()
            .mockResolvedValueOnce({ok: true, arrayBuffer: () => Uint8Array.of(97, 98, 99).buffer})
            .mockResolvedValueOnce({ok: true, arrayBuffer: () => Uint8Array.of(97, 98, 100).buffer});
        const signal = new AbortController().signal;
        await expect(fetchVerifiedUserExtensionCode(metadata, signal)).resolves.toBe('abc');
        await expect(fetchVerifiedUserExtensionCode(metadata, signal)).rejects.toThrow('扩展代码校验失败');
    });
});
