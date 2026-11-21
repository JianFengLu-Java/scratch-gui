// The same-origin editor and player bridges also run on HTTP development hosts.
export default function createAchievementMessageId () {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}
