import {parse, stringify} from '@turbowarp/json';
import uid from 'scratch-vm/src/util/uid';

const marker = ' // _twconfig_';
const valid = n => Number.isInteger(n) && n >= 1 && n <= 4096;

export const readPublishedStage = manifest => {
    try {
        const record = typeof manifest === 'string' ? JSON.parse(manifest) : manifest;
        if (record && valid(record.stageWidth) && valid(record.stageHeight)) {
            return {width: record.stageWidth, height: record.stageHeight};
        }
    } catch {
        // Older projects can have no usable manifest. The VM still loads the SB3.
    }
    return null;
};

// Only author edits persist. A viewer switching ratios or a running script
// resizing the stage must never rewrite the project or save other VM settings.
export const setEditorStageSize = (vm, width, height) => {
    const runtime = vm.runtime;
    const before = [runtime.stageWidth, runtime.stageHeight];
    vm.setStageSize(width, height);
    if (before[0] === runtime.stageWidth && before[1] === runtime.stageHeight) return;
    const stage = runtime.getTargetForStage();
    if (!stage) return;
    const size = {width: runtime.stageWidth, height: runtime.stageHeight};
    const comment = runtime.findProjectOptionsComment();
    if (comment) {
        const lines = comment.text.split('\n');
        const index = lines.findIndex(line => line.endsWith(marker));
        let options = null;
        if (index !== -1) {
            try {
                options = parse(lines[index].slice(0, -marker.length));
            } catch {
                // Retain malformed user text below a fresh configuration line.
            }
        }
        if (options && typeof options === 'object' && !Array.isArray(options)) {
            lines[index] = stringify({...options, ...size}) + marker;
        } else {
            lines.unshift(stringify(size) + marker);
        }
        comment.text = lines.join('\n');
    } else {
        const text = `舞台尺寸\n${stringify(size)}${marker}`;
        stage.createComment(uid(), null, text, 50, 50, 300, 100, true);
    }
    runtime.emitProjectChanged();
    if (vm.editingTarget === stage) vm.emitWorkspaceUpdate();
};
