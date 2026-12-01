// Extract declarative metadata without starting peripherals, running getInfo, or registering extensions.
const fs = require('fs');
const path = require('path');
const extract = require('../src/lib/planet-ai-extension-metadata');
const sources = {
    planet3d: '../src/lib/planet-3d-extension.js',
    planetrooms: '../src/lib/planet-game-rooms.js',
    planetachievement: '../src/lib/planet-achievement-extension.js',
    ...Object.fromEntries(Object.entries({
        pen: 'pen',
        music: 'music',
        microbit: 'microbit',
        boost: 'boost',
        wedo2: 'wedo2',
        ev3: 'ev3',
        makeymakey: 'makeymakey',
        gdxfor: 'gdx_for',
        translate: 'translate',
        text2speech: 'text2speech',
        videoSensing: 'video_sensing'
    }).map(([id, directory]) => [id, `scratch-vm/src/extensions/scratch3_${directory}`])),
    tw: 'scratch-vm/src/extensions/tw'
};
const catalog = [];
for (const [id, source] of Object.entries(sources)) {
    const file = require.resolve(source);
    const rows = extract(fs.readFileSync(file, 'utf8'), id);
    if (!rows.length) throw new Error(`No block definitions in ${file}`);
    catalog.push(...rows);
}
fs.writeFileSync(path.join(__dirname, '../src/lib/planet-ai-extension-blocks.json'),
    `[\n${catalog.map(row => JSON.stringify(row)).join(',\n')}\n]\n`);
