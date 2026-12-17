import {readPublishedStage, setEditorStageSize} from '../../../src/lib/planet-stage-size';

const mockVm = () => {
    const stage = {isStage: true, createComment: jest.fn()};
    const runtime = {
        stageWidth: 480,
        stageHeight: 360,
        getTargetForStage: () => stage,
        findProjectOptionsComment: () => null,
        emitProjectChanged: jest.fn()
    };
    return {
        runtime,
        editingTarget: stage,
        emitWorkspaceUpdate: jest.fn(),
        setStageSize: (width, height) => Object.assign(runtime, {stageWidth: width, stageHeight: height})
    };
};

test('a width-only edit stores the complete stage pair and schedules a project save', () => {
    const vm = mockVm();
    setEditorStageSize(vm, 640, 360);
    const comment = vm.editingTarget.createComment.mock.calls[0][2];
    expect(comment).toContain('{"width":640,"height":360} // _twconfig_');
    expect(vm.runtime.emitProjectChanged).toHaveBeenCalledTimes(1);
    expect(vm.emitWorkspaceUpdate).toHaveBeenCalledTimes(1);
    setEditorStageSize(vm, 640, 360);
    expect(vm.runtime.emitProjectChanged).toHaveBeenCalledTimes(1);
});

test('editing the stage keeps unrelated options and text, including when reverting to 4:3', () => {
    const vm = mockVm();
    const existing = {text: 'before\n{"hq":true,"width":640} // _twconfig_\nafter'};
    vm.runtime.findProjectOptionsComment = () => existing;
    vm.runtime.stageWidth = 640;
    setEditorStageSize(vm, 480, 360);
    expect(existing.text).toBe('before\n{"hq":true,"width":480,"height":360} // _twconfig_\nafter');
    expect(vm.editingTarget.createComment).not.toHaveBeenCalled();
});

test('restore the selected version manifest only when both stage dimensions are valid', () => {
    expect(readPublishedStage('{"stageWidth":640,"stageHeight":360}')).toEqual({width: 640, height: 360});
    expect(readPublishedStage({stageWidth: 360, stageHeight: 640})).toEqual({width: 360, height: 640});
    expect(readPublishedStage({stageWidth: 1200})).toBeNull();
    expect(readPublishedStage({stageWidth: 0, stageHeight: 360})).toBeNull();
    expect(readPublishedStage('{')).toBeNull();
});
