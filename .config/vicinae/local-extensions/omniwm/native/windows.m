#import <ApplicationServices/ApplicationServices.h>
#import <Foundation/Foundation.h>
#include <dlfcn.h>

static int fail(const char *message) {
    fprintf(stderr, "%s\n", message);
    return 1;
}

static int minimize(pid_t pid, CGWindowID windowId) {
    if (!AXIsProcessTrusted()) return fail("Allow Vicinae in System Settings → Privacy & Security → Accessibility");
    if (pid <= 0 || windowId == 0) return fail("Missing OmniWM window identity");
    // OmniWM supplies the window-server ID. Resolve the AX window by that
    // identity rather than minimizing whatever happens to receive focus.
    AXError (*getWindowId)(AXUIElementRef, CGWindowID *) = dlsym(RTLD_DEFAULT, "_AXUIElementGetWindow");
    if (!getWindowId) return fail("macOS does not expose AX window identity on this version");
    AXUIElementRef app = AXUIElementCreateApplication(pid);
    CFTypeRef windows = NULL;
    AXError status = AXUIElementCopyAttributeValue(app, kAXWindowsAttribute, &windows);
    CFRelease(app);
    BOOL found = NO;
    if (status == kAXErrorSuccess && windows && CFGetTypeID(windows) == CFArrayGetTypeID()) {
        CFArrayRef list = (CFArrayRef)windows;
        for (CFIndex i = 0; i < CFArrayGetCount(list); ++i) {
            AXUIElementRef window = (AXUIElementRef)CFArrayGetValueAtIndex(list, i);
            CGWindowID candidate = 0;
            if (getWindowId(window, &candidate) != kAXErrorSuccess || candidate != windowId) continue;
            found = YES;
            status = AXUIElementSetAttributeValue(window, kAXMinimizedAttribute, kCFBooleanTrue);
            break;
        }
    }
    if (windows) CFRelease(windows);
    if (!found) return fail("The OmniWM window is no longer available to minimize");
    return status == kAXErrorSuccess ? 0 : fail("The selected window could not be minimized");
}

static int peekDesktop(void) {
    // Mission Control uses this Dock notification. Resolve the private symbol
    // at runtime so an OS change produces an error instead of a loader crash.
    void (*sendDockNotification)(CFStringRef, void *) = dlsym(RTLD_DEFAULT, "CoreDockSendNotification");
    if (!sendDockNotification) return fail("Show Desktop is unavailable on this macOS version");
    sendDockNotification(CFSTR("com.apple.showdesktop.awake"), NULL);
    return 0;
}

int main(int argc, char **argv) {
    if (argc == 4 && strcmp(argv[1], "minimize") == 0)
        return minimize((pid_t)strtol(argv[2], NULL, 10), (CGWindowID)strtoul(argv[3], NULL, 10));
    if (argc == 2 && strcmp(argv[1], "peek-desktop") == 0) return peekDesktop();
    return fail("Unknown window action");
}
