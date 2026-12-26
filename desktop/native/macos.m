// Runs on the AppKit / Electron main thread. Both monitors observe only mouse
// events. The local monitor returns the original NSEvent, also for menu clicks.
#ifdef A2C_CROSS
#import "appkit-abi.h"
#else
#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#endif
#include <dlfcn.h>
#include <node_api.h>
#include <math.h>

static id globalMonitor, localMonitor;
static NSPanel *panel;
static unsigned int (*cursorVisible)(void);
static int ownsHide;
static CGDirectDisplayID displayID;

enum { CAPACITY = 512, STRIDE = 6 };
static double samples[CAPACITY * STRIDE];
static unsigned length;

static void restore(void) {
    if (panel) {
        [panel orderOut:nil];
        [panel close];
        [panel release];
        panel = nil;
    }
    if (ownsHide) {
        CGDisplayShowCursor(displayID);
        ownsHide = 0;
    }
}

static void syncCursor(void) {
    if (!panel) return;
    // The OS or another app can reclaim the pointer on a Space/focus change.
    // Never keep painting our own while the system cursor is visible.
    if (!ownsHide || cursorVisible()) { restore(); return; }
    NSPoint p = [NSEvent mouseLocation];
    [panel setFrameOrigin:NSMakePoint(p.x - 16, p.y - 16)];
}

static void record(NSEvent *e) {
    syncCursor();
    NSUInteger type = [e type];
    if ((type == 25 || type == 26) && [e buttonNumber] != 2) return;
    CGEventRef cg = [e CGEvent];
    if (!cg) return;
    // Quartz global display space uses points with the primary top left at 0,0.
    const NSPoint p = CGEventGetLocation(cg);
    if (!isfinite(p.x) || !isfinite(p.y)) return;
    if (length == CAPACITY) {
        length = 1;
        samples[0] = 0; // Cancel stale buttons/gestures on overflow.
    }
    double *v = samples + STRIDE * length++;
    v[0] = type; v[1] = p.x; v[2] = p.y; v[3] = [NSEvent pressedMouseButtons] & 7;
    v[4] = type == 22 ? -[e scrollingDeltaY] : 0;
    v[5] = [e timestamp] * 1000;
}

static void stopAll(void *arg) {
    (void)arg;
    restore();
    if (globalMonitor) [NSEvent removeMonitor:globalMonitor];
    if (localMonitor) [NSEvent removeMonitor:localMonitor];
    globalMonitor = nil;
    localMonitor = nil;
    length = 0;
}

static napi_value truth(napi_env env, int value) {
    napi_value result;
    napi_get_boolean(env, value != 0, &result);
    return result;
}

static napi_value start(napi_env env, napi_callback_info info) {
    (void)info;
    stopAll(NULL);
    const NSUInteger mask =
        (1ul<<1)|(1ul<<2)|(1ul<<3)|(1ul<<4)|(1ul<<5)|(1ul<<6)|(1ul<<7)|
        (1ul<<22)|(1ul<<25)|(1ul<<26)|(1ul<<27);
    globalMonitor = [NSEvent addGlobalMonitorForEventsMatchingMask:mask handler:^(NSEvent *event) {
        record(event);
    }];
    localMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:mask handler:^NSEvent *(NSEvent *event) {
        record(event);
        return event;
    }];
    if (!globalMonitor || !localMonitor) { stopAll(NULL); return truth(env, 0); }
    return truth(env, 1);
}

static napi_value stop(napi_env env, napi_callback_info info) {
    (void)info;
    stopAll(NULL);
    return truth(env, 1);
}

static napi_value drain(napi_env env, napi_callback_info info) {
    (void)info;
    syncCursor();
    napi_value result;
    size_t size = length * STRIDE * sizeof(double);
    napi_create_buffer_copy(env, size, samples, NULL, &result);
    length = 0;
    return result;
}

static napi_value hidden(napi_env env, napi_callback_info info) {
    (void)info;
    syncCursor();
    return truth(env, ownsHide);
}

static napi_value style(napi_env env, napi_callback_info info) {
    restore();
    size_t argc = 1, size;
    napi_value image;
    void *data;
    napi_get_cb_info(env, info, &argc, &image, NULL, NULL);
    if (argc == 0) return truth(env, 1);
    // CGCursorIsVisible is deprecated and optional. If unavailable there is no
    // reliable way to verify ownership, so use the original system pointer.
    cursorVisible = (unsigned int (*)(void))dlsym(RTLD_DEFAULT, "CGCursorIsVisible");
    if (!globalMonitor || !cursorVisible || !cursorVisible() ||
        napi_get_buffer_info(env, image, &data, &size) != napi_ok || size > 65536)
        return truth(env, 0);
    NSImage *bitmap = [[NSImage alloc] initWithData:[NSData dataWithBytes:data length:size]];
    if (!bitmap) return truth(env, 0);
    [bitmap setSize:NSMakeSize(32,32)];
    NSRect rect = NSMakeRect(0,0,32,32);
    NSImageView *view = [[NSImageView alloc] initWithFrame:rect];
    [view setImage:bitmap];
    [bitmap release];
    panel = [[NSPanel alloc] initWithContentRect:rect styleMask:NSWindowStyleMaskNonactivatingPanel
        backing:NSBackingStoreBuffered defer:NO];
    [panel setReleasedWhenClosed:NO];
    [panel setIgnoresMouseEvents:YES];
    [panel setHidesOnDeactivate:NO];
    [panel setHasShadow:NO];
    [panel setOpaque:NO];
    [panel setBackgroundColor:[NSColor clearColor]];
    [panel setLevel:1001];
    [panel setCollectionBehavior:NSWindowCollectionBehaviorCanJoinAllSpaces |
        NSWindowCollectionBehaviorStationary | NSWindowCollectionBehaviorIgnoresCycle |
        NSWindowCollectionBehaviorFullScreenAuxiliary];
    [panel setContentView:view];
    [view release];
    displayID = CGMainDisplayID();
    if (panel && view && CGDisplayHideCursor(displayID) == 0) {
        ownsHide = 1;
        syncCursor();
        if (ownsHide) {
            [panel orderFrontRegardless];
            return truth(env, 1);
        }
    }
    restore();
    return truth(env, 0);
}

NAPI_MODULE_INIT() {
    napi_property_descriptor functions[] = {
        {"start",NULL,start,NULL,NULL,NULL,napi_default,NULL},
        {"drain",NULL,drain,NULL,NULL,NULL,napi_default,NULL},
        {"stop",NULL,stop,NULL,NULL,NULL,napi_default,NULL},
        {"style",NULL,style,NULL,NULL,NULL,napi_default,NULL},
        {"hidden",NULL,hidden,NULL,NULL,NULL,napi_default,NULL}
    };
    napi_define_properties(env, exports, sizeof(functions)/sizeof(functions[0]), functions);
    napi_add_env_cleanup_hook(env, stopAll, NULL);
    return exports;
}
