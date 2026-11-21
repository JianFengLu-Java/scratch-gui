jest.mock('scratch-render-fonts', () => () => ({}), {virtual: true});
import VM from 'scratch-vm/src/virtual-machine';
import Storage from '@turbowarp/scratch-storage';
import fs from 'fs';
import path from 'path';
import JSZip from '@turbowarp/jszip';
import {loadPlanetProject} from '../../../src/lib/planet-project-loader';
import {createHash} from 'crypto';
import {publishCurrentProject} from '../../../src/lib/planet-work-publisher';
import {savePlanetCloudAutosave, rememberPlanetCloudState} from '../../../src/lib/planet-cloud-autosave';
import {clearPlanetSession} from '../../../src/lib/planet-session';

const ok = data => ({ok: true, status: 200, json: async () => ({code: 'OK', data})});

describe('save and publish uploads on a LAN HTTP origin', () => {
    const previous = {window: global.window, fetch: global.fetch, localStorage: global.localStorage};
    let uploads;
    let failUpload;
    let draft;
    let bodies;
    const save = files => savePlanetCloudAutosave({projectId: '10', files,
        getEditorSessionToken: async () => 'write-session',
        captureCover: async () => new File(['cover'], 'cover.png', {type: 'image/png'})});
    const form = {
        name: '手机作品', categoryId: '1001', tagIds: [], summary: '测试作品', instructions: '',
        sourceAccess: 'NO_REMIX', remixPolicy: 'FORBIDDEN', visibility: 'PUBLIC', versionType: 'RELEASE',
        stageWidth: 480, stageHeight: 360, notifyFollowers: false, copyrightAccepted: true
    };

    beforeEach(() => {
        clearPlanetSession();
        uploads = new Map();
        bodies = new Map();
        draft = null;
        rememberPlanetCloudState('10', {});
        failUpload = false;
        global.window = {crypto: {}, location: {pathname: '/create/10/editor'}};
        const keys = new Map();
        global.localStorage = {getItem: key => keys.get(key), setItem: (key, value) => keys.set(key, value),
            removeItem: key => keys.delete(key)};
        global.fetch = jest.fn(async (url, options = {}) => {
            if (url === '/backend-api/auth/user-session/refresh') {
                return ok({accessToken: 'test-token', tokenType: 'Bearer', expiresIn: 300});
            }
            if (url.startsWith('/backend-api/works/mine?')) return ok({items: []});
            if (url === '/backend-api/uploads/presign') {
                const payload = JSON.parse(options.body);
                const id = String(uploads.size + 1);
                uploads.set(id, payload);
                return ok({objectId: id, uploadUrl: `/api/v1/test-upload/${id}`, headers: {}});
            }
            if (url.startsWith('/backend-api/test-upload/')) {
                const id = url.split('/').pop();
                if (failUpload) return {ok: false, status: 503};
                const content = await options.body.arrayBuffer();
                bodies.set(id, content);
                expect(createHash('sha256').update(new Uint8Array(content)).digest('hex'))
                    .toBe(uploads.get(id).sha256);
                return {ok: true, headers: {get: () => `"${uploads.get(id).sha256}"`}};
            }
            if (/\/uploads\/\d+\/complete$/.test(url)) return ok({objectId: url.split('/')[3]});
            if (/\/uploads\/\d+$/.test(url) && options.method === 'DELETE') return ok(null);
            if (url === '/backend-api/projects/10/editor-session') return ok({sessionToken: 'write-session'});
            if (url === '/backend-api/projects/10/versions') return ok({id: '20'});
            if (url.startsWith('/backend-api/files/')) {
                return {ok: true, arrayBuffer: async () => bodies.get(url.split('/').pop())};
            }
            if (url === '/backend-api/projects/10/autosave') {
                if (!options.body) return ok(draft);
                const commit = JSON.parse(options.body);
                draft = {...commit, revision: commit.expectedRevision + 1,
                    assets: commit.assetObjectIds.map(objectId => ({objectId,
                        fileName: uploads.get(objectId).fileName, sha256: uploads.get(objectId).sha256})),
                    stageCoverSha256: commit.stageCoverObjectId ?
                        uploads.get(commit.stageCoverObjectId).sha256 : draft.stageCoverSha256};
                return ok(draft);
            }
            if (url === '/backend-api/projects/10') return ok({id: '10'});
            if (url === '/backend-api/works') return ok({id: '30'});
            if (url === '/backend-api/works/30/submit') return ok({id: '30', status: 'PENDING'});
            throw new Error(`Unexpected upload request: ${url}`);
        });
    });

    afterEach(() => {
        clearPlanetSession();
        Object.assign(global, previous);
    });

    test('uploads both files and submits a work with verified checksums and ETags', async () => {
        const result = await publishCurrentProject({
            projectId: '10', form, coverFile: new File(['cover'], 'cover.png', {type: 'image/png'}),
            serializeProject: async () => new Blob(['project']), onProgress: jest.fn(),
            session: {accessToken: 'test-token', tokenType: 'Bearer'}
        });
        expect(result.work.id).toBe('30');
        expect([...uploads.values()].map(upload => upload.purpose)).toEqual(['PROJECT_FILE', 'WORK_COVER']);
        expect(global.fetch).toHaveBeenCalledWith('/backend-api/works/30/submit',
            expect.objectContaining({headers: expect.objectContaining({'Idempotency-Key': expect.any(String)})}));
    });

    test('autosaves the project and stage cover with the same integrity checks on HTTP', async () => {
        await expect(save({'project.json': '{}'}))
            .resolves.toMatchObject({revision: 1});
        expect([...uploads.values()].map(upload => upload.purpose)).toEqual(['DRAFT_JSON', 'WORK_COVER']);
        expect(global.fetch).toHaveBeenCalledWith('/backend-api/projects/10/autosave',
            expect.objectContaining({headers: expect.objectContaining({'X-Editor-Session-Token': 'write-session'})}));
    });

    test.each(['presign', 'complete', 'autosave'])('refreshes a 401 at %s and completes autosave without reuploading files', async step => {
        const original = global.fetch;
        let rejected = false;
        let refreshes = 0;
        global.fetch = jest.fn(async (url, options = {}) => {
            if (url === '/backend-api/auth/user-session/refresh') {
                refreshes++;
                return ok({accessToken: `token-${refreshes}`, tokenType: 'Bearer', expiresIn: 300});
            }
            if (!rejected && url.endsWith(`/${step}`)) {
                rejected = true;
                return {ok: false, status: 401, json: async () => ({code: 'AUTH_REQUIRED'})};
            }
            if (rejected && options.headers && options.headers.Authorization) {
                expect(options.headers.Authorization).toBe('Bearer token-2');
            }
            return original(url, options);
        });
        await expect(save({'project.json': '{}'}))
            .resolves.toMatchObject({revision: 1});
        expect(rejected).toBe(true);
        expect(refreshes).toBe(2);
        expect(uploads.size).toBe(2);
        expect(global.fetch.mock.calls.filter(([, options]) => options && options.method === 'PUT' &&
            !options.headers.Authorization)).toHaveLength(2);
    });

    test('a block edit reuses every costume and sound and restores a complete SB3', async () => {
        const vm = new VM();
        vm.attachStorage(new Storage());
        await vm.loadProject(fs.readFileSync(path.join(__dirname, '../../fixtures/project1.sb3')));
        await save(vm.saveProjectSb3DontZip());
        const names = () => [...uploads.values()].map(upload => upload.fileName);
        expect(names().filter(name => name.endsWith('.svg'))).toHaveLength(3);
        expect(names().filter(name => name.endsWith('.wav'))).toHaveLength(2);
        const baseline = uploads.size;
        rememberPlanetCloudState('10', {}); // Reopen from the server, as in a fresh tab.
        await loadPlanetProject('10');
        vm.runtime.targets[1].blocks.createBlock({id: 'start', opcode: 'event_whenflagclicked',
            topLevel: true, parent: null, next: null, inputs: {}, fields: {}, shadow: false, x: 10, y: 10});
        const files = vm.saveProjectSb3DontZip();
        const project = JSON.parse(Buffer.from(files['project.json']).toString());
        expect(Object.values(project.targets[1].blocks)).toContainEqual(expect.objectContaining({opcode: 'event_whenflagclicked'}));
        await save(files);
        expect(names().slice(baseline)).toEqual(['project.json']);
        await save(files);
        expect(uploads.size).toBe(baseline + 1);

        const restored = await JSZip.loadAsync((await loadPlanetProject('10')).data);
        expect(Object.keys(restored.files).sort()).toEqual(Object.keys(files).sort());
        for (const name of Object.keys(files)) {
            expect(await restored.file(name).async('uint8array')).toEqual(new Uint8Array(files[name]));
        }
        const exported = await JSZip.loadAsync(await vm.saveProjectSb3('arraybuffer'));
        expect(Object.keys(exported.files).sort()).toEqual(Object.keys(restored.files).sort());
        vm.quit();

        const sound = project.targets[1].sounds[0];
        delete files[sound.md5ext];
        const edited = files[Object.keys(files).find(name => name.endsWith('.wav'))].slice();
        edited[edited.length - 1] ^= 1;
        sound.assetId = createHash('md5').update(edited).digest('hex');
        sound.md5ext = `${sound.assetId}.wav`;
        files[sound.md5ext] = edited;
        files['project.json'] = Buffer.from(JSON.stringify(project));
        const beforeSound = uploads.size;
        await save(files);
        expect(names().slice(beforeSound)).toEqual([sound.md5ext, 'project.json']);
        expect(draft.assets.map(asset => asset.fileName).sort())
            .toEqual(Object.keys(files).filter(name => name !== 'project.json').sort());
    });

    test('adding a sprite uploads its new costume, reuses its sound and restores the sprite', async () => {
        const vm = new VM();
        vm.attachStorage(new Storage());
        try {
            await vm.loadProject(fs.readFileSync(path.join(__dirname, '../../fixtures/project1.sb3')));
            await save(vm.saveProjectSb3DontZip());
            const before = uploads.size;
            const spriteZip = await JSZip.loadAsync(await vm.exportSprite(vm.runtime.targets[1].id, 'uint8array'));
            const sprite = JSON.parse(await spriteZip.file('sprite.json').async('string'));
            sprite.name = 'New sprite';
            const costume = sprite.costumes[0];
            const svg = await spriteZip.file(costume.md5ext).async('string') + '\n<!-- new costume -->';
            spriteZip.remove(costume.md5ext);
            costume.assetId = createHash('md5').update(svg).digest('hex');
            costume.md5ext = `${costume.assetId}.svg`;
            spriteZip.file(costume.md5ext, svg);
            spriteZip.file('sprite.json', JSON.stringify(sprite));
            await vm.addSprite(await spriteZip.generateAsync({type: 'arraybuffer'}));
            await save(vm.saveProjectSb3DontZip());

            expect([...uploads.values()].slice(before).map(item => item.fileName))
                .toEqual([costume.md5ext, 'project.json']);
            await vm.loadProject((await loadPlanetProject('10')).data);
            const restored = vm.runtime.targets.find(target => target.getName() === sprite.name);
            expect(restored.sprite.costumes[0].asset.assetId).toBe(costume.assetId);
            expect(restored.sprite.sounds[0].asset.assetId).toBe(sprite.sounds[0].assetId);
        } finally {
            vm.quit();
        }
    });

    test('failed incremental commit keeps the prior revision and retries only the missing asset', async () => {
        const files = {'project.json': '{}', 'a.svg': Buffer.from('existing')};
        await save(files);
        const first = draft;
        const request = global.fetch;
        const aborted = [];
        let reject = true;
        global.fetch = async (url, options = {}) => {
            if (url.endsWith('/autosave') && options.method === 'PUT' && reject) {
                reject = false;
                return {ok: false, status: 503, json: async () => ({message: 'retry'})};
            }
            if (options.method === 'DELETE') aborted.push(url.split('/').pop());
            return request(url, options);
        };
        files['b.wav'] = Buffer.from('new sound');
        files['project.json'] = '{"targets":[]}';
        await expect(save(files)).rejects.toThrow('retry');
        expect(draft).toBe(first);
        expect(aborted).toHaveLength(2);
        const beforeRetry = uploads.size;
        await save(files);
        expect([...uploads.values()].slice(beforeRetry).map(upload => upload.fileName))
            .toEqual(['b.wav', 'project.json']);
        expect(draft.revision).toBe(first.revision + 1);
    });

    test('cleans up a failed upload and never submits incomplete files', async () => {
        failUpload = true;
        await expect(publishCurrentProject({projectId: '10', form,
            coverFile: new File(['cover'], 'cover.png'), serializeProject: async () => new Blob(['project']),
            onProgress: jest.fn(), session: {accessToken: 'test-token'}})).rejects.toThrow('503');
        expect(global.fetch).toHaveBeenCalledWith('/backend-api/uploads/1', expect.objectContaining({method: 'DELETE'}));
        expect(global.fetch.mock.calls.some(([url]) => url.endsWith('/submit'))).toBe(false);
    });
});
