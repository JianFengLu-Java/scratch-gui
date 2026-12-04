import PropTypes from 'prop-types';
import React from 'react';

import log from '../../lib/log';
import styles from './custom-extension-modal.css';

const ExtensionCodeEditor = ({isDark, label, onChange, value}) => {
    const hostRef = React.useRef(null);
    const textareaRef = React.useRef(null);
    const editorRef = React.useRef(null);
    const restoreFocus = React.useRef(false);
    const propsRef = React.useRef(null);
    propsRef.current = {isDark, label, onChange};

    const [monaco, setMonaco] = React.useState(null);
    const [composing, setComposing] = React.useState(false);
    const [hasEditor, setHasEditor] = React.useState(false);

    React.useEffect(() => {
        // Keep the native input on touch-first devices where Monaco does not support mobile editing.
        if (window.matchMedia('(hover: none) and (pointer: coarse)').matches) return () => {};

        let mounted = true;
        import(/* webpackChunkName: "extension-code-editor" */ './monaco-extension-editor.js')
            .then(module => {
                if (mounted) setMonaco(module);
            })
            .catch(error => log.warn('Could not load the extension code editor.', error));
        return () => {
            mounted = false;
        };
    }, []);

    React.useLayoutEffect(() => {
        if (!monaco || composing) return () => {};

        const textarea = textareaRef.current;
        let editor;
        try {
            editor = monaco.createEditor(hostRef.current, {...propsRef.current, value: textarea.value});
        } catch (error) {
            log.warn('Could not create the extension code editor.', error);
            return () => {};
        }

        const model = editor.getModel();
        const start = model.getPositionAt(textarea.selectionStart);
        const end = model.getPositionAt(textarea.selectionEnd);
        editor.setSelection({
            startLineNumber: start.lineNumber,
            startColumn: start.column,
            endLineNumber: end.lineNumber,
            endColumn: end.column
        });
        restoreFocus.current = document.activeElement === textarea;
        editorRef.current = editor;
        const subscription = editor.onDidChangeModelContent(() => propsRef.current.onChange(editor.getValue()));
        setHasEditor(true);
        return () => {
            subscription.dispose();
            editor.dispose();
            editorRef.current = null;
        };
    }, [monaco, composing]);

    React.useLayoutEffect(() => {
        if (hasEditor && restoreFocus.current) {
            restoreFocus.current = false;
            editorRef.current.focus();
        }
    }, [hasEditor]);

    React.useEffect(() => {
        if (hasEditor) editorRef.current.updateOptions(monaco.getEditorOptions(label, isDark));
    }, [hasEditor, monaco, label, isDark]);

    const handleChangeText = React.useCallback(event => onChange(event.target.value), [onChange]);
    const handleCompositionStart = React.useCallback(() => setComposing(true), []);
    const handleCompositionEnd = React.useCallback(() => setComposing(false), []);

    return (
        <div className={styles.codeEditor}>
            <div
                aria-hidden={!hasEditor}
                className={styles.codeEditorHost}
                ref={hostRef}
            />
            {!hasEditor && (
                <textarea
                    aria-label={label}
                    className={styles.textCodeInput}
                    ref={textareaRef}
                    spellCheck={false}
                    value={value}
                    onChange={handleChangeText}
                    onCompositionEnd={handleCompositionEnd}
                    onCompositionStart={handleCompositionStart}
                    autoFocus
                />
            )}
        </div>
    );
};

ExtensionCodeEditor.propTypes = {
    isDark: PropTypes.bool.isRequired,
    label: PropTypes.string.isRequired,
    onChange: PropTypes.func.isRequired,
    value: PropTypes.string.isRequired
};

export default ExtensionCodeEditor;
