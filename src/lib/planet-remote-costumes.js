import JSZip from '@turbowarp/jszip';
import {deserializeCostume} from 'scratch-vm/src/serialization/deserialize-assets';
import {loadCostume} from 'scratch-vm/src/import/load-costume';
import {findVmTarget, getVmRoleId} from './planet-collaboration-targets';

// Use the VM's normal asset decoder, but keep the workspace and paint editor mounted
// when a snapshot changes only the publishing role's costumes.
export const applyRemoteCostumes = async (vm, snapshot, roleId, keepSelection, canApply) => {
    const target = roleId && findVmTarget(vm.runtime.targets, roleId);
    if (!target) return false;
    const zip = await JSZip.loadAsync(snapshot);
    const remote = JSON.parse(await zip.file('project.json').async('string'));
    const local = JSON.parse(vm.toJSON());
    const index = local.targets.findIndex(t => (t.isStage ? 'stage' : t.planetRoleId) === roleId);
    const next = remote.targets[index];
    if (index < 0 || !next || !Array.isArray(next.costumes) || !next.costumes.length) return false;

    const before = local.targets[index];
    local.targets[index] = {...before, costumes: next.costumes, currentCostume: next.currentCostume};
    // Two editors can be viewing different costumes of the locally selected role.
    // Keep that selection without treating it as an unrelated project change.
    if (keepSelection && vm.editingTarget && vm.editingTarget !== target) {
        const role = getVmRoleId(vm.editingTarget);
        const selected = local.targets.findIndex(t => (t.isStage ? 'stage' : t.planetRoleId) === role);
        if (selected >= 0 && remote.targets[selected]) {
            local.targets[selected].currentCostume = remote.targets[selected].currentCostume;
        }
    }
    if (JSON.stringify(local) !== JSON.stringify(remote)) return false;

    const original = target.getCostumes();
    const loaded = [];
    const discard = costume => {
        if (typeof costume.skinId === 'number') vm.runtime.renderer.destroySkin(costume.skinId);
    };
    try {
        const costumes = [];
        for (const descriptor of next.costumes) {
            const old = before.costumes.findIndex(c => JSON.stringify(c) === JSON.stringify(descriptor));
            if (old >= 0) {
                costumes.push(original[old]);
            } else {
                const costume = {...descriptor, md5: descriptor.md5ext};
                if (!/^[a-f0-9]{32}\.(?:svg|png|bmp|jpeg|jpg|gif)$/i.test(costume.md5) || !zip.file(costume.md5)) {
                    return false;
                }
                await deserializeCostume(costume, vm.runtime, zip, costume.md5);
                await loadCostume(costume.md5, costume, vm.runtime);
                loaded.push(costume);
                if (costume.broken || costume.assetId !== descriptor.assetId) return false;
                costumes.push(costume);
            }
        }
        if (!canApply()) return false;
        const indices = target.sprite.clones.map(clone => {
            if (clone === target && !(keepSelection && target === vm.editingTarget)) return next.currentCostume;
            const current = original[clone.currentCostume];
            const named = current ? costumes.findIndex(c => c.name === current.name) : -1;
            return named >= 0 ? named : Math.min(clone.currentCostume, costumes.length - 1);
        });
        target.sprite.costumes = costumes;
        target.sprite.clones.forEach((clone, i) => clone.setCostume(indices[i]));
        loaded.length = 0;
        const used = new Set(vm.runtime.targets.flatMap(t => t.getCostumes().map(c => c.skinId)));
        for (const old of original) {
            if (!used.has(old.skinId)) discard(old);
        }
        vm.emitTargetsUpdate(false);
        return true;
    } finally {
        loaded.forEach(discard);
    }
};
