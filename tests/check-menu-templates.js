#!/usr/bin/gjs -m
// The detection has to be exact tokens: a substring match is how New Folder
// and Documents used to appear on every app whose title mentioned Files.
import system from 'system';
import {
    isFileManager,
    fileManagerName,
    fileMenu,
    goMenu,
    viewMenu,
    windowMenu,
    compactMenuItems,
    customMenuSections,
    systemMenuItems,
} from '../menuTemplates.js';

let failed = 0;

function check(label, condition) {
    if (condition)
        print(`  ok   ${label}`);
    else {
        printerr(`  FAIL ${label}`);
        failed++;
    }
}

check('Nautilus desktop id is a file manager',
    isFileManager('org.gnome.Nautilus.desktop', ''));
check('Nautilus wm class is a file manager',
    isFileManager('', 'org.gnome.Nautilus'));
check('Files desktop id is a file manager',
    isFileManager('org.gnome.Files.desktop', 'org.gnome.Nautilus'));
check('the GTK test window is not a file manager',
    !isFileManager('io.github.maddinek.PearUpTestWindow.desktop',
        'PearUpTestWindow'));
check('Firefox is not a file manager',
    !isFileManager('org.mozilla.firefox.desktop', 'firefox'));
check('an app whose title would have matched "Files" is not a file manager',
    !isFileManager('com.example.MyFiles.desktop', 'MyFiles'));

const genericFile = fileMenu(false, 'Nautilus').children.map(item => item.label);
check('generic File has New Window', genericFile.includes('New Window'));
check('generic File has no New Folder', !genericFile.includes('New Folder'));
check('generic File has no New Nautilus Window',
    !genericFile.includes('New Nautilus Window'));

const filesFile = fileMenu(true, 'Nautilus').children.map(item => item.label);
check('file-manager File has New Folder', filesFile.includes('New Folder'));
check('file-manager File has New Nautilus Window',
    filesFile.includes('New Nautilus Window'));

// New … Window names the app the way the bar does. It said "Nautilus", the code
// name of what the system calls Files, because it took the name from a setting
// whose default was that.
check('the file manager is called what the system calls it',
    fileManagerName('', 'Files') === 'Files');
check('a name from the settings wins over the system\'s',
    fileManagerName('Finder', 'Files') === 'Finder');
check('a blank setting means the system\'s name',
    fileManagerName('  ', 'Files') === 'Files' && fileManagerName(undefined, 'Files') === 'Files');
check('a setting is used as typed, spaces around it aside',
    fileManagerName(' My Files ', 'Files') === 'My Files');
check('with neither there is still a name', fileManagerName('', '') === 'Files');
const byDisplayName = fileMenu(true, fileManagerName('', 'Files')).children.map(item => item.label);
check('file-manager File says New Files Window',
    byDisplayName.includes('New Files Window') && !byDisplayName.includes('New Nautilus Window'));

const genericGo = goMenu(false).children.map(item => item.label);
check('generic Go has Back', genericGo.includes('Back'));
check('generic Go has no Home', !genericGo.includes('Home'));
check('file-manager Go has Home',
    goMenu(true).children.some(item => item.label === 'Home'));

check('View has Full Screen and nothing greyed out',
    viewMenu().children.length === 1 &&
    viewMenu().children[0].label === 'Enter Full Screen');

// Close Window / Close must not be the Quit action. Sharing "close" with
// Quit made File and Window take down every window of the focused app.
function actionOf(menu, label) {
    return menu.children.find(item => item.label === label)?.action;
}
check('File Close Window closes one window',
    actionOf(fileMenu(false, 'Nautilus'), 'Close Window') === 'close');
check('file-manager File Close Window closes one window',
    actionOf(fileMenu(true, 'Nautilus'), 'Close Window') === 'close');
check('New Folder in a focused file manager uses its shortcut',
    actionOf(fileMenu(true, 'Files'), 'New Folder') === 'new-folder');
check('New Folder on the desktop still targets the desktop',
    actionOf(fileMenu(true, 'Files', true), 'New Folder') === 'new-desktop-folder');
check('Window Close closes one window',
    actionOf(windowMenu(), 'Close') === 'close');
check('File and Window have no Quit action',
    !fileMenu(false, 'Nautilus').children.some(item => item.action === 'quit') &&
    !windowMenu().children.some(item => item.action === 'quit'));

for (const raw of ['null', '{}', 'true', '"string"', 'not JSON']) {
    check(`invalid menu list ${raw} falls back to empty`,
        !customMenuSections(raw).length && !systemMenuItems(raw).length);
}
const commands = [null, 1, [], { label: {} }, { value: 42 },
    { label: 'Draft', value: '' }, { label: 'Run', value: 'command' }];
const sections = customMenuSections(JSON.stringify([null, 'bad', { items: {} },
    { label: 'Tools', enabled: false, items: commands }]));
check('a broken menu leaves adjacent sections and draft items editable',
    sections.length === 2 && sections[0].items.length === 0 && sections[1].enabled === false &&
    sections[1].items.map(item => item.label).join() === 'Draft,Run');
check('system commands skip malformed entries and preserve draft rows',
    systemMenuItems(JSON.stringify(commands)).map(item => item.label).join() === 'Draft,Run');

const compacted = compactMenuItems([
    { label: 'Keep', action: 'keep' },
    { label: 'Stub', enabled: false },
    { type: 'separator' },
    { type: 'separator' },
    { label: 'Also', action: 'also' },
    { type: 'separator' },
]);
check('stubs are dropped', !compacted.some(item => item.label === 'Stub'));
check('placeholders survive', compactMenuItems([
    { label: 'No items configured', enabled: false, placeholder: true },
]).length === 1);
check('extra separators are squeezed',
    compacted.length === 3 &&
    compacted[0].label === 'Keep' &&
    compacted[1].type === 'separator' &&
    compacted[2].label === 'Also');
// Built menus must be safe to mutate: everything compactMenuItems hands back
// is a copy, so a tweak to a live menu can never reach the shared template
// constants underneath.
const sample = [
    { label: 'Leaf', action: 'leaf' },
    { type: 'separator' },
    { label: 'Branch', children: [{ label: 'Inner', action: 'inner' }] },
];
const first = compactMenuItems(sample);
first[0].label = 'MUTATED';
first[0].extra = true;
first[2].children[0].label = 'MUTATED';
check('mutating a built leaf does not reach the template',
    sample[0].label === 'Leaf' && sample[0].extra === undefined);
check('mutating a built subtree does not reach the template',
    sample[2].children[0].label === 'Inner');
const second = compactMenuItems(sample);
check('a fresh build is unaffected by an earlier mutation',
    second[0].label === 'Leaf' && second[2].children[0].label === 'Inner');

if (failed === 0)
    print('menu templates: all checks passed');
else
    printerr(`menu templates: ${failed} failed`);
system.exit(failed === 0 ? 0 : 1);
