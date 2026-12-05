import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import 'monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution';
import 'monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution';
import 'monaco-editor/esm/vs/language/typescript/monaco.contribution';

// The Webpack 4 worker bundles use the classic worker global scope.
const environment = window.MonacoEnvironment;
if (environment && typeof environment.getWorkerUrl === 'function') {
    environment.getWorker = (moduleId, label) => new Worker(environment.getWorkerUrl(moduleId, label), {name: label});
}

const getEditorOptions = (label, isDark) => ({
    ariaLabel: label,
    theme: isDark ? 'vs-dark' : 'vs'
});

const createEditor = (element, {label, isDark, value}) => monaco.editor.create(element, {
    ...getEditorOptions(label, isDark),
    value,
    language: 'javascript',
    automaticLayout: true,
    fontSize: 13,
    lineNumbersMinChars: 3,
    minimap: {enabled: false},
    padding: {top: 8, bottom: 8},
    scrollBeyondLastLine: false,
    tabSize: 4,
    wordWrap: 'on'
});

export {createEditor, getEditorOptions};
