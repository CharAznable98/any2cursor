// Only used by Zig cross-compilation without a macOS SDK. Apple builds use
// AppKit directly. Declarations below cover public 64-bit APIs on both CPUs.
#pragma once
typedef unsigned long NSUInteger;
typedef long NSInteger;
#ifdef __arm64__
typedef _Bool BOOL;
#else
typedef signed char BOOL;
#endif
typedef struct { double x, y; } NSPoint;
typedef struct { double width, height; } NSSize;
typedef struct { NSPoint origin; NSSize size; } NSRect;
typedef const void *CGEventRef;
typedef unsigned int CGDirectDisplayID;
typedef void *SELRef;
#define YES ((BOOL)1)
#define NO ((BOOL)0)
#define nil ((id)0)
#define NSMakeRect(x,y,w,h) ((NSRect){{x,y},{w,h}})
#define NSMakePoint(x,y) ((NSPoint){x,y})
#define NSMakeSize(w,h) ((NSSize){w,h})
enum {
  NSWindowStyleMaskNonactivatingPanel = 1 << 7, NSBackingStoreBuffered = 2,
  NSWindowCollectionBehaviorCanJoinAllSpaces = 1, NSWindowCollectionBehaviorStationary = 1 << 4,
  NSWindowCollectionBehaviorIgnoresCycle = 1 << 6, NSWindowCollectionBehaviorFullScreenAuxiliary = 1 << 8
};
extern NSPoint CGEventGetLocation(CGEventRef);
extern CGDirectDisplayID CGMainDisplayID(void);
extern int CGDisplayHideCursor(CGDirectDisplayID);
extern int CGDisplayShowCursor(CGDirectDisplayID);
__attribute__((objc_root_class)) @interface NSObject
+ (id)alloc;
- (void)release;
@end
@interface NSEvent : NSObject
+ (id)addGlobalMonitorForEventsMatchingMask:(NSUInteger)mask handler:(void (^)(NSEvent *))handler;
+ (id)addLocalMonitorForEventsMatchingMask:(NSUInteger)mask handler:(NSEvent *(^)(NSEvent *))handler;
+ (void)removeMonitor:(id)obj;
+ (NSPoint)mouseLocation;
+ (NSUInteger)pressedMouseButtons;
- (CGEventRef)CGEvent;
- (NSUInteger)type;
- (NSInteger)buttonNumber;
- (double)scrollingDeltaY;
- (double)timestamp;
@end
@interface NSData : NSObject
+ (id)dataWithBytes:(const void *)b length:(NSUInteger)length;
@end
@interface NSColor : NSObject
+ (id)clearColor;
@end
@interface NSImage : NSObject
- (id)initWithData:(NSData *)d;
- (void)setSize:(NSSize)size;
@end
@interface NSImageView : NSObject
- (id)initWithFrame:(NSRect)frame;
- (void)setImage:(NSImage *)image;
@end
@interface NSPanel : NSObject
- (id)initWithContentRect:(NSRect)rect styleMask:(NSUInteger)s backing:(NSUInteger)b defer:(BOOL)defer;
- (void)setReleasedWhenClosed:(BOOL)x;
- (void)setIgnoresMouseEvents:(BOOL)x;
- (void)setHasShadow:(BOOL)x;
- (void)setHidesOnDeactivate:(BOOL)x;
- (void)setOpaque:(BOOL)x;
- (void)setBackgroundColor:(NSColor *)c;
- (void)setLevel:(NSInteger)level;
- (void)setCollectionBehavior:(NSUInteger)b;
- (void)setContentView:(NSImageView *)v;
- (void)setFrameOrigin:(NSPoint)p;
- (void)orderFrontRegardless;
- (void)orderOut:(id)obj;
- (void)close;
@end
