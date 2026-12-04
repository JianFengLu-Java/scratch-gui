import {createEditor, getEditorOptions} from '../components/tw-custom-extension-modal/monaco-extension-editor';
import log from '../lib/log';

const parent = window.parent;
const origin = window.location.origin;
const channel = new URLSearchParams(window.location.search).get('channel');
const label = '扩展 JavaScript 代码';
const monacoActions = new Map([
    ['find', 'actions.find'],
    ['format', 'editor.action.formatDocument'],
    ['goToLine', 'editor.action.gotoLine']
]);

const getShortcut = event => {
    const modifier = event.ctrlKey || event.metaKey;
    if (event.altKey) return null;
    if (!modifier && !event.shiftKey && event.code === 'F5') return 'run';
    if (!modifier) return null;
    if (event.shiftKey) return event.code === 'KeyP' ? 'palette' : null;
    if (event.code === 'KeyB') return 'explorer';
    return event.code === 'KeyS' ? 'save' : null;
};

if (parent !== window && channel && /^[0-9a-f-]{36}$/i.test(channel)) {
    const send = (type, fields) => parent.postMessage({type, channel, ...fields}, origin);
    let editor = null;
    const reportCursor = position => {
        if (position) {
            send('PLANET_EXTENSION_CODE_CURSOR', {lineNumber: position.lineNumber, column: position.column});
        }
    };
    const focusEditor = () => {
        window.focus();
        editor.focus();
    };
    const handleEditorAction = async ({action, lineNumber, value}) => {
        if (action === 'replace' && typeof value === 'string') {
            const model = editor.getModel();
            if (model.getValue() !== value) {
                editor.pushUndoStop();
                editor.executeEdits('extension-project-example', [{range: model.getFullModelRange(), text: value}]);
                editor.pushUndoStop();
                editor.setPosition({lineNumber: 1, column: 1});
                editor.revealPosition({lineNumber: 1, column: 1});
            }
            focusEditor();
        } else if (action === 'focus') {
            focusEditor();
        } else if (action === 'goToLine' && Number.isSafeInteger(lineNumber) && lineNumber > 0) {
            const line = Math.min(lineNumber, editor.getModel().getLineCount());
            editor.setPosition({lineNumber: line, column: 1});
            editor.revealLineInCenterIfOutsideViewport(line);
            focusEditor();
        } else if (monacoActions.has(action)) {
            focusEditor();
            // Monaco's quick input service uses its focus tracker to find the
            // active editor. Let focus cross the iframe before calling it.
            await new Promise(resolve => requestAnimationFrame(resolve));
            if (!editor) return;
            if (!editor.hasTextFocus()) focusEditor();
            const command = editor.getAction(monacoActions.get(action));
            if (command?.isSupported()) {
                try {
                    await command.run();
                } catch (error) {
                    log.warn('Could not run extension code editor command.', error);
                }
            }
        }
    };
    const handleMessage = event => {
        if (event.origin !== origin || event.source !== parent || event.data?.channel !== channel) return;
        const data = event.data;
        if (data.type === 'PLANET_EXTENSION_CODE_INIT' && !editor && typeof data.value === 'string') {
            try {
                editor = createEditor(document.getElementById('extension-code'), {
                    label,
                    isDark: data.theme === 'dark',
                    value: data.value
                });
                editor.onDidChangeModelContent(() => send('PLANET_EXTENSION_CODE_CHANGE', {value: editor.getValue()}));
                editor.onDidChangeCursorPosition(({position}) => reportCursor(position));
                send('PLANET_EXTENSION_CODE_READY');
                reportCursor(editor.getPosition());
            } catch (error) {
                log.warn('Could not start the extension project editor.', error);
                send('PLANET_EXTENSION_CODE_ERROR');
            }
        }
        if (data.type === 'PLANET_EXTENSION_CODE_THEME' && editor) {
            editor.updateOptions(getEditorOptions(label, data.theme === 'dark'));
        }
        if (data.type === 'PLANET_EXTENSION_CODE_ACTION' && editor) handleEditorAction(data);
    };
    const handleKeyDown = event => {
        if (!editor || event.isComposing || event.keyCode === 229) return;
        const action = getShortcut(event);
        if (!action) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        if (action === 'save') send('PLANET_EXTENSION_CODE_SAVE');
        else send('PLANET_EXTENSION_CODE_SHORTCUT', {action});
    };

    window.addEventListener('message', handleMessage);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('pagehide', () => {
        window.removeEventListener('message', handleMessage);
        window.removeEventListener('keydown', handleKeyDown, true);
        if (editor) {
            editor.dispose();
            editor = null;
        }
    }, {once: true});
}
