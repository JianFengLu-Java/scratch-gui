import {createHash} from 'crypto';
import {legacyPlaceholders} from '../../../src/lib/planet-3d-legacy-roles';

// Exact SVG fixtures extracted from environment-roles-no-blocks.sb3. The hashes
// below are independent anchors for the four historical native-role costumes.
const labels = {scene: '场景', camera: '相机', model: '模型', light: '光源'};
const fixtures = {
    scene: ['88f38ffea6fe0f769ade693ed0a32717', '#4b75a8',
        '<path d="M17 20h46v34H17zM28 64h24M40 54v10"/>'],
    camera: ['192c0f71b7fb0bd3ede2b8c6ec88c5c6', '#26856b',
        '<path d="M16 25h35v31H16zM51 34l14-8v29l-14-8Z"/>'],
    model: ['bb29a93541cebf02259105db58ff5815', '#247b9e',
        '<path d="m40 14 25 14v26L40 68 15 54V28Zm-25 14 25 14 25-14M40 42v26"/>'],
    light: ['6594375fa8915f61467aab3761131b69', '#a77818', '<circle cx="40" cy="40" r="13"/>' +
        '<path d="M40 12v8m0 40v8M12 40h8m40 0h8M20 20l6 6m28 28 6 6M20 60l6-6m28-28 6-6"/>']
};
const legacy = (kind = 'model', name = 'cube') => {
    const [assetId, background, shape] = fixtures[kind];
    const text = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80">' +
        `<rect width="80" height="80" rx="16" fill="${background}"/>` +
        `<g fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${shape}</g>` +
        '</svg>';
    const data = new TextEncoder().encode(text);
    expect(createHash('md5').update(data)
        .digest('hex')).toBe(assetId);
    const costume = {name: labels[kind],
        assetId,
        dataFormat: 'svg',
        bitmapResolution: 1,
        rotationCenterX: 40,
        rotationCenterY: 40,
        asset: {assetId, data}};
    const target = {id: `${kind}:${name}`,
        isOriginal: true,
        isStage: false,
        visible: false,
        currentCostume: 0,
        blocks: {_blocks: {}},
        comments: {},
        variables: {},
        extensionStorage: {planet3d: {binding: {version: 1, kind, name}}},
        sprite: {name: `${labels[kind]} · ${name}`, costumes: [costume], sounds: []}};
    target.getName = () => target.sprite.name;
    target.getCostumes = () => target.sprite.costumes;
    target.getSounds = () => target.sprite.sounds;
    return target;
};
const pngRole = () => {
    const target = legacy();
    const data = new Uint8Array(Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6XcAAAAASUVORK5CYII=', 'base64'));
    const assetId = createHash('md5').update(data)
        .digest('hex');
    const costume = {name: '模型',
        dataFormat: 'png',
        bitmapResolution: 2,
        rotationCenterX: 0.5,
        rotationCenterY: 0.5,
        assetId,
        asset: {assetId, data}};
    target.sprite.costumes = [costume];
    target.extensionStorage.planet3d.thumbnail = {version: 1, assetId, name: '模型'};
    return target;
};
const detect = target => legacyPlaceholders({targets: [target]});

test('all four exact historical SVG costumes are eligible without modifying the runtime', () => {
    const targets = Object.keys(labels).map(kind => legacy(kind));
    const runtime = {targets};
    const before = JSON.stringify(runtime);
    expect(legacyPlaceholders(runtime)).toEqual(targets);
    expect(JSON.stringify(runtime)).toBe(before);
    expect(runtime.targets).toBe(targets);
    targets.forEach((target, index) => expect(runtime.targets[index]).toBe(target));
});

test('only original hidden roles with exact generated names and valid bindings qualify', () => {
    for (const modify of [target => {
        target.isOriginal = false;
    }, target => {
        target.isStage = true;
    },
    target => {
        target.visible = true;
    }, target => {
        target.sprite.name += ' renamed';
    },
    target => {
        target.extensionStorage.planet3d.binding.version = 2;
    },
    target => {
        target.extensionStorage.planet3d.binding.kind = 'other';
    },
    target => {
        target.extensionStorage.planet3d.binding.name = ' cube ';
    },
    target => {
        delete target.extensionStorage.planet3d.binding;
    }]) {
        const target = legacy();
        modify(target);
        expect(detect(target)).toEqual([]);
    }
});

test('scripts, comments, variables, lists, sounds or another costume protect authored roles', () => {
    for (const modify of [target => {
        target.blocks._blocks.flag = {opcode: 'event_whenflagclicked'};
    },
    target => {
        target.comments.note = {text: 'keep'};
    }, target => {
        target.variables.score = {value: 1};
    },
    target => {
        target.lists = {items: []};
    }, target => {
        target.sprite.sounds.push({name: 'pop'});
    },
    target => {
        target.sprite.costumes.push({...target.sprite.costumes[0], name: '作者造型'});
    },
    target => {
        target.extensionStorage.otherExtension = {important: true};
    },
    target => {
        target.extensionStorage.planet3d.custom = {important: true};
    }]) {
        const target = legacy();
        modify(target);
        expect(detect(target)).toEqual([]);
    }
});

test('SVG metadata alone cannot qualify missing, repainted, renamed or recentered costume bytes', () => {
    for (const modify of [costume => {
        delete costume.asset;
    }, costume => {
        delete costume.asset.data;
    },
    costume => {
        costume.assetId = 'f'.repeat(32);
    }, costume => {
        costume.asset.assetId = 'f'.repeat(32);
    },
    costume => {
        costume.asset.data[20] = 32;
    }, costume => {
        costume.name = '我的造型';
    },
    costume => {
        costume.rotationCenterX = 39;
    }, costume => {
        costume.bitmapResolution = 2;
    },
    costume => {
        costume.broken = {};
    }]) {
        const target = legacy();
        modify(target.sprite.costumes[0]);
        expect(detect(target)).toEqual([]);
    }
});

test('a generated PNG requires matching ownership, asset identity, dimensions and a centered bitmap', () => {
    const target = pngRole();
    expect(detect(target)).toEqual([target]);
    for (const modify of [role => {
        delete role.extensionStorage.planet3d.thumbnail;
    },
    role => {
        role.extensionStorage.planet3d.thumbnail.assetId = 'f'.repeat(32);
    },
    role => {
        role.extensionStorage.planet3d.thumbnail.name = 'painted';
    },
    role => {
        role.sprite.costumes[0].assetId = 'f'.repeat(32);
    },
    role => {
        role.sprite.costumes[0].asset.data[0] = 0;
    },
    role => {
        role.sprite.costumes[0].name = '用户造型';
    },
    role => {
        role.sprite.costumes[0].rotationCenterY = 1;
    },
    role => {
        role.sprite.costumes[0].asset.data = new Uint8Array([137, 80, 78, 71]);
    }]) {
        const role = pngRole();
        modify(role);
        expect(detect(role)).toEqual([]);
    }
});

test.each(['runtime', 'serialized', 'nested'])(
    'another role referencing a candidate name through %s block fields prevents deletion', format => {
        const candidate = legacy();
        const name = candidate.getName();
        const values = {runtime: {name: 'TOWARDS', value: name},
            serialized: [name, null],
            nested: {value: {literal: name}}};
        const other = {isStage: true, blocks: {_blocks: {point: {fields: {TOWARDS: values[format]}}}}};
        expect(legacyPlaceholders({targets: [candidate, other]})).toEqual([]);
    }
);

test('clone scripts count as references and unrelated names do not suppress other candidates', () => {
    const candidate = legacy('model', 'first');
    const other = legacy('camera', 'second');
    const clone = {isOriginal: false,
        blocks: {_blocks: {literal: {fields: {TEXT: {value: candidate.getName()}}}}}};
    expect(legacyPlaceholders({targets: [candidate, other, clone]})).toEqual([other]);
    clone.blocks._blocks.literal.fields.TEXT.value = 'unrelated';
    expect(legacyPlaceholders({targets: [candidate, other, clone]})).toEqual([candidate, other]);
});

test('serialized target collections and cyclic field data are read conservatively without mutation', () => {
    const candidate = legacy();
    candidate.name = candidate.getName();
    candidate.costumes = candidate.getCostumes();
    candidate.sounds = [];
    delete candidate.getName;
    delete candidate.getCostumes;
    delete candidate.getSounds;
    delete candidate.sprite;
    candidate.blocks = {};
    const field = {};
    field.self = field;
    const other = {blocks: {text: {fields: field}}};
    expect(legacyPlaceholders({targets: [candidate, other]})).toEqual([candidate]);
    field.value = candidate.name;
    expect(legacyPlaceholders({targets: [candidate, other]})).toEqual([]);
    expect(field.self).toBe(field);
    expect(legacyPlaceholders(null)).toEqual([]);
    expect(legacyPlaceholders({targets: [null, {}]})).toEqual([]);
});
