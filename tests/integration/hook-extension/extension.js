// Reports the state of the panel to the test suite.
//
// This lives here rather than in Pear Up on purpose. A headless shell has no
// Looking Glass, and Eval refuses to run without the unsafe mode only Looking
// Glass can enable, so a test has no way to look inside a running shell. Rather
// than ship that capability to users, the ability to pry is a separate
// extension that exists only in the test container.
//
// It knows nothing about Pear Up's internals: it reads the panel the same way
// anything else would, so it stays useful even as Pear Up changes.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import St from 'gi://St';
import Shell from 'gi://Shell';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as WindowManager from 'resource:///org/gnome/shell/ui/windowManager.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Screenshot from 'resource:///org/gnome/shell/ui/screenshot.js';
import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';
import * as WorkspaceSwitcherPopup from 'resource:///org/gnome/shell/ui/workspaceSwitcherPopup.js';
import * as WorkspaceThumbnail from 'resource:///org/gnome/shell/ui/workspaceThumbnail.js';
import * as WorkspaceAnimation from 'resource:///org/gnome/shell/ui/workspaceAnimation.js';

const IFACE = `
<node>
  <interface name="io.github.maddinek.PearUpTestHook">
    <method name="GetPanelState">
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="GetMenuTree">
      <arg type="s" direction="out" name="tree"/>
    </method>
    <method name="GetBarIdentity">
      <arg type="s" direction="out" name="bar"/>
    </method>
    <method name="MeasureMenuSync">
      <arg type="s" direction="in" name="wmClasses"/>
      <arg type="i" direction="in" name="rounds"/>
      <arg type="s" direction="out" name="result"/>
    </method>
    <method name="MeasureFirstOpen">
      <arg type="s" direction="out" name="result"/>
    </method>
    <method name="WatchBarBuilds">
      <arg type="b" direction="in" name="on"/>
      <arg type="s" direction="out" name="builds"/>
    </method>
    <method name="ArmShutdownProbe">
      <arg type="b" direction="out" name="armed"/>
    </method>
    <method name="FocusFirstWindow">
      <arg type="b" direction="out" name="focused"/>
    </method>
    <method name="HideOverview">
      <arg type="b" direction="out" name="hidden"/>
    </method>
    <method name="ActivateSearch">
      <arg type="b" direction="out" name="activated"/>
    </method>
    <method name="ClaimLeftEdge">
      <arg type="b" direction="out" name="claimed"/>
    </method>
    <method name="ReleaseLeftEdge">
      <arg type="b" direction="out" name="released"/>
    </method>
    <method name="LeftBoxOrder">
      <arg type="s" direction="out" name="roles"/>
    </method>
    <method name="AddLateIndicator">
      <arg type="s" direction="in" name="name"/>
      <arg type="b" direction="out" name="added"/>
    </method>
    <method name="RemoveLateIndicators">
      <arg type="b" direction="out" name="removed"/>
    </method>
    <method name="AddVitalsStandIn">
      <arg type="b" direction="out" name="added"/>
    </method>
    <method name="MeasureVitalsStandIn">
      <arg type="s" direction="out" name="metrics"/>
    </method>
    <method name="MeasureLateIndicators">
      <arg type="s" direction="out" name="metrics"/>
    </method>
    <method name="OpenSubMenu">
      <arg type="s" direction="in" name="label"/>
      <arg type="s" direction="out" name="items"/>
    </method>
    <method name="MeasureSystemMenu">
      <arg type="s" direction="out" name="metrics"/>
    </method>
    <method name="MeasureBarTitles">
      <arg type="s" direction="out" name="metrics"/>
    </method>
    <method name="MeasureMenuGeometry">
      <arg type="s" direction="in" name="label"/>
      <arg type="s" direction="out" name="geometry"/>
    </method>
    <method name="OpenTopMenu">
      <arg type="s" direction="in" name="label"/>
      <arg type="s" direction="out" name="opened"/>
    </method>
    <method name="CloseTopMenu">
      <arg type="s" direction="in" name="label"/>
      <arg type="s" direction="out" name="closed"/>
    </method>
    <method name="MovePointer">
      <arg type="d" direction="in" name="x"/>
      <arg type="d" direction="in" name="y"/>
      <arg type="b" direction="out" name="moved"/>
    </method>
    <method name="ClickAt">
      <arg type="d" direction="in" name="x"/>
      <arg type="d" direction="in" name="y"/>
      <arg type="b" direction="out" name="clicked"/>
    </method>
    <method name="GetDockState">
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="ActivateDockApp">
      <arg type="s" direction="in" name="appId"/>
      <arg type="b" direction="out" name="activated"/>
    </method>
    <method name="LaunchApp">
      <arg type="s" direction="in" name="appId"/>
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="DemandAttention">
      <arg type="s" direction="in" name="wmClass"/>
      <arg type="s" direction="out" name="how"/>
    </method>
    <method name="FocusWindowOf">
      <arg type="s" direction="in" name="wmClass"/>
      <arg type="b" direction="out" name="focused"/>
    </method>
    <method name="OpenDockMenu">
      <arg type="s" direction="in" name="appId"/>
      <arg type="b" direction="out" name="opened"/>
    </method>
    <method name="CloseDockMenu">
      <arg type="s" direction="in" name="appId"/>
      <arg type="b" direction="out" name="closed"/>
    </method>
    <method name="SignalItemDrag">
      <arg type="b" direction="in" name="begin"/>
      <arg type="b" direction="out" name="signalled"/>
    </method>
    <method name="PressKeys">
      <arg type="as" direction="in" name="keys"/>
      <arg type="b" direction="out" name="pressed"/>
    </method>
    <method name="WatchWindowAnimations">
      <arg type="s" direction="in" name="wmClass"/>
      <arg type="d" direction="in" name="slowDown"/>
      <arg type="b" direction="out" name="watching"/>
    </method>
    <method name="GetWindowAnimations">
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="StandInLikeMagicLamp">
      <arg type="b" direction="in" name="on"/>
      <arg type="b" direction="out" name="done"/>
    </method>
    <method name="CloseWindows">
      <arg type="s" direction="in" name="wmClass"/>
      <arg type="i" direction="out" name="closed"/>
    </method>
    <method name="SetWindowsState">
      <arg type="s" direction="in" name="wmClass"/>
      <arg type="s" direction="in" name="state"/>
      <arg type="i" direction="out" name="changed"/>
    </method>
    <method name="CountWindows">
      <arg type="s" direction="in" name="wmClass"/>
      <arg type="i" direction="out" name="count"/>
    </method>
    <method name="SetPowerIcon">
      <arg type="s" direction="in" name="iconName"/>
      <arg type="b" direction="out" name="set"/>
    </method>
    <method name="SetDockIconFocused">
      <arg type="s" direction="in" name="appId"/>
      <arg type="b" direction="in" name="focused"/>
      <arg type="b" direction="out" name="set"/>
    </method>
    <method name="GetSystemActions">
      <arg type="s" direction="out" name="actions"/>
    </method>
    <method name="SetSystemAction">
      <arg type="s" direction="in" name="id"/>
      <arg type="b" direction="in" name="available"/>
      <arg type="b" direction="in" name="notify"/>
      <arg type="b" direction="out" name="set"/>
    </method>
    <method name="OpenSystemMenu">
      <arg type="s" direction="out" name="items"/>
    </method>
    <method name="CloseSystemMenu">
      <arg type="b" direction="out" name="closed"/>
    </method>
    <method name="ActivateSystemMenuItem">
      <arg type="s" direction="in" name="prefix"/>
      <arg type="b" direction="out" name="activated"/>
    </method>
    <method name="StandInForSession">
      <arg type="b" direction="out" name="ready"/>
    </method>
    <method name="LogoutCalls">
      <arg type="s" direction="out" name="modes"/>
    </method>
    <method name="PearUpNotifications">
      <arg type="s" direction="out" name="notifications"/>
    </method>
    <method name="SaveStage">
      <arg type="s" direction="in" name="path"/>
      <arg type="b" direction="out" name="saved"/>
    </method>
    <method name="CountFrames">
      <arg type="u" direction="in" name="ms"/>
      <arg type="b" direction="in" name="ticking"/>
      <arg type="u" direction="out" name="frames"/>
    </method>
    <method name="TraceWork">
      <arg type="b" direction="in" name="on"/>
      <arg type="s" direction="out" name="trace"/>
    </method>
    <method name="ChurnUiGroup">
      <arg type="u" direction="in" name="count"/>
      <arg type="s" direction="in" name="name"/>
      <arg type="b" direction="out" name="churned"/>
    </method>
    <method name="FrameTimes">
      <arg type="u" direction="in" name="ms"/>
      <arg type="s" direction="out" name="times"/>
    </method>
    <method name="MoveClock">
      <arg type="s" direction="in" name="box"/>
      <arg type="b" direction="out" name="moved"/>
    </method>
    <method name="HoldClock">
      <arg type="s" direction="in" name="box"/>
      <arg type="b" direction="out" name="holding"/>
    </method>
    <method name="ReleaseClock">
      <arg type="i" direction="out" name="moves"/>
    </method>
    <method name="ShowTestNotification">
      <arg type="b" direction="out" name="shown"/>
    </method>
    <method name="SetBannerAlignment">
      <arg type="i" direction="in" name="align"/>
      <arg type="b" direction="out" name="set"/>
    </method>
    <method name="TakeTestScreenshot">
      <arg type="b" direction="out" name="started"/>
    </method>
    <method name="GetScreenshotThumbnailState">
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="ClearScreenshotNotifications">
      <arg type="b" direction="out" name="cleared"/>
    </method>
    <method name="DragThumbnail">
      <arg type="d" direction="in" name="dx"/>
      <arg type="b" direction="out" name="started"/>
    </method>
    <method name="GetBannerState">
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="ExpireTestNotification">
      <arg type="b" direction="out" name="expired"/>
    </method>
    <method name="TraceBanner">
      <arg type="u" direction="in" name="ms"/>
      <arg type="b" direction="out" name="started"/>
    </method>
    <method name="GetBannerTrace">
      <arg type="s" direction="out" name="trace"/>
    </method>
    <method name="ShowTestOsd">
      <arg type="b" direction="out" name="shown"/>
    </method>
    <method name="HideOsd">
      <arg type="b" direction="out" name="hidden"/>
    </method>
    <method name="GetOsdState">
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="ShowOverview">
      <arg type="b" direction="out" name="shown"/>
    </method>
    <method name="GetWorkspaceState">
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="GetStartupState">
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="GetSwitchState">
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="SampleSwitch">
      <arg type="s" direction="out" name="samples"/>
    </method>
    <method name="RecordGestures">
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="GetGestureState">
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="FeedSwipe">
      <arg type="s" direction="in" name="target"/>
      <arg type="d" direction="in" name="dx"/>
      <arg type="d" direction="in" name="dy"/>
      <arg type="i" direction="in" name="steps"/>
      <arg type="s" direction="out" name="result"/>
    </method>
    <method name="FeedSwipeThen">
      <arg type="s" direction="in" name="target"/>
      <arg type="d" direction="in" name="dx"/>
      <arg type="d" direction="in" name="dy"/>
      <arg type="i" direction="in" name="steps"/>
      <arg type="s" direction="in" name="how"/>
      <arg type="s" direction="out" name="result"/>
    </method>
    <method name="ClaimSwitchKey">
      <arg type="s" direction="in" name="name"/>
      <arg type="b" direction="in" name="claim"/>
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="WrapSwitchTracker">
      <arg type="b" direction="in" name="wrap"/>
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="WatchSwitchTransition">
      <arg type="b" direction="in" name="fresh"/>
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="GetOverviewSwipeState">
      <arg type="s" direction="in" name="uuid"/>
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="SwipeTouchpad">
      <arg type="s" direction="in" name="phase"/>
      <arg type="d" direction="in" name="delta"/>
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="FakeDisplayConfig">
      <arg type="s" direction="in" name="state"/>
      <arg type="b" direction="out" name="installed"/>
    </method>
    <method name="SetFakeMode">
      <arg type="s" direction="in" name="connector"/>
      <arg type="s" direction="in" name="mode"/>
      <arg type="b" direction="out" name="changed"/>
    </method>
    <method name="GetBatteryRefresh">
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="SwitchPearUp">
      <arg type="b" direction="in" name="on"/>
      <arg type="b" direction="in" name="locked"/>
      <arg type="b" direction="out" name="done"/>
    </method>
    <method name="HoldFakeCalls">
      <arg type="s" direction="in" name="method"/>
      <arg type="b" direction="in" name="fresh"/>
      <arg type="b" direction="out" name="set"/>
    </method>
    <method name="ReleaseFakeCall">
      <arg type="b" direction="out" name="released"/>
    </method>
    <method name="RestoreDisplayConfig">
      <arg type="b" direction="out" name="restored"/>
    </method>
    <method name="AddFakeBacklight">
      <arg type="s" direction="out" name="result"/>
    </method>
    <method name="RemoveFakeBacklight">
      <arg type="b" direction="out" name="removed"/>
    </method>
    <method name="GetBrightnessState">
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="CheckBrightnessNoop">
      <arg type="s" direction="out" name="result"/>
    </method>
    <method name="GetRecentListState">
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="ClearBrightnessWrites">
      <arg type="b" direction="out" name="cleared"/>
    </method>
    <method name="SetBrightnessSlider">
      <arg type="d" direction="in" name="value"/>
      <arg type="s" direction="out" name="state"/>
    </method>
    <method name="ReadBackBacklight">
      <arg type="i" direction="in" name="brightness"/>
      <arg type="s" direction="out" name="state"/>
    </method>
  </interface>
</node>`;

const PATH = '/io/github/maddinek/PearUpTestHook';

// The one method of gnome-session that Pear Up's Log Out calls, answered by the
// hook while a test asks for it: there is no gnome-session in the container.
const SESSION_IFACE = `
<node>
  <interface name="org.gnome.SessionManager">
    <method name="Logout">
      <arg type="u" direction="in" name="mode"/>
    </method>
  </interface>
</node>`;

// The SystemActions property each action id reports through.
const ACTION_PROPERTIES = {
    'suspend': 'can-suspend',
    'restart': 'can-restart',
    'power-off': 'can-power-off',
    'lock-screen': 'can-lock-screen',
    'logout': 'can-logout',
};

// The shell promisifies these itself in screenshot.js; repeated here so the hook
// does not depend on that module having been loaded first.
Gio._promisify(Shell.Screenshot.prototype, 'screenshot_stage_to_content');
Gio._promisify(Shell.Screenshot, 'composite_to_stream');

function virtualDevice(type) {
    const backend = global.stage.context?.get_backend?.() ?? Clutter.get_default_backend();
    return backend.get_default_seat().create_virtual_device(type);
}

// Items built by hand carry their label in a child actor rather than in
// `label`, so fall back to the first label found among the children.
function labelOf(item) {
    const own = item.label?.text ?? item.label;
    if (typeof own === 'string')
        return own;

    const child = item.get_children?.()
        .find(actor => typeof actor.text === 'string' && actor.text !== '');
    return child?.text ?? null;
}

// One level deep: nothing in these menus nests further than Recent Items, and
// that one is opened explicitly because it fills itself on the way open.
function describeItem(item, withChildren = true) {
    return {
        label: labelOf(item),
        sensitive: item.sensitive ?? null,
        separator: item.constructor?.name?.includes('Separator') ?? false,
        submenu: !!item.menu,
        items: withChildren && item.menu
            ? (item.menu._getMenuItems?.() ?? []).map(child => describeItem(child, false))
            : null,
    };
}

// A number per panel button, given the first time the hook sees it, so the
// suite can tell a bar that was kept from one built again with the same titles.
const buttonSerials = new WeakMap();
let nextButtonSerial = 1;
function serialOf(button) {
    if (!button)
        return null;
    if (!buttonSerials.has(button))
        buttonSerials.set(button, nextButtonSerial++);
    return buttonSerials.get(button);
}

// What a menu holds is what it shows when it opens: Pear Up makes a menu's
// items the first time it opens, and the app menu again on every open. So the
// hook opens a closed menu, without animation, reads it and closes it again.
function itemsWhenOpen(menu) {
    if (!menu)
        return [];
    if (menu.isOpen)
        return menu._getMenuItems?.() ?? [];
    menu.open(BoxPointer.PopupAnimation.NONE);
    const items = menu._getMenuItems?.() ?? [];
    menu.close(BoxPointer.PopupAnimation.NONE);
    return items;
}

function median(values) {
    if (values.length === 0)
        return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
}

function percentile(values, p) {
    if (values.length === 0)
        return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

const round2 = v => (v === null ? null : Math.round(v * 100) / 100);

// Pear Up names its panel buttons after its own UUID, plus the System Menu.
const PEAR_UP_UUID = 'pear-up@maddinek.github.io';
const LOGO_ROLE = 'pearup-logo';
const SEARCH_ROLE = 'pearup-search';
const DECOY_ROLE = 'pear-up-test-decoy';
const LATE_ROLE_PREFIX = 'pear-up-test-late-';

// Kept here rather than on the extension object: disabling Pear Up makes the
// shell disable and enable again every extension loaded after it, this one
// included, so anything held per instance is lost exactly when the suite wants
// to see what Pear Up left behind. The indicators are the suite's to remove.
const lateIndicators = new Map();
let vitalsStandIn = null;

// A stand-in for an extension that keeps the clock where it wants it — Just
// Perfection with a position of its own, say — by moving it back whenever it is
// moved. Module-level for the same reason as the indicators: it has to outlive
// the re-enable that disabling Pear Up causes, so that it can be let go of.
let clockHolder = null;

// What the shell did while it started, as seen from this hook, which is enabled
// straight after Pear Up at login: whether the shell was still starting then,
// whether the overview was open by then, how often it began to show before the
// start finished, and whether it was open when it did. Module-level, so that the
// re-enable that disabling Pear Up causes does not start it over.
const startup = { seen: null, overviewAtEnable: null, showings: 0, overviewAtComplete: null };

function watchStartup() {
    if (startup.seen !== null)
        return;

    startup.seen = Main.layoutManager._startingUp;
    if (!startup.seen)
        return;

    startup.overviewAtEnable = Main.overview.visible;
    const showingId = Main.overview.connect('showing', () => startup.showings++);
    const completeId = Main.layoutManager.connect('startup-complete', () => {
        startup.overviewAtComplete = Main.overview.visible;
        Main.overview.disconnect(showingId);
        Main.layoutManager.disconnect(completeId);
    });
}

// A built-in screen for the brightness checks: the container's virtual monitor
// has no backlight, so the shell has no brightness to set. GNOME 49 and later
// set it through a monitor scale per backlit monitor, of a class the shell does
// not export; the shell is made to build one of its own for a monitor that
// stands in for a laptop's, whose backlight is this one. It behaves as mutter's
// does where the shell can see it: an int property, which GJS truncates a
// number to, clamped to its range, announced and written only when it changes.
// The range is framy's. Module-level, like the indicators above.
const FAKE_BACKLIGHT_MAX = 65535;
const brightnessTest = { backlight: null, writes: [] };

// Pear Up's 60 Hz switch talks to Mutter's DisplayConfig, and the container's
// virtual monitor has one mode and is not built in. This stands in for its two
// calls with the monitors of a GetCurrentState given as JSON, framy's own. It
// takes the parameters as Pear Up builds them for the bus and keeps them; an
// applied mode becomes the current one and the monitors are said to have
// changed. Like mutter, it keeps the serial for a mode change. Calls to one
// method can be held until released one by one, so the tests can change things
// while one is on its way: read when asked (`fresh` false), the answer leaves
// out what changes meanwhile; read when released, it has it.
const displayTest = { state: null, applied: [], hold: null, fresh: false, held: [] };

function setFakeMode(connector, modeId) {
    const monitor = displayTest.state?.[1].find(([[name]]) => name === connector);
    if (!monitor?.[1].some(([id]) => id === modeId))
        return false;
    for (const mode of monitor[1]) {
        if (mode[0] === modeId)
            mode[6]['is-current'] = true;
        else
            delete mode[6]['is-current'];
    }
    Main.layoutManager.emit('monitors-changed');
    return true;
}

function later(ms) {
    return new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
}

async function fakeDisplayConfig(method, parameters) {
    const copy = () => JSON.parse(JSON.stringify(displayTest.state));
    let state = copy();
    if (displayTest.hold === method) {
        await new Promise(release => displayTest.held.push({ method, release }));
        if (displayTest.fresh)
            state = copy();
    }
    if (method === 'GetCurrentState')
        return { recursiveUnpack: () => state };
    if (method !== 'ApplyMonitorsConfig' ||
        parameters?.get_type_string() !== '(uua(iiduba(ssa{sv}))a{sv})')
        throw new Error(`unexpected call ${method} ${parameters?.get_type_string()}`);
    const [serial, how, logical, properties] = parameters.recursiveUnpack();
    if (serial !== displayTest.state[0])
        throw new Error('The requested configuration is based on stale information');
    displayTest.applied.push({ method: how, logical, properties });
    await later(0);
    for (const [, , , , , monitors] of logical) {
        for (const [connector, mode] of monitors)
            setFakeMode(connector, mode);
    }
    return null;
}

function batteryRefresh() {
    return Main.extensionManager.lookup(PEAR_UP_UUID)?.stateObj?._batteryRefreshRate ?? null;
}
let FakeBacklight = null;

function fakeBacklight() {
    FakeBacklight ??= GObject.registerClass({
        GTypeName: 'PearUpTestFakeBacklight',
        Properties: {
            'brightness': GObject.ParamSpec.int('brightness', null, null,
                GObject.ParamFlags.READWRITE, 0, GLib.MAXINT32, 0),
        },
    }, class FakeBacklight extends GObject.Object {
        constructor() {
            super();
            this._target = Math.trunc(FAKE_BACKLIGHT_MAX / 2);
        }

        get brightnessMin() {
            return 0;
        }

        get brightnessMax() {
            return FAKE_BACKLIGHT_MAX;
        }

        get brightness() {
            return this._target;
        }

        set brightness(value) {
            const target = Math.min(FAKE_BACKLIGHT_MAX, Math.max(0, Math.trunc(value)));
            if (target === this._target)
                return;
            this._target = target;
            brightnessTest.writes.push([GLib.get_monotonic_time() / 1000, target]);
            this.notify('brightness');
        }

        // What mutter does when udev says the backlight changed: it reads the
        // level, and takes it for its own if it differs — one of the shell's
        // earlier writes, while a later one is still on its way, or a change
        // from outside.
        readBack(value) {
            if (value === this._target)
                return;
            this._target = value;
            this.notify('brightness');
        }
    });
    brightnessTest.backlight ??= new FakeBacklight();
    return brightnessTest.backlight;
}

const fakeMonitor = {
    get_backlight: () => brightnessTest.backlight,
    is_active: () => true,
    get_display_name: () => 'Built-in display (Pear Up test)',
    // GNOME 51 looks up saved brightness by monitor identity.
    get_vendor: () => 'Pear Up',
    get_product: () => 'Test display',
    get_serial: () => '1',
    get_color_mode_string: () => 'default',
    get_connector: () => 'eDP-1',
};

const fakeLogicalMonitor = {
    get_monitors: () => [fakeMonitor],
    get_number: () => 0,
};

// The panel box an actor is in, by the name Pear Up's settings and the shell's
// session layouts use for it.
function panelBoxOf(actor) {
    const parent = actor?.get_parent?.() ?? null;
    if (parent === Main.panel._leftBox)
        return 'left';
    if (parent === Main.panel._centerBox)
        return 'center';
    if (parent === Main.panel._rightBox)
        return 'right';
    return parent ? 'elsewhere' : null;
}

function panelBox(name) {
    return { left: Main.panel._leftBox, center: Main.panel._centerBox, right: Main.panel._rightBox }[name] ?? null;
}

// As Just Perfection moves it: out of wherever it is and into a box at index 0.
function moveClockTo(name) {
    const container = Main.panel.statusArea.dateMenu?.container;
    const box = panelBox(name);
    if (!container || !box)
        return false;
    container.get_parent()?.remove_child(container);
    box.insert_child_at_index(container, 0);
    return true;
}

// The child-added signal, under the name this release gives it.
function childAddedSignal(actor) {
    return GObject.signal_lookup('child-added', actor.constructor.$gtype)
        ? 'child-added' : 'actor-added';
}

// The overlay Pear Up draws magnified dock icons into. Found by name, the same
// way Looking Glass would find it.
const MAGNIFIER_NAME = 'pearup-dock-magnifier';
const BOUNCE_NAME = 'pearup-dock-bounce';

// The weight the theme actually resolved for an actor's text, as a Pango
// weight (400 regular, 700 bold) — what is drawn, rather than what a
// stylesheet hoped for.
function fontWeight(actor) {
    try {
        return actor?.get_theme_node()?.get_font()?.get_weight() ?? null;
    } catch {
        // Unmapped actors have no theme node; treat as unreadable.
        return null;
    }
}

function stageBox(actor) {
    const [x, y] = actor.get_transformed_position();
    const [width, height] = actor.get_transformed_size();
    return [x, y, width, height];
}

function rectBox(rect) {
    return rect ? [rect.x, rect.y, rect.width, rect.height] : null;
}

// A monitor, its work area and the bar's bottom edge, to measure things placed
// within them against.
function screenGeometry(index) {
    const monitor = Main.layoutManager.monitors[index];
    const [, panelY] = Main.layoutManager.panelBox.get_transformed_position();
    return {
        monitor: rectBox(monitor),
        workArea: rectBox(Main.layoutManager.getWorkAreaForMonitor(index)),
        panelBottom: panelY + Main.layoutManager.panelBox.height,
    };
}

// The notifications of the shell's screenshot source: one shared source from
// GNOME 49, one per shot before. Its iconName getter says null on GNOME 50, so
// the icon itself is read.
function screenshotNotifications() {
    return (Main.messageTray.getSources?.() ?? [])
        .filter(source => {
            const icon = source.icon ?? source.gicon;
            const name = icon instanceof Gio.ThemedIcon ? icon.get_names()[0] : source.iconName;
            return ['screenshooter-symbolic', 'screenshot-recorded-symbolic'].includes(name);
        })
        .flatMap(source => [...(source.notifications ?? [])]);
}

// The shell's swipe trackers, by what they move, and the touchpad settings each
// one's gesture held when first recorded: the shell's own Gio.Settings.
const shellTouchpadSettings = new WeakMap();

function swipeTrackers() {
    const controls = Main.overview._overview?.controls;
    const appDisplay = controls?._appDisplay;
    const found = [
        ['desktops', Main.wm._workspaceAnimation?._swipeTracker],
        ['overview', Main.overview._swipeTracker],
        ['overview desktops', controls?._workspacesDisplay?._swipeTracker],
        ['app grid', appDisplay?._swipeTracker],
    ];
    for (const icon of appDisplay?._folderIcons ?? [])
        found.push(['folder', icon?.view?._swipeTracker]);
    return found.filter(([, tracker]) => tracker?._touchpadGesture);
}

export default class TestHookExtension extends Extension {
    enable() {
        watchStartup();
        this._export = Gio.DBusExportedObject.wrapJSObject(IFACE, this);
        this._export.export(Gio.DBus.session, PATH);
    }

    disable() {
        this._measurement?.end({ error: 'the hook was disabled' });
        this._disarmShutdownProbe();
        this.WatchBarBuilds(false);
        this._stopWatchingAnimations();
        this.StandInLikeMagicLamp(false);
        this.LogoutCalls();
        this.ReleaseLeftEdge();
        this._stopBannerTrace();
        for (const stop of this._frameCounts ?? [])
            stop();
        this._frameCounts = null;
        this.TraceWork(false);
        this._pointer = null;
        this._keyboard = null;
        this._export?.unexport();
        this._export = null;
    }

    _pearUpRoles() {
        return Object.keys(Main.panel.statusArea)
            .filter(role => role === LOGO_ROLE || role.startsWith(`${PEAR_UP_UUID}-`))
            .sort();
    }

    // null only when there is no button to ask about. A release without the
    // gesture class answers false, which is the true answer to "does this
    // button take clicks through a gesture" rather than a missing one.
    _usesClickGesture(button) {
        if (!button)
            return null;
        if (!Clutter.ClickGesture)
            return false;

        return (button.get_actions?.() ?? [])
            .some(action => action instanceof Clutter.ClickGesture && action.enabled);
    }

    GetPanelState() {
        const roles = Object.keys(Main.panel.statusArea);
        const layout = Main.sessionMode?.panel ?? {};
        const system = Main.panel.statusArea.quickSettings?._system;
        const powerIcon = system?._indicator ?? system;
        const activities = Main.panel.statusArea['activities'];
        const activitiesActor = activities?.container ?? activities;
        const search = Main.panel.statusArea[SEARCH_ROLE];
        const dateMenu = Main.panel.statusArea.dateMenu;
        const clockLabel = dateMenu?.label_actor ?? dateMenu;

        // What the shell thinks is in front, which is what decides whether Pear
        // Up builds any application menus at all.
        const focus = global.display.get_focus_window();
        const focusInfo = focus ? {
            title: focus.get_title(),
            wmClass: focus.get_wm_class(),
            windowType: focus.get_window_type(),
            minimized: focus.minimized,
            onWorkspace: focus.showing_on_its_workspace?.() ?? null,
        } : null;

        return JSON.stringify({
            focusWindow: focusInfo,
            windowCount: global.get_window_actors().length,
            panelRoles: roles,
            hasSystemMenu: roles.includes(LOGO_ROLE),
            menuButtons: roles.filter(r => r.startsWith(`${PEAR_UP_UUID}-`)).length,
            panelStyled: Main.panel.has_style_class_name('pearup-panel'),
            dockPlainFocus: Main.layoutManager.uiGroup.has_style_class_name('pearup-dock-plain-focus'),
            clockInRight: (layout.right ?? []).includes('dateMenu'),
            clockInCentre: (layout.center ?? []).includes('dateMenu'),
            // Where the clock actually is, which another extension can change
            // without touching the layout above.
            clockBox: panelBoxOf(dateMenu?.container),
            clockIsLastOnRight: Main.panel._rightBox.get_last_child() === dateMenu?.container,
            powerIconFound: !!powerIcon,
            powerIconVisible: powerIcon ? powerIcon.visible : null,
            powerIconName: powerIcon?.icon_name ?? null,
            // The clock's own label, and the Quick Settings button whose weight
            // the battery percentage inherits.
            clockWeight: fontWeight(clockLabel),
            statusWeight: fontWeight(Main.panel.statusArea.quickSettings),
            activitiesVisible: activitiesActor ? activitiesActor.visible : null,
            hasSearchButton: !!search,
            searchButtonVisible: search ? search.visible : null,
            overviewVisible: Main.overview.visible,
            // Which way the button is wired for clicks. Calling the handler
            // proves what a click does but not that a click can reach it, and
            // the answer differs by release: GNOME 50 recognises presses through
            // a gesture, older versions deliver an event. Reported so the suite
            // can check the wiring suits the shell it is running on.
            clutterHasClickGesture: !!Clutter.ClickGesture,
            // Ground truth: how the shell wires a panel button of its own.
            shellUsesClickGesture: this._usesClickGesture(Main.panel.statusArea.dateMenu),
            searchUsesClickGesture: this._usesClickGesture(search),
        });
    }

    // Put a window in front. A headless shell has no pointer or keyboard to do
    // it, and it starts with nothing focused at all — in the overview, unless
    // Pear Up's Start on the Desktop kept it out — so without this there is
    // never an application for the menu bar to describe.
    FocusFirstWindow() {
        Main.overview.hide();

        const actor = global.get_window_actors()
            .find(a => a.meta_window?.get_window_type() === 0);
        if (!actor)
            return false;

        actor.meta_window.activate(global.get_current_time());
        return true;
    }

    HideOverview() {
        Main.overview.hide();
        return true;
    }

    // The Quick Settings system indicator is the power glyph only where there
    // is no battery; on a laptop the shell turns it into the battery once UPower
    // answers. Whichever this session has, this makes the other the way the
    // shell's own status/system.js does: a battery gicon, or the glyph by name.
    SetPowerIcon(iconName) {
        const icon = Main.panel.statusArea.quickSettings?._system?._indicator;
        if (!icon)
            return false;

        if (iconName === 'system-shutdown-symbolic')
            icon.icon_name = iconName;
        else
            icon.set({ gicon: new Gio.ThemedIcon({ name: iconName, use_default_fallbacks: false }) });
        return true;
    }

    // The one place this reaches into Pear Up, and only because there is no way
    // around it: a headless shell has no pointer, and on GNOME 50 the button is
    // driven by a ClickGesture, which cannot be made to recognise without one.
    // Calling the handler tests what a click does — the dispatch it defers, the
    // backend it picks, the search it opens — but not Clutter's recognition of
    // the click itself, which belongs to the shell and not to this extension.
    ActivateSearch() {
        const button = Main.panel.statusArea[SEARCH_ROLE];
        if (typeof button?._activate !== 'function')
            return false;

        button._activate();
        return true;
    }

    // Stand in for the kind of extension that puts its own button at the left
    // edge of the panel — a distro logo menu, say, which is enabled by default
    // on Bazzite. Pear Up used to assume that slot was its own and inserted the
    // menu bar at fixed indices, which pushed its System Menu further right with
    // every menu it added.
    ClaimLeftEdge() {
        if (this._decoy)
            return true;

        this._decoy = new PanelMenu.Button(0.5, 'Test Decoy', true);
        this._decoy.add_child(new St.Icon({
            icon_name: 'start-here-symbolic',
            style_class: 'system-status-icon',
        }));
        Main.panel.addToStatusArea(DECOY_ROLE, this._decoy, 0, 'left');
        return true;
    }

    ReleaseLeftEdge() {
        this._decoy?.destroy();
        this._decoy = null;
        return true;
    }

    LeftBoxOrder() {
        const roles = Main.panel._leftBox.get_children().map(container => {
            const role = Object.keys(Main.panel.statusArea).find(
                r => Main.panel.statusArea[r]?.container === container);
            return role ?? 'unknown';
        });
        return JSON.stringify(roles);
    }

    // Stand in for an extension that puts an indicator on the panel after Pear Up
    // is enabled: Vitals, which loads later, or the tray icon of an app that
    // starts once the session is up. Added the way they add theirs, through
    // addToStatusArea into the right box, with nothing of Pear Up's involved.
    AddLateIndicator(name) {
        const role = `${LATE_ROLE_PREFIX}${name}`;
        if (lateIndicators.has(name))
            return false;

        const button = new PanelMenu.Button(0.5, `Test Late Indicator ${name}`, true);
        button.add_child(new St.Icon({
            icon_name: 'start-here-symbolic',
            style_class: 'system-status-icon',
        }));
        Main.panel.addToStatusArea(role, button, 0, 'right');
        lateIndicators.set(name, button);
        return true;
    }

    RemoveLateIndicators() {
        for (const button of lateIndicators.values())
            button.destroy();
        lateIndicators.clear();
        vitalsStandIn?.button.destroy();
        vitalsStandIn = null;
        return true;
    }

    // The horizontal padding each button computed after the theme and any
    // inline style, beside the Quick Settings button's, which the shell builds
    // and Pear Up has long since spaced. In theme-node lengths, which are scaled
    // by the monitor's scale factor, so that comes along to divide it out.
    MeasureLateIndicators() {
        const measure = button => {
            const node = button.get_theme_node();
            return {
                natHPadding: node.get_length('-natural-hpadding'),
                minHPadding: node.get_length('-minimum-hpadding'),
            };
        };

        return JSON.stringify({
            scale: St.ThemeContext.get_for_stage(global.stage).scale_factor,
            reference: measure(Main.panel.statusArea.quickSettings),
            indicators: Object.fromEntries(
                [...lateIndicators].map(([name, button]) => [name, measure(button)])),
        });
    }

    // Built the way Vitals builds its panel button: a box of icon and value
    // pairs, carrying the classes its stylesheet (stylesheet.css, here) styles
    // them by. Like the indicators above it arrives after Pear Up is enabled.
    AddVitalsStandIn() {
        if (vitalsStandIn)
            return false;

        const button = new PanelMenu.Button(0.5, 'Test Vitals', true);
        const menu = new St.BoxLayout({ style_class: 'vitals-panel-menu' });
        const labels = ['12%', '48\u00b0C'].map(text => {
            const item = new St.BoxLayout({ style_class: 'vitals-panel-item' });
            item.add_child(new St.Icon({
                icon_name: 'start-here-symbolic',
                style_class: 'system-status-icon',
            }));
            const label = new St.Label({
                style_class: 'vitals-panel-label',
                text,
                y_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            item.add_child(label);
            menu.add_child(item);
            return label;
        });
        button.add_child(menu);
        Main.panel.addToStatusArea(`${LATE_ROLE_PREFIX}vitals`, button, 0, 'right');
        vitalsStandIn = { button, menu, label: labels[0] };
        return true;
    }

    // What the theme resolved for the readouts: the gap between them, and the
    // size and weight of a value, beside the clock's size, which is the bar's
    // own type. Sizes are Pango units, so only their ratio means anything here.
    MeasureVitalsStandIn() {
        if (!vitalsStandIn)
            return JSON.stringify(null);

        const { menu, label } = vitalsStandIn;
        const dateMenu = Main.panel.statusArea.dateMenu;
        const pangoSize = actor => actor.get_theme_node().get_font().get_size();
        return JSON.stringify({
            scale: St.ThemeContext.get_for_stage(global.stage).scale_factor,
            spacing: menu.get_theme_node().get_length('spacing'),
            labelPangoSize: pangoSize(label),
            labelWeight: fontWeight(label),
            barPangoSize: pangoSize(dateMenu?.label_actor ?? dateMenu),
        });
    }

    // The computed type size of the System Menu, after the theme and any
    // inline style have been applied. A test that only round-trips the
    // setting would stay green even if the labels never changed size.
    MeasureSystemMenu() {
        const button = Main.panel.statusArea[LOGO_ROLE];
        if (!button?.menu)
            return JSON.stringify(null);

        // The items have to be on stage for the theme node to exist, so the
        // font size is the one actually drawn rather than a style string that
        // might never have been applied.
        button.menu.open(false);

        const labels = [];
        const collect = actor => {
            if (actor instanceof St.Label && actor.text)
                labels.push(actor);
            for (const child of actor.get_children?.() ?? [])
                collect(child);
        };
        for (const item of button.menu._getMenuItems?.() ?? [])
            collect(item);

        const items = labels.slice(0, 6).map(label => {
            let pangoSize = 0;
            try {
                const font = label.get_theme_node()?.get_font();
                pangoSize = font?.get_size() ?? 0;
            } catch {
                // Unmapped actors have no theme node; treat as unreadable.
            }
            return {
                label: label.text,
                pangoSize,
                height: label.height,
                itemHeight: label.get_parent?.()?.height ?? 0,
            };
        });

        button.menu.close();
        return JSON.stringify({ items });
    }

    // The computed spacing and type of each menu-bar title, after the theme
    // and any inline style have been applied. ButtonBox derives its layout
    // from the two hpadding theme properties, so those — not a style string —
    // are what a test has to see change.
    MeasureBarTitles() {
        const titles = this._pearUpRoles()
            .filter(role => role.startsWith(PEAR_UP_UUID))
            .map(role => {
                const button = Main.panel.statusArea[role];
                if (!button)
                    return null;

                let labelPangoSize = 0;
                try {
                    labelPangoSize = button.label?.get_theme_node()
                        ?.get_font()?.get_size() ?? 0;
                } catch {
                    // Unmapped labels have no theme node; treat as unreadable.
                }

                const node = button.get_theme_node();
                return {
                    role,
                    natHPadding: node.get_length('-natural-hpadding'),
                    minHPadding: node.get_length('-minimum-hpadding'),
                    labelPangoSize,
                    labelWeight: fontWeight(button.label),
                    appMenu: button.has_style_class_name('pearup-app-menu'),
                };
            })
            .filter(Boolean);
        return JSON.stringify(titles);
    }

    // Opens a top-level dropdown by title, for a follow-up geometry read.
    // The box pointer places itself on a later frame, so the suite sleeps
    // between opening and measuring - a blocking sleep here would freeze the
    // very loop that has to do the placing.
    OpenTopMenu(label) {
        for (const role of this._pearUpRoles()) {
            const button = Main.panel.statusArea[role];
            if ((button?.label?.text ?? null) !== label || !button?.menu)
                continue;
            button.menu.open(false);
            return JSON.stringify({ role });
        }
        return JSON.stringify(null);
    }

    CloseTopMenu(label) {
        for (const role of this._pearUpRoles()) {
            const button = Main.panel.statusArea[role];
            if ((button?.label?.text ?? null) !== label || !button?.menu)
                continue;
            button.menu.close();
            return JSON.stringify({ closed: true });
        }
        return JSON.stringify(null);
    }

    // Stage coordinates of a top-level dropdown and its source button, taken
    // while the dropdown is open. A left-aligned menu puts the two left edges
    // together; this is the comparison an alignment test has to make.
    MeasureMenuGeometry(label) {
        for (const role of this._pearUpRoles()) {
            const button = Main.panel.statusArea[role];
            const title = button?.label?.text ?? null;
            if (title !== label || !button?.menu)
                continue;

            if (!button.menu.isOpen)
                return JSON.stringify(null);

            const actor = button.menu._boxPointer ?? button.menu.actor;
            const [menuX] = actor.get_transformed_position();
            const [buttonX] = button.get_transformed_position();
            const translationX = actor.translation_x;
            const finite = v => typeof v === 'number' && Number.isFinite(v);
            const geometry = {
                role,
                menuX: finite(menuX) ? Math.round(menuX) : null,
                buttonX: finite(buttonX) ? Math.round(buttonX) : null,
                menuWidth: actor.get_width(),
                items: button.menu._getMenuItems().map(item => ({
                    label: labelOf(item),
                    box: stageBox(item),
                })),
                translationX: finite(translationX) ? Math.round(translationX) : null,
                offset: finite(menuX) && finite(buttonX)
                    ? Math.round(menuX - buttonX) : null,
            };
            return JSON.stringify(geometry);
        }
        return JSON.stringify(null);
    }

    // A pointer of the shell's own, moved through the same input path a mouse
    // takes, so hover and crossing events reach the dock exactly as they would
    // on a desktop. A headless shell has no pointer otherwise.
    MovePointer(x, y) {
        this._pointer ??= virtualDevice(Clutter.InputDeviceType.POINTER_DEVICE);
        this._pointer.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
        return true;
    }

    ClickAt(x, y) {
        this.MovePointer(x, y);
        for (const state of [Clutter.ButtonState.PRESSED, Clutter.ButtonState.RELEASED])
            this._pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, state);
        return true;
    }

    // A chord typed on a keyboard of the shell's own, through the same path a
    // real one takes, so the shell's keybindings see it. Keys are keysym names
    // such as Super_L and q, pressed in order and released in reverse.
    PressKeys(keys) {
        const keyvals = keys.map(name => Clutter[`KEY_${name}`]);
        if (keyvals.some(keyval => keyval === undefined))
            return false;
        this._keyboard ??= virtualDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        // Millisecond stamps, comparable to global.get_current_time().
        let time = global.get_current_time();
        for (const keyval of keyvals)
            this._keyboard.notify_keyval(time++, keyval, Clutter.KeyState.PRESSED);
        for (const keyval of [...keyvals].reverse())
            this._keyboard.notify_keyval(time++, keyval, Clutter.KeyState.RELEASED);
        return true;
    }

    // Samples the scale, pivot and opacity of the windows of one class from the
    // moment the compositor maps or destroys them, every few milliseconds,
    // until the animation is over. The slow-down factor stretches the
    // shell's animations so there are enough samples to tell them apart;
    // 1 puts it back.
    WatchWindowAnimations(wmClass, slowDown) {
        this._stopWatchingAnimations();
        St.Settings.get().slow_down_factor = slowDown;
        if (!wmClass)
            return false;
        this._animations = { open: [], close: [] };
        const watch = (kind, actor) => {
            if (actor.meta_window?.get_wm_class() !== wmClass)
                return;
            const samples = [];
            this._animations[kind].push(samples);
            const start = GLib.get_monotonic_time();
            let gone = false;
            let sourceId = 0;
            const destroyId = actor.connect('destroy', () => {
                gone = true;
            });
            const stop = () => {
                this._animationSources.delete(sourceId);
                return GLib.SOURCE_REMOVE;
            };
            const sample = () => {
                if (gone) {
                    samples.push({ t: (GLib.get_monotonic_time() - start) / 1000, gone: true });
                    return stop();
                }
                const [px, py] = actor.get_pivot_point();
                samples.push({
                    t: (GLib.get_monotonic_time() - start) / 1000,
                    sx: actor.scale_x, sy: actor.scale_y, px, py,
                    opacity: actor.opacity,
                    ownEase: Object.hasOwn(actor, 'ease'),
                });
                if (samples.length < 400)
                    return GLib.SOURCE_CONTINUE;
                actor.disconnect(destroyId);
                return stop();
            };
            sample();
            sourceId = GLib.timeout_add(GLib.PRIORITY_HIGH, 8, sample);
            this._animationSources.add(sourceId);
        };
        this._animationSignals = [
            global.window_manager.connect('map', (_wm, actor) => watch('open', actor)),
            global.window_manager.connect('destroy', (_wm, actor) => watch('close', actor)),
        ];
        return true;
    }

    _stopWatchingAnimations() {
        for (const id of this._animationSignals ?? [])
            global.window_manager.disconnect(id);
        this._animationSignals = [];
        for (const id of this._animationSources ?? [])
            GLib.source_remove(id);
        this._animationSources = new Set();
    }

    // What was sampled, and whether anything is left behind: windows the shell
    // still counts as mapping or being destroyed, window actors with an ease()
    // of their own, and whether the shell's _shouldAnimateActor is its own.
    GetWindowAnimations() {
        const own = Main.wm._shouldAnimateActor;
        return JSON.stringify({
            ...(this._animations ?? { open: [], close: [] }),
            mapping: Main.wm._mapping?.size ?? null,
            destroying: Main.wm._destroying?.size ?? null,
            ownEase: global.get_window_actors().filter(actor => Object.hasOwn(actor, 'ease')).length,
            shouldAnimateActor: own === WindowManager.WindowManager.prototype._shouldAnimateActor
                ? 'the shell\'s' : own?.name ?? null,
            shouldAnimateActorOwn: Object.hasOwn(Main.wm, '_shouldAnimateActor'),
            animations: St.Settings.get().enable_animations,
        });
    }

    // Wraps the window manager's _shouldAnimateActor the way Magic Lamp does
    // when it is enabled: the method found then is kept and called, and its
    // own goes on the instance. Off puts back what was kept, as Magic Lamp's
    // disable() does.
    StandInLikeMagicLamp(on) {
        if (on && !this._lampKept) {
            const kept = Main.wm._shouldAnimateActor;
            this._lampKept = { kept, own: Object.hasOwn(Main.wm, '_shouldAnimateActor') };
            Main.wm._shouldAnimateActor = function (actor, types) {
                return kept.call(Main.wm, actor, types);
            };
        } else if (!on && this._lampKept) {
            if (this._lampKept.own)
                Main.wm._shouldAnimateActor = this._lampKept.kept;
            else
                delete Main.wm._shouldAnimateActor;
            this._lampKept = null;
        }
        return true;
    }

    CloseWindows(wmClass) {
        const windows = global.display.list_all_windows()
            .filter(window => window.get_wm_class() === wmClass);
        for (const window of windows)
            window.delete(global.get_current_time());
        return windows.length;
    }

    // Exercise the real Mutter transitions, including fullscreen vs maximize.
    SetWindowsState(wmClass, state) {
        const windows = global.display.list_all_windows()
            .filter(window => window.get_wm_class() === wmClass);
        for (const window of windows) {
            if (state === 'minimize') {
                window.minimize();
            } else if (state === 'unminimize') {
                window.unminimize();
            } else if (state === 'fullscreen') {
                window.make_fullscreen();
            } else if (state === 'unfullscreen') {
                window.unmake_fullscreen();
            } else {
                // mutter 49 dropped the flags these took.
                const method = state === 'maximize' ? 'maximize' : 'unmaximize';
                if (window[method].length > 0)
                    window[method](Meta.MaximizeFlags.BOTH);
                else
                    window[method]();
            }
        }
        return windows.length;
    }

    CountWindows(wmClass) {
        return global.get_window_actors()
            .filter(actor => actor.meta_window?.get_wm_class() === wmClass).length;
    }

    // The right-click menu of a dock icon, opened the way Dash to Dock opens it
    // for a long press. A synthetic right click would need a pointer button the
    // shell's gestures accept, which is more than this needs to prove.
    _dockAppIcon(appId) {
        for (const dock of Main.layoutManager.uiGroup.get_children()) {
            if (dock.name !== 'dashtodockContainer' || !dock.dash?._box)
                continue;
            const item = dock.dash._box.get_children()
                .find(slot => slot.child?.app?.get_id?.() === appId);
            if (item)
                return item.child;
        }
        return null;
    }

    // A click on a dock icon, as Dash to Dock handles one: a stopped app is
    // launched, through the shell, with startup notification.
    ActivateDockApp(appId) {
        const icon = this._dockAppIcon(appId);
        if (typeof icon?.activate !== 'function')
            return false;
        icon.activate(1);
        return true;
    }

    // Launches an app the way the overview does, whether or not it is in the
    // dock. Answers with its state right after, as a Shell.AppState number.
    LaunchApp(appId) {
        const app = Shell.AppSystem.get_default().lookup_app(appId);
        if (!app)
            return 'missing';
        app.activate();
        return String(app.state);
    }

    // A window asking for attention, as mutter marks one: only a window that
    // is covered or elsewhere can, so where mutter declines the signal is sent
    // the way mutter would have sent it.
    DemandAttention(wmClass) {
        const window = global.get_window_actors()
            .map(actor => actor.meta_window)
            .find(win => win?.get_wm_class() === wmClass);
        if (!window)
            return 'missing';
        window.set_demands_attention();
        if (window.demands_attention)
            return 'mutter';
        global.display.emit('window-demands-attention', window);
        return 'emitted';
    }

    FocusWindowOf(wmClass) {
        const window = global.get_window_actors()
            .map(actor => actor.meta_window)
            .find(win => win?.get_wm_class() === wmClass);
        if (!window)
            return false;
        window.activate(global.get_current_time());
        return true;
    }

    OpenDockMenu(appId) {
        const icon = this._dockAppIcon(appId);
        if (typeof icon?.popupMenu !== 'function')
            return false;
        icon.popupMenu();
        return true;
    }

    CloseDockMenu(appId) {
        const menu = this._dockAppIcon(appId)?._menu;
        if (!menu?.isOpen)
            return false;
        menu.close();
        return true;
    }

    // Marks a dock icon as the focused app's through Dash to Dock's own
    // `focused` property, which is what puts its `.focused` style class on —
    // the container's applications launch nothing, so none is ever in front.
    // Dash to Dock sets it again on the next focus change.
    SetDockIconFocused(appId, focused) {
        const icon = this._dockAppIcon(appId);
        if (typeof icon?.focused !== 'boolean')
            return false;
        icon.focused = focused;
        return true;
    }

    // What the overview announces when an app icon starts or stops being
    // dragged — a dock icon being reordered, say — without a drag to go with
    // it, which would need a pointer button held down through the DND grab.
    SignalItemDrag(begin) {
        if (begin)
            Main.overview.beginItemDrag(this);
        else
            Main.overview.endItemDrag(this);
        return true;
    }

    // What GNOME itself says about the system actions, which is what the System
    // Menu's items have to follow. canLogout in particular is not "may this
    // user log out": it is whether the shell offers an entry for it.
    GetSystemActions() {
        const actions = SystemActions.getDefault();
        return JSON.stringify({
            canLogout: actions.canLogout,
            canSuspend: actions.canSuspend,
            canRestart: actions.canRestart,
            canPowerOff: actions.canPowerOff,
            canLockScreen: actions.canLockScreen,
        });
    }

    // Says what the shell would say for one action, as when the answers from
    // gnome-session and polkit arrive after the menu was built — with the
    // notification the shell sends for them, or without, as polkit's changes
    // arrive. Reaches into the shell's own bookkeeping, which is the only way
    // to put the answer where a real session has it.
    SetSystemAction(id, available, notify) {
        const actions = SystemActions.getDefault();
        const action = actions._actions?.get(id);
        if (!action)
            return false;

        action.available = available;
        if (notify)
            actions.notify(ACTION_PROPERTIES[id]);
        return true;
    }

    // Opens the System Menu and reads it in the same call, before the shell
    // gets back to its main loop: what the items say at the moment the menu
    // appears, not what they come to say.
    OpenSystemMenu() {
        const menu = Main.panel.statusArea[LOGO_ROLE]?.menu;
        if (!menu)
            return JSON.stringify(null);

        menu.open(false);
        return JSON.stringify((menu._getMenuItems?.() ?? []).map(item => describeItem(item, false)));
    }

    CloseSystemMenu() {
        Main.panel.statusArea[LOGO_ROLE]?.menu?.close();
        return true;
    }

    // Activates an item of the System Menu by the start of its label, which runs
    // what a click on it runs without needing a pointer.
    ActivateSystemMenuItem(prefix) {
        const item = (Main.panel.statusArea[LOGO_ROLE]?.menu?._getMenuItems?.() ?? [])
            .find(candidate => labelOf(candidate)?.startsWith(prefix));
        if (!item)
            return false;

        item.activate(Clutter.get_current_event());
        return true;
    }

    // Answers for gnome-session until LogoutCalls() lets go of it, and records
    // what Log Out asks it. Its name is claimed asynchronously, so the suite
    // waits a moment after this before it clicks.
    StandInForSession() {
        if (this._session)
            return true;

        this._logoutModes = [];
        this._sessionExport = Gio.DBusExportedObject.wrapJSObject(SESSION_IFACE, {
            Logout: mode => {
                this._logoutModes.push(mode);
            },
        });
        this._sessionExport.export(Gio.DBus.session, '/org/gnome/SessionManager');
        this._session = Gio.bus_own_name_on_connection(Gio.DBus.session,
            'org.gnome.SessionManager', Gio.BusNameOwnerFlags.NONE, null, null);
        return true;
    }

    // The modes Log Out has asked for since StandInForSession(), and the name back.
    LogoutCalls() {
        const modes = this._logoutModes ?? [];
        if (this._session) {
            Gio.bus_unown_name(this._session);
            this._session = 0;
        }
        this._sessionExport?.unexport();
        this._sessionExport = null;
        this._logoutModes = null;
        return JSON.stringify(modes);
    }

    // What Pear Up has put in the message tray: its notifications are how it
    // says that something a click was meant to do could not be done.
    PearUpNotifications() {
        const found = [];
        for (const source of Main.messageTray.getSources()) {
            for (const notification of source.notifications ?? []) {
                // `body` is newer than the banner text of the older releases.
                if (notification.title === 'Pear Up')
                    found.push(notification.body ?? notification.bannerBodyText ?? null);
            }
        }
        return JSON.stringify(found);
    }

    // A picture of the stage, painted straight into an offscreen buffer. The
    // screencast route in assert.py needs PipeWire to agree a format with an
    // encoder, which some releases' media stacks never manage; painting the
    // stage needs nothing but the compositor, so it works wherever the shell
    // does. Answers once the file is written.
    SaveStageAsync([path], invocation) {
        this._saveStage(path).then(
            saved => invocation.return_value(new GLib.Variant('(b)', [saved])),
            e => {
                console.warn('[pear-up-test-hook] stage capture failed:', e);
                invocation.return_value(new GLib.Variant('(b)', [false]));
            });
    }

    async _saveStage(path) {
        const shooter = new Shell.Screenshot();
        const [content, scale] = await shooter.screenshot_stage_to_content();
        const stream = Gio.File.new_for_path(path)
            .replace(null, false, Gio.FileCreateFlags.NONE, null);
        await Shell.Screenshot.composite_to_stream(content.get_texture(),
            0, 0, -1, -1, scale, null, 0, 0, 1, stream);
        stream.close(null);
        return true;
    }

    // How many frames the shell's frame clocks ran over `ms` milliseconds: the
    // stage's before-update, which every frame clock dispatch emits whether or
    // not anything is then redrawn, so a timeline left running with nothing
    // to show is counted too. With `ticking` a repeating timeline of the
    // hook's own runs meanwhile, which shows what a busy clock counts here.
    CountFramesAsync([ms, ticking], invocation) {
        let frames = 0;
        const id = global.stage.connect('before-update', () => frames++);
        let timeline = null;
        if (ticking) {
            timeline = new Clutter.Timeline({ actor: global.stage, duration: 1000, repeat_count: -1 });
            timeline.start();
        }
        this._frameCounts ??= new Set();
        let timeoutId = 0;
        const stop = () => {
            this._frameCounts?.delete(stop);
            if (timeoutId)
                GLib.source_remove(timeoutId);
            timeoutId = 0;
            global.stage.disconnect(id);
            timeline?.stop();
            invocation.return_value(new GLib.Variant('(u)', [frames]));
        };
        timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            timeoutId = 0;
            stop();
            return GLib.SOURCE_REMOVE;
        });
        this._frameCounts.add(stop);
    }

    // Adds and takes away plain actors in the UI group, as menus, tooltips and
    // notifications do all the time, none of them a dock — or, given Dash to
    // Dock's name, ones that could be one until looked at.
    ChurnUiGroup(count, name) {
        for (let i = 0; i < count; i++) {
            const actor = new Clutter.Actor({ name: name || 'pear-up-test-churn' });
            Main.layoutManager.uiGroup.add_child(actor);
            actor.destroy();
        }
        return true;
    }

    // When each frame ran, in ms from the start, over `ms`: a clock that ticks
    // shows as a steady beat, a one-off as a burst.
    FrameTimesAsync([ms], invocation) {
        const start = GLib.get_monotonic_time();
        const times = [];
        const id = global.stage.connect('before-update',
            () => times.push(Math.round((GLib.get_monotonic_time() - start) / 1000)));
        this._frameCounts ??= new Set();
        let timeoutId = 0;
        const stop = () => {
            this._frameCounts?.delete(stop);
            if (timeoutId)
                GLib.source_remove(timeoutId);
            timeoutId = 0;
            global.stage.disconnect(id);
            invocation.return_value(new GLib.Variant('(s)', [JSON.stringify(times)]));
        };
        timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            timeoutId = 0;
            stop();
            return GLib.SOURCE_REMOVE;
        });
        this._frameCounts.add(stop);
    }

    // Who adds main-loop work while tracing is on: every timeout, idle and
    // timeline started from an extension's file, by the place that started it,
    // with how often it was added and how often it ran. Only work added once
    // tracing is on is seen, so to see what an extension keeps running, trace
    // from before it is enabled. On returns the trace so far, which a caller
    // can subtract; off returns it too, and puts GLib and Clutter back.
    TraceWork(on) {
        if (on) {
            if (this._traceRestore)
                return JSON.stringify(Object.fromEntries(
                    [...this._trace].map(([place, counts]) => [place, { ...counts }])));
            const counts = new Map();
            this._trace = counts;
            const where = () => {
                const lines = (new Error().stack ?? '').split('\n').slice(2);
                const line = lines.find(l => l.includes('/extensions/') &&
                    !l.includes('pear-up-test-hook')) ?? lines.find(l => !l.includes('pear-up-test-hook'));
                return (line ?? '?').replace(/^.*\/extensions\//, '').replace(/^.*@resource:\/\/\/org\/gnome\/shell\//, 'shell/');
            };
            const entry = key => {
                let found = counts.get(key);
                if (!found)
                    counts.set(key, found = { added: 0, ran: 0 });
                return found;
            };
            const restore = [];
            for (const name of ['timeout_add', 'timeout_add_seconds', 'idle_add']) {
                const original = GLib[name];
                GLib[name] = function (...args) {
                    const record = entry(`${name} ${where()}`);
                    record.added++;
                    const index = args.findIndex(arg => typeof arg === 'function');
                    if (index >= 0) {
                        const fn = args[index];
                        args[index] = (...callArgs) => {
                            record.ran++;
                            return fn(...callArgs);
                        };
                    }
                    return original.apply(GLib, args);
                };
                restore.push(() => (GLib[name] = original));
            }
            const start = Clutter.Timeline.prototype.start;
            Clutter.Timeline.prototype.start = function (...args) {
                entry(`timeline ${where()}`).added++;
                return start.apply(this, args);
            };
            restore.push(() => (Clutter.Timeline.prototype.start = start));
            const ease = Clutter.Actor.prototype.ease;
            Clutter.Actor.prototype.ease = function (...args) {
                entry(`ease ${where()}`).added++;
                return ease.apply(this, args);
            };
            restore.push(() => (Clutter.Actor.prototype.ease = ease));
            this._traceRestore = restore;
            return '{}';
        }
        for (const undo of this._traceRestore ?? [])
            undo();
        this._traceRestore = null;
        const trace = Object.fromEntries(this._trace ?? []);
        this._trace = null;
        return JSON.stringify(trace);
    }

    _backgroundAlpha(actor) {
        try {
            return actor.get_theme_node().get_background_color().alpha;
        } catch {
            return null;
        }
    }

    // Dash to Dock's docks and what is drawn over them, in stage coordinates.
    // Reads Dash to Dock's actor tree the way Pear Up's magnifier does — its
    // dash items, each one's BaseIcon and the St.Icon inside it — but nothing
    // of Pear Up's beyond the overlay's name, so the suite compares what is on
    // screen rather than what the magnifier believes.
    GetDockState() {
        const children = Main.layoutManager.uiGroup.get_children();

        const docks = children
            .filter(actor => actor.name === 'dashtodockContainer' && actor.dash?._box)
            .map(dock => {
                const { dash } = dock;
                const slots = [...dash._box.get_children(), dash._showAppsIcon]
                    .filter(slot => slot?.visible && slot.mapped);
                const items = slots.map(slot => {
                    const base = slot.child?.icon ?? slot.icon;
                    const icon = base?.icon instanceof St.Icon ? base.icon : null;
                    const siblings = icon
                        ? base.get_parent().get_children().filter(child => child !== base)
                        : [];
                    return {
                        kind: icon ? 'icon' : 'other',
                        id: slot === dash._showAppsIcon
                            ? 'show-apps'
                            : slot.child?.app?.get_id?.() ?? null,
                        slot: stageBox(slot),
                        icon: icon ? stageBox(icon) : null,
                        opacity: icon ? base.opacity : slot.opacity,
                        // The St.Icon's own opacity, which the bounce hides.
                        iconOpacity: icon ? icon.opacity : null,
                        // Dash to Dock's urgent wiggle turns the icon's bin,
                        // which skews the box read for the icon.
                        iconRotation: icon ? icon.get_parent()?.rotation_angle_z ?? 0 : null,
                        appState: slot.child?.app?.state ?? null,
                        siblingOpacities: siblings.map(child => child.opacity),
                        focused: slot.child?.focused ?? null,
                        // The backdrop Dash to Dock draws behind a focused
                        // (or hovered) icon: the BaseIcon's background.
                        backdropAlpha: icon ? this._backgroundAlpha(base) : null,
                        label: slot.label ? {
                            visible: slot.label.visible,
                            translation: [slot.label.translation_x, slot.label.translation_y],
                        } : null,
                    };
                });
                const next = children[children.indexOf(dock) + 1];
                // Blur my Shell's dock blur, beside the dash; its background
                // is clipped to where the blur is drawn.
                const blur = dash.get_parent()?.get_children()
                    .find(child => child.name === 'bms-dash-backgroundgroup');
                const blurred = blur?.get_first_child();
                return {
                    position: dock._position,
                    slideX: dock._slider?.slideX ?? null,
                    blur: blur ? {
                        visible: blur.visible,
                        box: stageBox(blur),
                        clip: blurred?.has_clip ? blurred.get_clip() : null,
                        clipOrigin: blurred ? [...blurred.get_transformed_position()] : null,
                    } : null,
                    box: stageBox(dock),
                    background: dash._background ? stageBox(dash._background) : null,
                    backgroundOpacity: dash._background?.opacity ?? null,
                    hover: dock._box?.hover ?? null,
                    nextSibling: next?.name ?? null,
                    items,
                };
            });

        const overlays = children
            .filter(actor => actor.name === MAGNIFIER_NAME)
            .map(overlay => ({
                children: overlay.get_children().map(child => ({
                    type: child instanceof St.Icon ? 'icon'
                        : child instanceof Clutter.Clone ? 'clone' : 'other',
                    box: stageBox(child),
                    scale: [child.scale_x, child.scale_y],
                    clip: child.has_clip ? child.get_clip() : null,
                    opacity: child.opacity,
                    visible: child.visible,
                    iconSize: child instanceof St.Icon ? child.icon_size : null,
                    // What the icon actually loaded, for when a copy is there
                    // but draws nothing.
                    gicon: child.gicon?.to_string?.() ?? null,
                    fallback: child.fallback_gicon?.to_string?.() ?? null,
                    style: child.get_style?.() ?? null,
                    texture: child instanceof St.Icon && child.get_first_child() ? {
                        opacity: child.get_first_child().opacity,
                        size: [child.get_first_child().width, child.get_first_child().height],
                        content: !!child.get_first_child().content,
                    } : null,
                })),
            }));

        const bounces = children
            .filter(actor => actor.name === BOUNCE_NAME)
            .map(overlay => ({
                previousSibling: overlay.get_previous_sibling()?.name ?? null,
                children: overlay.get_children().map(child => ({
                    type: child instanceof Clutter.Clone ? 'clone' : 'other',
                    source: child.source instanceof St.Icon ? 'icon' : null,
                    box: stageBox(child),
                    opacity: child.opacity,
                    visible: child.visible,
                })),
            }));

        const [x, y] = global.get_pointer();
        return JSON.stringify({
            pointer: [x, y],
            docks,
            overlays,
            bounces,
            // The shell's own answer, which also says no on software
            // rendering in some releases (GNOME 45 in this container).
            animations: St.Settings.get().enable_animations,
            // For a failure message: what is there when no dock is found.
            uiGroup: children.map(actor => actor.name || actor.constructor.name),
        });
    }

    // Moves the clock the way Just Perfection does at its defaults whenever it
    // is enabled: once, into the centre box, with nothing left watching.
    MoveClock(name) {
        return moveClockTo(name);
    }

    // Keeps the clock in a box by moving it back whenever it lands anywhere
    // else, watching every box's child-added as Just Perfection does with a
    // clock position of its own. Its moves wait for idle, as anything moving
    // actors on GNOME 50 has to, so the two sides take turns rather than
    // recursing.
    HoldClock(name) {
        if (clockHolder || !panelBox(name))
            return false;

        const holder = { name, moves: 0, sourceId: 0, boxes: [] };
        const hold = () => {
            if (holder.sourceId)
                return;
            holder.sourceId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                holder.sourceId = 0;
                const container = Main.panel.statusArea.dateMenu?.container;
                if (container && panelBoxOf(container) !== holder.name) {
                    holder.moves++;
                    moveClockTo(holder.name);
                }
                return GLib.SOURCE_REMOVE;
            });
        };
        for (const box of ['left', 'center', 'right'].map(panelBox))
            holder.boxes.push([box, box.connect(childAddedSignal(box), hold)]);
        clockHolder = holder;
        moveClockTo(name);
        return true;
    }

    // Stops holding it, and says how many times it had to move it back.
    ReleaseClock() {
        const holder = clockHolder;
        clockHolder = null;
        if (!holder)
            return -1;

        for (const [box, id] of holder.boxes)
            box.disconnect(id);
        if (holder.sourceId)
            GLib.source_remove(holder.sourceId);
        return holder.moves;
    }

    // A screenshot taken the way the shell's own Print and Cmd+Shift+3 take
    // one: the stage, through screenshot.js's captureScreenshot, which saves
    // the file and posts the "Screenshot captured" notification. The result
    // lands in lastScreenshot for GetScreenshotThumbnailState.
    TakeTestScreenshot() {
        this._lastScreenshot = { pending: true };
        (async () => {
            try {
                const shooter = new Shell.Screenshot();
                const [content] = await shooter.screenshot_stage_to_content();
                const file = await Screenshot.captureScreenshot(content.get_texture(), null, 1, null);
                this._lastScreenshot = { path: file?.get_path() ?? null };
            } catch (e) {
                this._lastScreenshot = { error: `${e}` };
            }
        })();
        return true;
    }

    GetScreenshotThumbnailState() {
        const cards = Main.layoutManager.uiGroup.get_children()
            .filter(actor => actor.name === 'pearup-screenshot-thumbnail')
            .map(actor => ({
                box: stageBox(actor),
                width: actor.width,
                height: actor.height,
                translationX: actor.translation_x,
                scale: [actor.scale_x, actor.scale_y],
                opacity: actor.opacity,
                reactive: actor.reactive,
                hover: actor.hover,
                file: actor._pearUpFile ?? null,
                rounded: actor.get_first_child()?.get_effects?.().length > 0,
            }));
        const tray = Main.messageTray;
        const notifications = screenshotNotifications()
            .map(notification => ({
                title: notification.title,
                acknowledged: notification.acknowledged,
            }));
        return JSON.stringify({
            cards,
            last: this._lastScreenshot ?? null,
            animations: St.Settings.get().enable_animations,
            bannerShown: (tray._bannerBin?.get_n_children?.() ?? 0) > 0,
            bannerTitle: tray._notification?.title ?? null,
            bannerIsScreenshot: screenshotNotifications().includes(tray._notification),
            notifications,
            ...screenGeometry(Main.layoutManager.primaryIndex),
        });
    }

    ClearScreenshotNotifications() {
        for (const notification of screenshotNotifications())
            notification.destroy();
        return true;
    }

    // Presses on the first thumbnail, moves right by dx in small steps and lets
    // go, as a hand dragging it away would.
    DragThumbnail(dx) {
        const card = Main.layoutManager.uiGroup.get_children()
            .find(actor => actor.name === 'pearup-screenshot-thumbnail');
        if (!card)
            return false;
        this._pointer ??= virtualDevice(Clutter.InputDeviceType.POINTER_DEVICE);
        const [x, y, width, height] = stageBox(card);
        const startX = x + width / 2;
        const startY = y + height / 2;
        const pointer = this._pointer;
        const steps = 10;
        let step = -1;
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
            const now = GLib.get_monotonic_time();
            if (step < 0) {
                pointer.notify_absolute_motion(now, startX, startY);
                pointer.notify_button(now, Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
            } else if (step < steps) {
                pointer.notify_absolute_motion(now, startX + dx * (step + 1) / steps, startY);
            } else {
                pointer.notify_button(now, Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
                return GLib.SOURCE_REMOVE;
            }
            step++;
            return GLib.SOURCE_CONTINUE;
        });
        return true;
    }

    // A notification from the shell itself, so its banner shows wherever the
    // message tray puts banners. Transient: it goes away on its own.
    ShowTestNotification() {
        Main.notify('Pear Up test', 'Where does the banner go?');
        return true;
    }

    // Sets where banners go the way Just Perfection does at its defaults — top
    // centre — whenever it is enabled.
    SetBannerAlignment(align) {
        Main.messageTray.bannerAlignment = align;
        return true;
    }

    GetBannerState() {
        const tray = Main.messageTray;
        const bin = tray._bannerBin;
        const shown = (bin?.get_n_children?.() ?? 0) > 0;
        const source = name => MessageTray.MessageTray.prototype[name]?.toString() ?? '';
        return JSON.stringify({
            alignment: tray.bannerAlignment,
            shown,
            box: shown ? stageBox(bin) : null,
            translationX: bin?.translation_x ?? null,
            // The tray clips to the work area; only while a banner slides does
            // it clip to the monitor instead.
            trayClip: tray.clip_to_allocation && !tray.has_clip,
            // An ease() of its own on the bin would outlive the call it was for.
            ownEase: bin ? Object.hasOwn(bin, 'ease') : null,
            // The shell's state names, on every release from 45 to 50, and in no
            // wrapper.
            showIsShells: source('_updateShowingNotification').includes('State.SHOWING'),
            hideIsShells: source('_hideNotification').includes('State.HIDING'),
            ...screenGeometry(Main.layoutManager.primaryIndex),
        });
    }

    // What the shell does when a banner's time is up and nobody is pointing
    // at it: hidden with its animation, kept in the list.
    ExpireTestNotification() {
        const tray = Main.messageTray;
        if (!tray._notification)
            return false;
        tray._notificationExpired = true;
        tray._updateState();
        return true;
    }

    // The banner bin, every 16 ms for `ms`, to see how it moves: a D-Bus round
    // trip per sample would be too slow for an animation a third of a second
    // long.
    TraceBanner(ms) {
        this._stopBannerTrace();
        const bin = Main.messageTray._bannerBin;
        const start = GLib.get_monotonic_time();
        const settings = St.Settings.get();
        this._bannerTrace = {
            animations: settings.enable_animations,
            slowDown: settings.slow_down_factor,
            samples: [],
        };
        const sample = () => {
            const t = (GLib.get_monotonic_time() - start) / 1000;
            this._bannerTrace.samples.push({
                t,
                shown: bin.get_n_children() > 0 && Main.messageTray.visible,
                tx: bin.translation_x,
                y: bin.y,
                scale: bin.scale_x,
                opacity: bin.opacity,
                width: bin.width,
                ownEase: Object.hasOwn(bin, 'ease'),
            });
            if (t < ms)
                return GLib.SOURCE_CONTINUE;
            this._bannerTraceId = 0;
            return GLib.SOURCE_REMOVE;
        };
        sample();
        this._bannerTraceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, sample);
        return true;
    }

    GetBannerTrace() {
        return JSON.stringify(this._bannerTrace ?? null);
    }

    _stopBannerTrace() {
        if (this._bannerTraceId)
            GLib.source_remove(this._bannerTraceId);
        this._bannerTraceId = 0;
    }

    // The volume bubble, as a volume key brings it up, on every monitor.
    // GNOME 49 split show() into showOne() and showAll(); before, show() took a
    // monitor index, -1 for all of them.
    ShowTestOsd() {
        const manager = Main.osdWindowManager;
        const icon = new Gio.ThemedIcon({ name: 'audio-volume-medium-symbolic' });
        if (typeof manager.showAll === 'function')
            manager.showAll(icon, null, 0.5, 1);
        else
            manager.show(-1, icon, null, 0.5, 1);
        return true;
    }

    HideOsd() {
        Main.osdWindowManager.hideAll();
        return true;
    }

    // Each bubble window's alignment within its monitor, whether its monitor
    // constraint keeps it to the work area, and where the bubble itself is.
    GetOsdState() {
        const windows = (Main.osdWindowManager._osdWindows ?? []).filter(Boolean).map((window, index) => {
            const constraint = window.get_constraints()
                .find(c => 'work_area' in c && 'index' in c);
            const bubble = window.get_first_child();
            return {
                xAlign: window.x_align,
                yAlign: window.y_align,
                onWorkArea: constraint ? constraint.work_area : null,
                visible: window.visible,
                box: bubble && window.visible ? stageBox(bubble) : null,
                ...screenGeometry(index),
            };
        });
        return JSON.stringify({
            windows,
            styled: Main.layoutManager.uiGroup.has_style_class_name('pearup-osd-top-right'),
        });
    }

    ShowOverview() {
        Main.overview.show();
        return true;
    }

    // The desktops: which is active and how many, whether the window manager
    // has a switch popup up, and what the overview's strip of them says and
    // shows. Whether the two methods involved are the shell's own is read from
    // their source, which is what tells a method put back from a wrapper left
    // behind.
    // How the desktops are moving, read from the shell's own switch: the
    // controller, the MonitorGroups of a switch in progress (how far along,
    // and how far their desktops are shifted beyond that), any other
    // MonitorGroup on the stage, and which methods are own properties of the
    // controller and of the desktop switcher's and the overview's swipe
    // trackers — the shell sets none.
    GetSwitchState() {
        const anim = Main.wm._workspaceAnimation;
        const tracker = anim?._swipeTracker;
        const own = object => object
            ? Object.getOwnPropertyNames(object).filter(name => typeof object[name] === 'function')
            : null;
        const switchData = anim?._switchData ?? null;
        const groups = switchData?.monitors ?? [];
        const shift = group => group._container
            ? [group._container.translation_x, group._container.translation_y] : null;
        const group = groups[0];
        const proto = tracker ? Object.getPrototypeOf(tracker) : null;
        return JSON.stringify({
            active: global.workspace_manager.get_active_workspace_index(),
            count: global.workspace_manager.n_workspaces,
            switching: !!switchData,
            gesture: !!switchData?.gestureActivated,
            indices: group ? group.getSnapPoints().length : 0,
            progress: group ? group.progress : null,
            shift: group ? shift(group) : null,
            base: group ? group.baseDistance : null,
            others: Main.uiGroup.get_children()
                .filter(a => a instanceof WorkspaceAnimation.MonitorGroup && !groups.includes(a))
                .map(shift),
            controllerOwn: own(anim),
            trackerOwn: own(tracker),
            overviewTrackerOwn: own(Main.overview._overview?.controls?._workspacesDisplay?._swipeTracker),
            // From GNOME 49 the tracker reaches its update through the instance.
            updateThroughInstance: typeof proto?._updateTouchpadGesture === 'function' &&
                proto?._updateGesture?.length === 2,
            animations: St.Settings.get().enable_animations,
        });
    }

    // Pauses the switch the shell is animating and reads its curve, by
    // setting its timeline to each 20 ms in turn, then lets it finish; and how
    // many times the group's progress was set for each of those frames.
    SampleSwitch() {
        const group = Main.wm._workspaceAnimation?._switchData?.monitors?.[0];
        const transition = group?.get_transition('progress');
        if (!transition)
            return JSON.stringify(null);
        transition.pause();
        const duration = transition.get_duration();
        const samples = [];
        const writes = [];
        let written = 0;
        const notifyId = group.connect('notify::progress', () => written++);
        const seek = ms => {
            transition.advance(ms);
            written = 0;
            transition.emit('new-frame', ms);
            writes.push(written);
        };
        try {
            for (let ms = 0; ms <= duration; ms += 20) {
                seek(ms);
                samples.push([ms, group.progress]);
            }
            seek(duration);
            samples.push([duration, group.progress]);
        } finally {
            group.disconnect(notifyId);
        }
        transition.start();
        return JSON.stringify({ duration, samples, writes });
    }

    // Notes each swipe gesture's touchpad settings as the shell made them; only
    // called while Pear Up leaves them alone.
    RecordGestures() {
        for (const [, tracker] of swipeTrackers()) {
            const gesture = tracker._touchpadGesture;
            if (!shellTouchpadSettings.has(gesture))
                shellTouchpadSettings.set(gesture, gesture._touchpadSettings);
        }
        return this.GetGestureState();
    }

    // Whether each swipe gesture still has the shell's own settings, and what
    // it reads for Natural Scrolling through them, against the setting itself.
    GetGestureState() {
        const touchpad = new Gio.Settings({ schema_id: 'org.gnome.desktop.peripherals.touchpad' });
        return JSON.stringify({
            natural: touchpad.get_boolean('natural-scroll'),
            gestures: swipeTrackers().map(([name, tracker]) => {
                const gesture = tracker._touchpadGesture;
                const shells = shellTouchpadSettings.get(gesture);
                return {
                    name,
                    recorded: !!shells,
                    shells: shells !== undefined && gesture._touchpadSettings === shells,
                    reads: gesture._touchpadSettings.get_boolean('natural-scroll'),
                };
            }),
        });
    }

    // A three-finger swipe through the gesture's own event handler, as the
    // touchpad delivers it: a begin with no motion, `steps` updates of (dx, dy)
    // 50 ms apart — slow enough that letting go settles back rather than flings
    // — and an end. What the gesture passed on to its tracker, and the
    // progress the tracker made of it.
    FeedSwipe(target, dx, dy, steps) {
        return this.FeedSwipeThen(target, dx, dy, steps, 'end');
    }

    // FeedSwipe, ended as `how` says: 'end', the fingers lifting; 'interrupt',
    // the tracker turned off and on again before they lift, as the shell does
    // when its mode changes (SwipeTracker._interrupt emits the end itself);
    // 'cancel', the tracker's cancelled-gesture path (a touch swipe's, which
    // reaches _endGesture with the swipe cancelled), before they lift. A lift
    // after either finds the swipe already over. 'noupdate': begun and ended
    // with no update at all, which GNOME 48 throws on too.
    FeedSwipeThen(target, dx, dy, steps, how) {
        const tracker = swipeTrackers().find(([name]) => name === target)?.[1];
        if (!tracker)
            return JSON.stringify(null);
        const gesture = tracker._touchpadGesture;
        const deltas = [];
        const progress = [];
        const gestureId = gesture.connect('update', (_g, _time, delta) => deltas.push(delta));
        const trackerId = tracker.connect('update', (_t, value) => progress.push(value));
        const monitor = Main.layoutManager.primaryMonitor;
        const [x, y] = [monitor.x + monitor.width / 2, monitor.y + monitor.height / 2];
        let time = global.get_current_time();
        const event = (phase, mx, my) => ({
            type: () => Clutter.EventType.TOUCHPAD_SWIPE,
            get_gesture_phase: () => phase,
            get_touchpad_gesture_finger_count: () => 3,
            get_time: () => time,
            get_coords: () => [x, y],
            get_gesture_motion_delta_unaccelerated: () => [mx, my],
            get_gesture_motion_delta: () => [mx, my],
        });
        try {
            if (how === 'noupdate') {
                // Begun and ended with no update between, through the
                // gesture's own signals: its event handler always sends an
                // update with the begin.
                gesture.emit('begin', time, x, y);
                gesture.emit('end', time + 50, tracker.distance || 300);
                return JSON.stringify({ deltas, progress: [0] });
            }
            gesture._handleEvent(global.stage, event(Clutter.TouchpadGesturePhase.BEGIN, 0, 0));
            for (let i = 0; i < steps; i++) {
                time += 50;
                gesture._handleEvent(global.stage, event(Clutter.TouchpadGesturePhase.UPDATE, dx, dy));
            }
            if (how === 'interrupt') {
                tracker.enabled = false;
                tracker.enabled = true;
            } else if (how === 'cancel') {
                // GNOME 48 calls it _cancelTouchGesture and wants the time.
                if (typeof tracker._cancelPanGesture === 'function')
                    tracker._cancelPanGesture();
                else if (typeof tracker._cancelTouchGesture === 'function')
                    tracker._cancelTouchGesture(null, time, tracker.distance);
                else
                    return JSON.stringify({ deltas, progress, unsupported: true });
            }
            time += 50;
            gesture._handleEvent(global.stage, event(Clutter.TouchpadGesturePhase.END, 0, 0));
        } finally {
            gesture.disconnect(gestureId);
            tracker.disconnect(trackerId);
        }
        return JSON.stringify({ deltas, progress });
    }

    // What a swipe that ended while the overview was hidden may have left
    // behind: the overview's shown state, its controls' gesture, the desktops'
    // views made for it, the tracker's own state, and Pear Up's guard on it.
    GetOverviewSwipeState(uuid) {
        const tracker = Main.overview._swipeTracker;
        const controls = Main.overview._overview?.controls;
        const display = controls?._workspacesDisplay;
        const guard = Main.extensionManager.lookup(uuid)?.stateObj?._overviewSwipeGuard;
        return JSON.stringify({
            shownState: Main.overview._shownState,
            visible: Main.overview.visible,
            gestureInProgress: !!controls?._stateAdjustment?.gestureInProgress,
            controlsState: controls?._stateAdjustment?.value ?? null,
            displayVisible: !!display?.visible,
            views: display?._workspacesViews?.length ?? null,
            trackerState: tracker?._state ?? null,
            trackerProgress: tracker?._progress ?? null,
            emitOwn: !!tracker && Object.hasOwn(tracker, 'emit'),
            // GNOME 48.3 and 49 on: updates at progress 0 do not begin to
            // show the overview (gnome-shell fb30a942), which is the bug.
            ignoresZeroProgress: /progress\s*===\s*0/.test(Main.overview._gestureUpdate?.toString() ?? ''),
            guard: guard?.state ?? null,
        });
    }

    // The desktops' progress transition of the switch now running, kept (with
    // `fresh`) to be asked about again after it has stopped: how far along, its
    // length and curve, and whether anything is still connected to its frames.
    WatchSwitchTransition(fresh) {
        if (fresh)
            this._watchedTransition = Main.wm._workspaceAnimation?._switchData?.monitors?.[0]
                ?.get_transition('progress') ?? null;
        const transition = this._watchedTransition;
        if (!transition)
            return JSON.stringify(null);
        const frameSignal = GObject.signal_lookup('new-frame', Clutter.Timeline.$gtype);
        return JSON.stringify({
            playing: transition.is_playing(),
            progress: transition.get_progress(),
            duration: transition.get_duration(),
            linear: transition.get_progress_mode() === Clutter.AnimationMode.LINEAR,
            frameHandlers: GObject.signal_has_handler_pending(transition, frameSignal, 0, true),
        });
    }

    // Another extension taking one of the switch keys, as GNOME's API lets it,
    // and giving it back to the shell; how often its handler has run, and the
    // action modes the shell holds for the key.
    ClaimSwitchKey(name, claim) {
        const wm = Main.wm;
        const modes = Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW;
        if (claim) {
            this._claimedRuns = 0;
            wm.setCustomKeybindingHandler(name, modes, () => this._claimedRuns++);
        } else {
            wm.setCustomKeybindingHandler(name, modes, wm._showWorkspaceSwitcher.bind(wm));
        }
        return JSON.stringify({ runs: this._claimedRuns ?? 0, modes: wm._allowedKeybindings?.[name] ?? null });
    }

    // Another extension wrapping the desktop switcher's tracker, as own
    // properties over whatever is there, Pear Up's included; unwrapped, each
    // gets back exactly what it covered.
    WrapSwitchTracker(wrap) {
        const tracker = Main.wm._workspaceAnimation?._swipeTracker;
        if (!tracker)
            return JSON.stringify(null);
        if (wrap && !this._trackerWraps) {
            this._trackerWraps = [];
            for (const name of ['confirmSwipe', '_reset', '_updateGesture', '_endGesture']) {
                const own = Object.getOwnPropertyDescriptor(tracker, name);
                const beneath = own?.value;
                tracker[name] = function (...args) {
                    return (beneath ?? Object.getPrototypeOf(tracker)[name]).apply(this, args);
                };
                this._trackerWraps.push({ name, own, wrapper: tracker[name] });
            }
        } else if (!wrap && this._trackerWraps) {
            for (const { name, own } of this._trackerWraps.reverse()) {
                if (own)
                    Object.defineProperty(tracker, name, own);
                else
                    delete tracker[name];
            }
            this._trackerWraps = null;
        }
        return this.GetSwitchState();
    }

    // A three-finger touchpad swipe, fed to the desktop switcher's tracker as
    // the touchpad feeds it: begin, updates 16 ms apart in the units the
    // touchpad reports (400 to a desktop), end.
    SwipeTouchpad(phase, delta) {
        const gesture = Main.wm._workspaceAnimation?._swipeTracker?._touchpadGesture;
        if (!gesture)
            return JSON.stringify(null);
        if (phase === 'begin') {
            this._swipeTime = global.get_current_time();
            const monitor = Main.layoutManager.primaryMonitor;
            gesture.emit('begin', this._swipeTime,
                monitor.x + monitor.width / 2, monitor.y + monitor.height / 2);
        } else if (phase === 'update') {
            gesture.emit('update', this._swipeTime += 16, delta, 400);
        } else {
            gesture.emit('end', this._swipeTime += 16, 400);
        }
        return this.GetSwitchState();
    }

    GetWorkspaceState() {
        const manager = global.workspace_manager;
        const exit = Main.uiGroup.get_children().find(actor =>
            actor.name === 'pearup-fullscreen-exit' && actor.mapped && actor.reactive);
        const frame = window => {
            const { x, y, width, height } = window.get_frame_rect();
            return [x, y, width, height];
        };
        const strip = Main.overview._overview?.controls?._thumbnailsBox ?? null;
        const source = (proto, name) => proto?.[name]?.toString() ?? '';
        return JSON.stringify({
            active: manager.get_active_workspace_index(),
            count: manager.n_workspaces,
            exitButton: exit ? [exit.x, exit.y, exit.width, exit.height] : null,
            windows: global.get_window_actors().map(actor => actor.meta_window)
                .filter(w => w?.get_window_type() === Meta.WindowType.NORMAL)
                .map(w => ({
                    app: w.get_wm_class(),
                    desktop: w.get_workspace()?.index(),
                    frame: frame(w),
                    focused: w.has_focus(),
                    fullscreen: w.is_fullscreen(),
                    maximized: w.is_maximized?.() ?? w.get_maximized() === Meta.MaximizeFlags.BOTH,
                })),
            popup: !!Main.wm._workspaceSwitcherPopup ||
                Main.layoutManager.uiGroup.get_children()
                    .some(actor => actor instanceof WorkspaceSwitcherPopup.WorkspaceSwitcherPopup),
            dynamic: Meta.prefs_get_dynamic_workspaces(),
            stripShouldShow: strip ? strip.shouldShow : null,
            stripShown: strip ? strip.visible && strip.mapped : null,
            overviewVisible: Main.overview.visible,
            // DISPLAY_TIMEOUT is in display() on every release from 45 to 50,
            // and in no wrapper.
            popupDisplayIsShells: source(WorkspaceSwitcherPopup.WorkspaceSwitcherPopup.prototype, 'display')
                .includes('DISPLAY_TIMEOUT'),
            stripRuleIsShells: source(WorkspaceThumbnail.ThumbnailsBox.prototype, '_updateShouldShow')
                .includes('NUM_WORKSPACES_THRESHOLD'),
        });
    }

    // The overview's state is its controls' adjustment: 0 hidden, 1 the window
    // picker, 2 the app grid. And whether anything still stands in for the
    // overview's startup animation, an own property over the shell's method.
    GetStartupState() {
        return JSON.stringify({
            ...startup,
            startingUp: Main.layoutManager._startingUp,
            overviewVisible: Main.overview.visible,
            overviewState: Main.overview._overview?.controls?._stateAdjustment?.value ?? null,
            standIn: Object.hasOwn(Main.overview, 'runStartupAnimation'),
            panelStyle: Main.panel.style,
        });
    }

    // Has the brightness manager build its monitor scales for the stand-in
    // screen, through its own handler for a change of monitors: the monitor
    // manager's list is answered with that screen for the length of the call,
    // and nothing else runs in between.
    FakeDisplayConfig(state) {
        const refresh = batteryRefresh();
        if (!refresh)
            return false;
        displayTest.state = JSON.parse(state);
        displayTest.applied = [];
        displayTest.hold = null;
        refresh.constructor._useDisplayConfig(fakeDisplayConfig);
        Main.layoutManager.emit('monitors-changed');
        return true;
    }

    // An empty method holds nothing more; calls already held stay until
    // released.
    HoldFakeCalls(method, fresh) {
        displayTest.hold = method || null;
        displayTest.fresh = fresh;
        return true;
    }

    ReleaseFakeCall() {
        const call = displayTest.held.shift();
        call?.release();
        return !!call;
    }

    SetFakeMode(connector, mode) {
        return setFakeMode(connector, mode);
    }

    GetBatteryRefresh() {
        const refresh = batteryRefresh();
        return JSON.stringify({
            present: !!refresh,
            ...refresh?.state,
            applied: displayTest.applied,
            held: displayTest.held.map(call => call.method),
            current: (displayTest.state?.[1] ?? []).map(([[connector], modes]) =>
                [connector, modes.find(mode => mode[6]['is-current'])?.[0] ?? null]),
        });
    }

    // GNOME 51 queues the switch and can briefly unexport this hook while
    // reordering extensions. Hold the simulated lock through disable() and
    // reply only when the next call can actually reach us.
    async SwitchPearUpAsync([on, locked], invocation) {
        const before = batteryRefresh();
        const own = Object.getOwnPropertyDescriptor(Main.sessionMode, 'isLocked');
        let done = false;
        try {
            if (locked)
                Object.defineProperty(Main.sessionMode, 'isLocked', { value: true, configurable: true });
            if (on)
                Main.extensionManager.enableExtension(PEAR_UP_UUID);
            else
                Main.extensionManager.disableExtension(PEAR_UP_UUID);
            for (let attempt = 0; attempt < 100; attempt++) {
                await new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 20, () => {
                    resolve();
                    return GLib.SOURCE_REMOVE;
                }));
                const refresh = batteryRefresh();
                if (this._export && (on ? refresh && refresh !== before : !refresh)) {
                    done = true;
                    break;
                }
            }
        } catch (error) {
            invocation.return_dbus_error('io.github.maddinek.PearUpTestHook.SwitchFailed', String(error));
            return;
        } finally {
            if (locked) {
                delete Main.sessionMode.isLocked;
                if (own)
                    Object.defineProperty(Main.sessionMode, 'isLocked', own);
            }
        }
        invocation.return_value(new GLib.Variant('(b)', [done]));
    }

    RestoreDisplayConfig() {
        const refresh = batteryRefresh();
        displayTest.hold = null;
        for (const call of displayTest.held.splice(0))
            call.release();
        displayTest.state = null;
        refresh?.constructor._useDisplayConfig(null);
        return !!refresh;
    }

    AddFakeBacklight() {
        const manager = Main.brightnessManager;
        if (typeof manager?._monitorsChanged !== 'function')
            return JSON.stringify({ added: false, reason: 'no brightness manager' });

        fakeBacklight();
        const monitorManager = global.backend.get_monitor_manager();
        monitorManager.get_logical_monitors = () => [fakeLogicalMonitor];
        try {
            manager._monitorsChanged();
        } finally {
            delete monitorManager.get_logical_monitors;
        }
        const scale = manager.scales[0];
        return JSON.stringify({ added: scale?.monitor === fakeLogicalMonitor, scaleClass: scale?.constructor?.name ?? null });
    }

    // The same handler with the container's own monitors, none with a backlight.
    RemoveFakeBacklight() {
        Main.brightnessManager?._monitorsChanged?.();
        return true;
    }

    // What the brightness manager has applied and to what, every level written
    // to the stand-in backlight with the time in milliseconds, and whether the
    // monitor scales' methods are the shell's own, read from their source.
    GetBrightnessState() {
        const manager = Main.brightnessManager;
        if (!manager)
            return JSON.stringify({ manager: false });

        const scale = manager.scales?.[0] ?? null;
        const proto = scale ? Object.getPrototypeOf(scale) : null;
        const source = name => proto?.[name]?.toString() ?? '';
        return JSON.stringify({
            manager: true,
            fake: scale?.monitor === fakeLogicalMonitor,
            abTarget: manager._abTarget,
            ownAccessor: Object.hasOwn(manager, 'autoBrightnessTarget'),
            dimming: manager.dimming,
            dimmingTarget: manager._dimmingTarget,
            slider: scale?.value ?? null,
            globalSlider: manager.globalScale?.value ?? null,
            backlight: brightnessTest.backlight?.brightness ?? null,
            max: FAKE_BACKLIGHT_MAX,
            setBacklightIsShells: source('setBacklight').includes('_setRelativeBrightness'),
            syncWithBacklightIsShells: source('syncWithBacklight').includes('_getRelativeBrightness'),
            writes: brightnessTest.writes,
            now: GLib.get_monotonic_time() / 1000,
        });
    }

    ClearBrightnessWrites() {
        brightnessTest.writes = [];
        return true;
    }

    // Count syncs as well as writes: the shell can suppress a duplicate
    // backlight write after Pear Up has already spent a timer and a sync on it.
    // The two retargets run in one turn, before a pending tick can fire.
    CheckBrightnessNoop() {
        const manager = Main.brightnessManager;
        const smooth = Main.extensionManager.lookup(PEAR_UP_UUID)?.stateObj?._smoothBrightness;
        if (!manager || !smooth?._manager || !(manager._abTarget >= 0))
            return JSON.stringify({ ready: false });

        const level = manager._abTarget;
        const own = Object.getOwnPropertyDescriptor(manager, '_sync');
        const sync = manager._sync;
        let syncs = 0;
        manager._sync = function (...args) {
            syncs++;
            return sync.apply(this, args);
        };
        try {
            manager.autoBrightnessTarget = level;
            const samePending = !!smooth._tickId;
            const goal = level < 0.5 ? 0.8 : 0.2;
            manager.autoBrightnessTarget = goal;
            const pending = smooth._tickId;
            manager.autoBrightnessTarget = goal;
            const repeatedGoalKeepsFade = !!pending && smooth._tickId === pending;
            manager.autoBrightnessTarget = level;
            const cancelled = !smooth._tickId;
            const arrived = smooth._step();
            return JSON.stringify({ ready: true, samePending, repeatedGoalKeepsFade,
                cancelled, arrived, syncs, level: manager._abTarget });
        } finally {
            smooth._stop();
            if (own)
                Object.defineProperty(manager, '_sync', own);
            else
                delete manager._sync;
        }
    }

    GetRecentListState() {
        const list = Main.panel.statusArea[LOGO_ROLE]?._recentList;
        return JSON.stringify({
            exists: !!list,
            monitored: !!list?._monitor,
            refreshing: list?._refreshing ?? false,
            loaded: list?._loadedGeneration ?? -1,
        });
    }

    // As the slider in Quick Settings sets it, or the brightness keys.
    SetBrightnessSlider(value) {
        Main.brightnessManager.globalScale.value = value;
        return this.GetBrightnessState();
    }

    ReadBackBacklight(value) {
        brightnessTest.backlight?.readBack(value);
        return this.GetBrightnessState();
    }

    // Opens a submenu by label and reports what appeared in it. Submenus whose
    // contents depend on the state of the system are filled as they open, so
    // reading them without opening one reports an empty menu.
    OpenSubMenu(label) {
        for (const role of this._pearUpRoles()) {
            const menu = Main.panel.statusArea[role]?.menu;
            const items = role === LOGO_ROLE
                ? menu?._getMenuItems?.() ?? []
                : itemsWhenOpen(menu);
            const found = items.find(item => item.menu && labelOf(item) === label);
            if (!found)
                continue;

            found.menu.open(false);
            return JSON.stringify((found.menu._getMenuItems?.() ?? [])
                .map(item => describeItem(item, false)));
        }

        return JSON.stringify(null);
    }

    // The bar's buttons as they stand, without opening anything: which button
    // object holds each role, and how many items its menu has been given so far.
    GetBarIdentity() {
        return JSON.stringify(this._pearUpRoles()
            .filter(role => role.startsWith(PEAR_UP_UUID))
            .map(role => {
                const button = Main.panel.statusArea[role];
                return {
                    role,
                    label: button?.label?.text ?? null,
                    serial: serialOf(button),
                    box: stageBox(button),
                    items: button?.menu?._getMenuItems?.().length ?? 0,
                    open: button?.menu?.isOpen ?? false,
                };
            }));
    }

    _barSerials() {
        return this._pearUpRoles()
            .filter(role => role.startsWith(PEAR_UP_UUID))
            .map(role => serialOf(Main.panel.statusArea[role]));
    }

    // Puts windows in front by turns and times each menu bar sync that follows,
    // the way focus moves when someone clicks between windows. wmClasses is one
    // class (two windows of it, the same app) or two separated by a comma (one
    // window of each). The time is Pear Up's own sync, timed by wrapping it on
    // the running extension for the length of the measurement: this is a
    // measurement, so it reaches inside, and it reports null where it cannot.
    // A bar counts as rebuilt when any of its buttons is a new object.
    MeasureMenuSyncAsync([wmClasses, rounds], invocation) {
        let replied = false;
        const reply = result => {
            if (replied)
                return;
            replied = true;
            invocation.return_value(new GLib.Variant('(s)', [JSON.stringify(result)]));
        };
        if (this._measurement) {
            reply({ error: 'a measurement is already running' });
            return;
        }
        const classes = wmClasses.split(',').filter(Boolean);
        const windowsOf = wmClass => global.get_window_actors()
            .map(actor => actor.meta_window)
            .filter(win => win?.get_wm_class() === wmClass &&
                win.get_window_type() === Meta.WindowType.NORMAL);
        const windows = classes.length === 1
            ? windowsOf(classes[0]).slice(0, 2)
            : classes.map(wmClass => windowsOf(wmClass)[0]).filter(Boolean);
        if (windows.length < 2) {
            reply({ error: `found ${windows.length} windows for ${wmClasses}` });
            return;
        }

        const pearUp = Main.extensionManager.lookup(PEAR_UP_UUID)?.stateObj;
        const original = pearUp?._syncMenuVisibility;
        const durations = [];
        const wrapper = function (...args) {
            const start = GLib.get_monotonic_time();
            try {
                return original.apply(this, args);
            } finally {
                durations.push((GLib.get_monotonic_time() - start) / 1000);
            }
        };
        const hadOwn = pearUp ? Object.hasOwn(pearUp, '_syncMenuVisibility') : false;
        if (typeof original === 'function')
            pearUp._syncMenuVisibility = wrapper;

        // Ended once, whichever way: finished, failed, or the hook disabled
        // (Pear Up's own disable re-enables the hook) — never leaving the
        // wrapper or the timer behind.
        const measurement = {
            sourceId: 0,
            end: result => {
                if (measurement.sourceId) {
                    GLib.source_remove(measurement.sourceId);
                    measurement.sourceId = 0;
                }
                if (pearUp && pearUp._syncMenuVisibility === wrapper) {
                    if (hadOwn)
                        pearUp._syncMenuVisibility = original;
                    else
                        delete pearUp._syncMenuVisibility;
                }
                if (this._measurement === measurement)
                    this._measurement = null;
                reply(result);
            },
        };
        this._measurement = measurement;

        let step = 0;
        let rebuilds = 0;
        let previous = this._barSerials();
        const labels = [];
        const next = () => {
            try {
                const serials = this._barSerials();
                if (step > 0) {
                    if (serials.length !== previous.length ||
                        serials.some((serial, i) => serial !== previous[i]))
                        rebuilds++;
                    labels.push(Main.panel.statusArea[`${PEAR_UP_UUID}-0`]?.label?.text ?? null);
                } else {
                    // The warm-up activation is not counted.
                    durations.length = 0;
                }
                previous = serials;
                if (step >= rounds) {
                    measurement.sourceId = 0;
                    measurement.end({
                        rounds,
                        syncs: durations.length,
                        rebuilds,
                        labels,
                        medianMs: round2(median(durations)),
                        p95Ms: round2(percentile(durations, 0.95)),
                        maxMs: round2(durations.length ? Math.max(...durations) : null),
                        timed: typeof original === 'function',
                    });
                    return GLib.SOURCE_REMOVE;
                }
                windows[step % 2].activate(global.get_current_time());
                step++;
                return GLib.SOURCE_CONTINUE;
            } catch (e) {
                measurement.sourceId = 0;
                measurement.end({ error: `${e}` });
                return GLib.SOURCE_REMOVE;
            }
        };
        try {
            windows[1].activate(global.get_current_time());
        } catch (e) {
            measurement.end({ error: `${e}` });
            return;
        }
        // Long enough for the focus change to reach Pear Up's idle and the bar
        // to settle; short of anything a person would notice.
        measurement.sourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, next);
    }

    // How long each bar menu takes to open, the first time and the second.
    // Lazily built menus move their cost from the focus change to the first
    // open, so this is the other half of the measurement above.
    MeasureFirstOpen() {
        const result = {};
        for (const role of this._pearUpRoles().filter(r => r.startsWith(PEAR_UP_UUID))) {
            const button = Main.panel.statusArea[role];
            const menu = button?.menu;
            if (!menu || menu.isOpen)
                continue;
            const times = [];
            for (let i = 0; i < 2; i++) {
                const start = GLib.get_monotonic_time();
                menu.open(BoxPointer.PopupAnimation.NONE);
                times.push(round2((GLib.get_monotonic_time() - start) / 1000));
                menu.close(BoxPointer.PopupAnimation.NONE);
            }
            result[button.label?.text ?? role] = { firstMs: times[0], secondMs: times[1] };
        }
        return JSON.stringify(result);
    }

    // Records every Pear Up button added to or taken off the left box, with
    // whether a desktop switch was under way at that moment, and samples the
    // switch meanwhile so the suite knows one was there to be avoided. Turning
    // it off returns what was recorded.
    WatchBarBuilds(on) {
        const box = Main.panel._leftBox;
        const watched = { records: this._barBuilds ?? [], sawSwitch: !!this._sawSwitch };
        if (this._barBuildIds) {
            for (const id of this._barBuildIds)
                box.disconnect(id);
            this._barBuildIds = null;
        }
        if (this._switchSampleId) {
            GLib.source_remove(this._switchSampleId);
            this._switchSampleId = 0;
        }
        this._barBuilds = null;
        this._sawSwitch = false;
        if (!on)
            return JSON.stringify(watched);

        const switching = () => !!Main.wm._workspaceAnimation?._switchData;
        this._barBuilds = [];
        // A button being destroyed has already given up its role by the time
        // its container leaves the box, so removals are recognised by the
        // containers seen holding a Pear Up role.
        const ours = new Set(Object.keys(Main.panel.statusArea)
            .filter(r => r.startsWith(PEAR_UP_UUID))
            .map(r => Main.panel.statusArea[r]?.container));
        const record = (kind, child) => {
            const role = Object.keys(Main.panel.statusArea)
                .find(r => Main.panel.statusArea[r]?.container === child);
            if (kind === 'added' && role?.startsWith(PEAR_UP_UUID))
                ours.add(child);
            if (!ours.has(child))
                return;
            this._barBuilds.push({
                kind,
                role: role ?? null,
                switching: switching(),
                at: GLib.get_monotonic_time() / 1000,
            });
        };
        const added = childAddedSignal(box);
        const removed = added === 'child-added' ? 'child-removed' : 'actor-removed';
        this._barBuildIds = [
            box.connect(added, (_box, child) => record('added', child)),
            box.connect(removed, (_box, child) => record('removed', child)),
        ];
        this._switchSampleId = GLib.timeout_add(GLib.PRIORITY_HIGH, 10, () => {
            this._sawSwitch ||= switching();
            return GLib.SOURCE_CONTINUE;
        });
        return JSON.stringify({ records: [], sawSwitch: false });
    }

    // At logout the shell destroys uiGroup and then runs a main loop of its own
    // (main.js, while it saves the session history), so anything queued on an
    // idle by then runs against disposed actors. Arms two moments of that for
    // the shell the suite stops at the end, each making Pear Up want to queue
    // its padding pass by putting an indicator in the right box:
    //  - as the shell takes the window group out of uiGroup, just before it
    //    destroys uiGroup: the pass is queued, and has to be dropped;
    //  - as uiGroup is destroyed, after Pear Up's own handler (connected
    //    first): the pass must not be queued at all.
    // The log lines let run-tests.sh look only at what came after them.
    ArmShutdownProbe() {
        if (this._shutdownProbeIds)
            return true;
        const uiGroup = Main.layoutManager.uiGroup;
        const addIndicator = (moment, role) => {
            try {
                const button = new PanelMenu.Button(0.5, `Test Shutdown Indicator ${role}`, true);
                Main.panel.addToStatusArea(role, button, 0, 'right');
                console.log(`[pear-up-test-hook] shutdown probe: indicator added ${moment}`);
            } catch (e) {
                console.log(`[pear-up-test-hook] shutdown probe: could not add an indicator ${moment}: ${e}`);
            }
        };
        // Whether Pear Up has its padding pass queued. Reaching inside, as the
        // measurement does: the callback guards against a dead shell too, so
        // only this tells a pass dropped from one that merely did nothing.
        const queued = () => {
            const id = Main.extensionManager.lookup(PEAR_UP_UUID)?.stateObj?._indicatorPaddingId;
            return id === undefined ? 'unknown' : `${!!id}`;
        };
        const removed = childAddedSignal(uiGroup) === 'child-added' ? 'child-removed' : 'actor-removed';
        this._shutdownProbeIds = [
            uiGroup.connect(removed, (_group, child) => {
                if (child !== global.window_group)
                    return;
                console.log('[pear-up-test-hook] shutdown probe: the shell is going down');
                addIndicator('before uiGroup is destroyed', 'pear-up-test-shutdown-before');
                console.log(`[pear-up-test-hook] shutdown probe: padding queued before destroy=${queued()}`);
            }),
            uiGroup.connect('destroy', () => {
                console.log(`[pear-up-test-hook] shutdown probe: padding queued at destroy=${queued()}`);
                addIndicator('as uiGroup is destroyed', 'pear-up-test-shutdown-during');
                console.log(`[pear-up-test-hook] shutdown probe: padding queued after destroy=${queued()}`);
            }),
        ];
        return true;
    }

    _disarmShutdownProbe() {
        for (const id of this._shutdownProbeIds ?? [])
            Main.layoutManager.uiGroup.disconnect(id);
        this._shutdownProbeIds = null;
    }

    // The label on each panel button, and the items inside its menu. Enough to
    // assert that a menu offers what it should without simulating a pointer.
    GetMenuTree() {
        const menus = this._pearUpRoles().map(role => {
            const button = Main.panel.statusArea[role];
            const items = role === LOGO_ROLE
                ? button?.menu?._getMenuItems?.() ?? []
                : itemsWhenOpen(button?.menu);
            return {
                role,
                label: button?.label?.text ?? null,
                items: items.map(describeItem),
            };
        });

        return JSON.stringify(menus);
    }
}
