const invalidTitleCharacters = /[\p{Cc}\p{Cs}\u2028\u2029]/gu;
export const DEFAULT_EXTENSION_TITLE = '我的扩展';

export const normalizeExtensionTitle = (value, {legacy = false} = {}) => {
    if (typeof value !== 'string') return null;
    const title = value.trim();
    if (!title || Array.from(title).length > 80) return null;
    const plainTitle = title.replace(invalidTitleCharacters, ' ');
    return (legacy || plainTitle === title) ? plainTitle.trim() || null : null;
};

export const getReleaseDisplayTitle = ({title, name}) => (
    title && title !== DEFAULT_EXTENSION_TITLE ?
        title : normalizeExtensionTitle(name, {legacy: true}) ?? title ?? name
);
