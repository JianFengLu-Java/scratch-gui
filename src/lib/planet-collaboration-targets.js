// Runtime target ids are regenerated when the VM loads a snapshot.
export const getVmRoleId = target => {
    if (target.isStage) return 'stage';
    if (!target.sprite.planetRoleId) target.sprite.planetRoleId = `sprite:${target.id}`;
    return target.sprite.planetRoleId;
};

const permissionTarget = target => ({
    kind: target.isStage ? 'stage' : 'sprite',
    targetId: target.isStage ? 'stage' : target.planetRoleId || `sprite:${target.name}`,
    targetName: target.name || (target.isStage ? '舞台' : '角色')
});

export const getSelectedTarget = targets => {
    const selected = targets.stage && targets.stage.id === targets.editingTarget ?
        targets.stage : targets.sprites && targets.sprites[targets.editingTarget];
    return selected && selected.id ? permissionTarget(selected) : null;
};

export const listPermissionTargets = targets => [targets.stage, ...Object.values(targets.sprites || {})]
    .filter(target => target && target.id)
    .map(permissionTarget);

export const findVmTarget = (targets, id) => targets.find(target =>
    (target.isStage || target.isOriginal) && getVmRoleId(target) === id);
