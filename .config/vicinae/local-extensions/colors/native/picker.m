#import <AppKit/AppKit.h>

int main(void) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        NSColorSampler *sampler = [NSColorSampler new];
        [sampler showSamplerWithSelectionHandler:^(NSColor *color) {
            if (!color) exit(2);
            NSColor *rgb = [color colorUsingColorSpace:NSColorSpace.sRGBColorSpace];
            if (!rgb) exit(1);
            printf("#%02x%02x%02x\n", (unsigned)lround(rgb.redComponent * 255),
                   (unsigned)lround(rgb.greenComponent * 255), (unsigned)lround(rgb.blueComponent * 255));
            exit(0);
        }];
        [NSApp run];
    }
    return 1;
}
