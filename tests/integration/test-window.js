// Opens a plain window so the menu bar has an application to describe.
//
// Written against GTK directly rather than installing an application: the image
// stays small, and adding real apps changed what the compositor had to encode
// and broke screen recording.
//
// It runs as a Gtk.Application with its own id on purpose. A bare Gtk.Window
// from gjs reports a window class of "gjs", which Pear Up deliberately ignores
// along with the shell's own surfaces — so it would never get a menu bar.
//
// Optional arguments: another application id, so a desktop entry of that name
// can launch it as an app of its own (the dock bounce checks), and a delay in
// milliseconds before the window appears, the time an app takes to start, and
// how many seconds the window stays open (the energy profile runs for longer).
import Gtk from 'gi://Gtk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import system from 'system';

const [appId = 'io.github.maddinek.PearUpTestWindow', delay = '0', lifetime = '90'] =
    system.programArgs;

const application = new Gtk.Application({
    application_id: appId,
});

// Let the suite see whether File → New Folder reaches the focused file
// manager through its actual shortcut, without writing any files.
if (appId === 'org.gnome.Nautilus') {
    const newFolder = new Gio.SimpleAction({ name: 'new-folder' });
    newFolder.connect('activate', () => application.active_window.set_title('New Folder received'));
    application.add_action(newFolder);
    application.set_accels_for_action('app.new-folder', ['<Control><Shift>n']);
}

application.connect('activate', app => {
    if (!(Number(delay) > 0)) {
        present(app);
        return;
    }

    // Held, so the application does not quit while it has no window yet.
    app.hold();
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, Number(delay), () => {
        present(app);
        app.release();
        return GLib.SOURCE_REMOVE;
    });
});

function present(app) {
    // Some GNOME test images show only the close button by default.
    if (GLib.getenv('PEAR_UP_REPORT_BUTTON'))
        Gtk.Settings.get_default().gtk_decoration_layout = 'close,minimize,maximize:';
    const window = new Gtk.ApplicationWindow({
        application: app,
        title: 'Pear Up Test Window',
        default_width: 600,
        default_height: 400,
    });
    window.set_child(new Gtk.Label({ label: 'Pear Up test window' }));
    window.present();

    // Let the test click GTK's real maximize button, whichever side and
    // size the theme uses. Report its centre relative to the window frame.
    if (GLib.getenv('PEAR_UP_REPORT_BUTTON')) {
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            const findButton = widget => {
                if (widget.has_css_class('maximize')) {
                    const [ok, rect] = widget.compute_bounds(window);
                    if (ok)
                        return [rect.get_x() + rect.get_width() / 2, rect.get_y() + rect.get_height() / 2];
                }
                for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) {
                    const button = findButton(child);
                    if (button)
                        return button;
                }
                return null;
            };
            print(JSON.stringify(findButton(window)));
            return GLib.SOURCE_REMOVE;
        });
    }

    // Long enough for the assertions to run against it, then gone.
    GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, Number(lifetime) || 90, () => {
        window.close();
        return GLib.SOURCE_REMOVE;
    });
}

application.run([]);
