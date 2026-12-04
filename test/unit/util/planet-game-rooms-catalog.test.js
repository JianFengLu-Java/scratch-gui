import {GameRooms} from '../../../src/lib/planet-game-rooms';
import catalog from '../../../src/lib/planet-ai-extension-blocks.json';

jest.mock('../../../src/lib/planet-project-platform', () => ({ROOMS_EXTENSION_ID: 'planetrooms'}));

test('the AI editor can discover every multiplayer management and recovery block with matching inputs', () => {
    const info = GameRooms.prototype.getInfo();
    const expected = info.blocks.filter(block => block.opcode && !block.hideFromPalette).map(block => ({
        extensionId: info.id,
        opcode: `${info.id}_${block.opcode}`,
        blockType: block.blockType.toUpperCase(),
        text: block.text,
        arguments: Object.fromEntries(Object.entries(block.arguments || {}).map(([name, argument]) => [
            name, {...argument, type: argument.type.toUpperCase()}
        ]))
    }));
    expect(catalog.filter(block => block.extensionId === info.id)).toEqual(expected);
});
