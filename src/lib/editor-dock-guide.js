export const DOCK_GUIDE_STORAGE_KEY = 'programming-planet:editor-dock-guide:v1';
export const DOCK_GUIDE_START_EVENT = 'planet-editor-dock-guide-start';

const guides = {
    save: ['保存作品', '这里显示当前的保存状态。', '点开可检查云端保存情况或下载作品文件。'],
    fullscreen: ['全屏编辑', '收起浏览器导航，给代码和舞台留出更多空间。', '再次点击此入口，或使用系统退出全屏操作，即可返回。'],
    invite: ['邀请协作者', '创建邀请链接，和同伴一起完成同一个云端项目。', '进入云端项目后可使用；同一角色的编辑权会在协作者之间协调。'],
    chat: ['项目聊天', '在编辑器里讨论思路、发送消息，也可以使用项目语音。', '进入协作项目后打开聊天，讨论记录会保留在当前项目中。'],
    permissions: ['分配角色权限', '查看协作成员，并按角色分配编辑权限。', '项目所有者可以在这里调整分工；他人正在编辑的内容会显示占用状态。'],
    extensions: ['添加扩展', '为项目加入画笔、音乐等额外积木和功能。', '选择一个扩展后，到代码页左侧积木分类中找到它。'],
    assistant: ['使用 AI 助手', '描述创作目标，或向助手提问，让它协助理解和编写项目。', '先说明当前遇到的问题，并检查助手给出的建议和修改。'],
    backpack: ['使用书包', '把常用代码、角色和素材收进书包，在不同项目间复用。', '拖入内容保存，使用时再拖回项目；连接书包服务后可用。'],
    more: ['更多工具', '在手机上查看额外工具和操作入口。', '底部工具栏可以左右滑动，头像菜单中可查看账户信息。']
};

const editorSteps = [
    {id: 'tab-code', title: '代码标签', description: '选中角色或舞台后，打开「代码」编写它的脚本。'},
    {
        id: 'tab-costumes',
        title: '造型 / 背景标签',
        illustration: 'costume',
        description: '选中角色时，在「造型」里绘制或修改外观。选中舞台时，同一位置会变成「背景」。'
    },
    {
        id: 'tab-sounds',
        title: '声音标签',
        illustration: 'sound',
        description: '在「声音」里选择音效、录音或剪辑，再用声音积木播放。'
    },
    {
        id: 'palette',
        title: '积木区域',
        view: 'blocks',
        selector: '.blocklyToolboxDiv',
        description: '选择运动、外观或事件等分类，把需要的积木拖到代码区域。'
    },
    {
        id: 'workspace',
        title: '代码区域',
        view: 'blocks',
        selector: '.blocklySvg',
        description: '在这里拼接积木。例如，把「移动 10 步」接到「当绿旗被点击」下面。'
    },
    {
        id: 'stage',
        title: '舞台区域',
        view: 'scene',
        selector: '[data-stage-canvas-area]',
        description: '点击绿旗运行作品，在舞台上观察角色的动作和背景变化。点击停止按钮结束运行。'
    },
    {
        id: 'add-sprite',
        title: '添加角色',
        view: 'scene',
        illustration: 'sprite',
        selector: '[data-resource-trigger="sprite"]',
        description: '从素材库选择角色，也可以绘制、上传或随机添加。选中角色后即可为它编写脚本。'
    },
    {
        id: 'add-backdrop',
        title: '添加背景',
        view: 'scene',
        illustration: 'backdrop',
        selector: '[data-resource-trigger="backdrop"]',
        description: '为舞台选择、绘制或上传背景。在代码中用「换成背景」积木切换场景。'
    },
    {id: 'home', title: '返回首页', description: '点击站点图标可返回首页。离开前可以取消，继续创作。'},
    {
        id: 'search',
        title: '查找',
        selector: '.sa-find-bar',
        optional: true,
        description: '输入名称查找当前标签里的内容，选择结果即可定位。'
    },
    {id: 'commands', title: '编辑器菜单', optional: true, description: '空间较窄时，从这里展开文件、编辑和课程等操作。'},
    {id: 'project-name', title: '作品名称', view: 'commands', optional: true, description: '点击名称可为作品改名，按回车确认。'},
    {
        id: 'file',
        title: '文件菜单',
        view: 'commands',
        optional: true,
        description: '从电脑载入作品、下载作品文件，或查看还原点。'
    },
    {
        id: 'edit',
        title: '编辑菜单',
        view: 'commands',
        description: '在这里恢复刚删除的内容、调整运行模式，也可以重新打开这份指引。'
    },
    {id: 'course', title: '课程', view: 'commands', description: '打开课程浮窗，可以一边观看课程，一边在编辑器中练习。'},
    {
        id: 'record',
        title: '录制作品',
        view: 'commands',
        selector: '[data-editor-addon-commands] .sa-record',
        optional: true,
        description: '选择录制时长和声音选项，将作品的运行过程录成视频。'
    },
    {id: 'errors', title: '运行错误', view: 'commands', optional: true, description: '在这里查看出错的角色和对应的错误信息。'},
    {id: 'about', title: '关于', view: 'commands', optional: true, description: '查看当前编辑器的相关信息。'},
    {id: 'advanced', title: '高级设置', optional: true, description: '打开高级设置，可以调整帧率、舞台尺寸等运行参数。'},
    {id: 'theme', title: '亮暗主题', optional: true, description: '点击太阳或月亮图标，切换编辑器的亮色和暗色外观。'},
    {
        id: 'publish',
        title: '发布作品',
        optional: true,
        description: '打开发布窗口，检查作品名称、封面和介绍，确认后再提交。'
    }
].map(step => ({selector: `[data-guide-target="${step.id}"]`, ...step}));

export const dockGuideSteps = (mobile, saveAvailable = true) => [
    ...(saveAvailable ? ['save'] : []), ...(mobile ? ['fullscreen'] : []),
    'invite', 'chat', 'permissions', 'extensions', 'assistant', 'backpack', ...(mobile ? ['more'] : [])
].map(id => ({
    id,
    selector: `[data-dock-tool="${id}"]`,
    illustration: id,
    title: guides[id][0],
    description: guides[id][1],
    instruction: guides[id][2]
})).concat(editorSteps);

export const readDockGuideProgress = () => {
    try {
        const progress = JSON.parse(localStorage.getItem(DOCK_GUIDE_STORAGE_KEY));
        return progress && ['learning', 'completed', 'skipped'].includes(progress.status) ? progress : null;
    } catch (error) {
        return null;
    }
};

export const saveDockGuideProgress = (status, step) => {
    try {
        localStorage.setItem(DOCK_GUIDE_STORAGE_KEY, JSON.stringify({status, step}));
    } catch (error) {
        // The guide remains usable when browser storage is restricted.
    }
};
