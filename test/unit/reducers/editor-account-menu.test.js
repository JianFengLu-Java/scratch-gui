import menus, {
    closeAccountMenu, menuInitialState, openAccountMenu, openEditMenu, openFileMenu,
    openLanguageMenu
} from '../../../src/reducers/menus';

test('switching editor groups keeps the avatar menu open and closes the previous branch', () => {
    const edit = [openAccountMenu(), openEditMenu(), openLanguageMenu()].reduce(menus, menuInitialState);
    expect(edit).toMatchObject({accountMenu: true, editMenu: true, languageMenu: true});
    const files = menus(edit, openFileMenu());
    expect(files).toMatchObject({accountMenu: true, fileMenu: true, editMenu: false, languageMenu: false});
    expect(menus(files, openEditMenu())).toMatchObject({accountMenu: true, editMenu: true, fileMenu: false});
    expect(menus(edit, closeAccountMenu())).toEqual(menuInitialState);
});
