#import <Foundation/Foundation.h>
#import <dlfcn.h>

// Apple's private CoreBrightness interface; checked at runtime rather than linked.
@protocol KeyboardBacklight
- (NSArray<NSNumber *> *)copyKeyboardBacklightIDs;
- (BOOL)isKeyboardBuiltIn:(unsigned long long)keyboard;
- (float)brightnessForKeyboard:(unsigned long long)keyboard;
- (BOOL)setBrightness:(float)level forKeyboard:(unsigned long long)keyboard;
@end

static int fail(const char *message) { fprintf(stderr, "%s\n", message); return 1; }

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        const BOOL get = argc == 2 && strcmp(argv[1], "get") == 0;
        const BOOL set = argc == 3 && strcmp(argv[1], "set") == 0;
        if (!get && !set) return fail("Usage: backlight get | set <0–1>");
        if (!dlopen("/System/Library/PrivateFrameworks/CoreBrightness.framework/CoreBrightness", RTLD_LAZY))
            return fail("CoreBrightness unavailable");
        id<KeyboardBacklight> client = [[NSClassFromString(@"KeyboardBrightnessClient") alloc] init];
        if (!client || ![(id)client respondsToSelector:@selector(copyKeyboardBacklightIDs)] ||
            ![(id)client respondsToSelector:@selector(isKeyboardBuiltIn:)] ||
            ![(id)client respondsToSelector:@selector(brightnessForKeyboard:)] ||
            ![(id)client respondsToSelector:@selector(setBrightness:forKeyboard:)])
            return fail("Keyboard backlight API unavailable");
        NSNumber *keyboard = nil;
        for (NSNumber *candidate in [client copyKeyboardBacklightIDs]) {
            if ([client isKeyboardBuiltIn:candidate.unsignedLongLongValue]) { keyboard = candidate; break; }
        }
        if (!keyboard) return fail("No built-in keyboard backlight found");
        if (get) {
            float level = [client brightnessForKeyboard:keyboard.unsignedLongLongValue];
            if (!isfinite(level) || level < 0 || level > 1) return fail("Could not read keyboard brightness");
            printf("%.8f\n", level);
            return 0;
        }
        char *end = NULL;
        float level = strtof(argv[2], &end);
        if (end == argv[2] || *end || !isfinite(level) || level < 0 || level > 1) return fail("Brightness must be 0–1");
        return [client setBrightness:level forKeyboard:keyboard.unsignedLongLongValue] ? 0 : fail("Could not set keyboard brightness");
    }
}
