// Run via osascript -l JavaScript. Read only; no app activation or Automation prompts.
ObjC.import("AppKit");
ObjC.import("CoreGraphics");
ObjC.bindFunction("CGWindowListCopyWindowInfo", ["id", ["unsigned int", "unsigned int"]]);

const annotateID = "com.epilande.Annotate";
const annotate = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(annotateID);
const windscribe = $.NSRunningApplication.runningApplicationsWithBundleIdentifier("com.windscribe.client");
const proton = $.NSRunningApplication.runningApplicationsWithBundleIdentifier("ch.protonvpn.mac");
let overlay = false;
if (Number(annotate.count) > 0) {
    const pid = Number(annotate.firstObject.processIdentifier);
    // The shortcut toggles the screen-sized overlay independently of its board background.
    const screens = $.NSScreen.screens;
    const top = screens.firstObject.frame.size.height;
    const bounds = Array.from({ length: Number(screens.count) }, (_, i) => screens.objectAtIndex(i).frame);
    const windows = ObjC.deepUnwrap($.CGWindowListCopyWindowInfo(17, 0)); // onscreen, exclude desktop elements
    overlay = windows.some(w => w.kCGWindowOwnerPID === pid && w.kCGWindowBounds &&
        bounds.some(b => {
            const { X, Y, Width, Height } = w.kCGWindowBounds;
            return Math.abs(X - b.origin.x) <= 2 && Math.abs(Y - (top - b.origin.y - b.size.height)) <= 2 &&
                Math.abs(Width - b.size.width) <= 2 && Math.abs(Height - b.size.height) <= 2;
        }));
}
JSON.stringify({ annotate: Number(annotate.count) > 0, overlay, windscribe: Number(windscribe.count) > 0,
    proton: Number(proton.count) > 0 });
