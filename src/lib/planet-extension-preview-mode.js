const query = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search);
const channel = query && query.get('channel');

export const extensionPreviewChannel = query && query.get('extension-preview') === '1' && channel &&
    /^[a-z0-9-]{16,80}$/i.test(channel) && window.location.pathname.endsWith('/editor.html') &&
    window.parent !== window ? channel : null;
export const isExtensionPreview = Boolean(extensionPreviewChannel);
export const EXTENSION_PREVIEW_CATEGORY_SELECTED = 'EXTENSION_PREVIEW_CATEGORY_SELECTED';
