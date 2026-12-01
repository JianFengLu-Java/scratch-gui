// Keep one VM extension/opcode namespace and expose three native Blockly categories.
// Splitting the already themed XML also preserves extension buttons and dynamic menus.
const groups = [
    {name: '3D 镜头', id: 'planet3d'},
    {name: '3D 模型', id: 'planet3d_models'},
    {name: '3D 场景', id: 'planet3d_scene'}
];

export default category => {
    if (category.id !== 'planet3d') return [category];
    const match = /^(<category\b[^>]*>)([\s\S]*)<\/category>$/.exec(category.xml);
    if (!match) return [category];
    const sections = match[2].split(/<label text="(3D 镜头|3D 模型|3D 场景)"><\/label>/);
    if (sections[0].trim() || !groups.every(group => sections.includes(group.name))) return [category];
    const contents = new Map(groups.map(group => [group.name, []]));
    for (let index = 1; index < sections.length; index += 2) {
        contents.get(sections[index]).push(sections[index + 1]);
    }
    return groups.map(group => ({
        id: group.id,
        xml: `${match[1].replace(/\bname="[^"]*"/, `name="${group.name}"`)
            .replace(/\bid="[^"]*"/, `id="${group.id}"`)
        }${contents.get(group.name).join('')}</category>`
    }));
};
