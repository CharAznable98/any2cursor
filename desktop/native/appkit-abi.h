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
+ (Class)class;
- (id)init;
- (id)retain;
- (id)autorelease;
- (BOOL)respondsToSelector:(SEL)selector;
- (BOOL)isKindOfClass:(Class)type;
- (void)setValue:(id)value forKey:(id)key;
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
@interface NSView : NSObject
- (NSRect)bounds;
@end
@interface NSImageView : NSView
- (id)initWithFrame:(NSRect)frame;
- (void)setImage:(NSImage *)image;
@end
@class NSScreen;
@interface NSWindow : NSObject
- (NSScreen *)screen;
- (id)initWithContentRect:(NSRect)rect styleMask:(NSUInteger)s backing:(NSUInteger)b defer:(BOOL)defer;
- (void)setReleasedWhenClosed:(BOOL)x;
- (void)setIgnoresMouseEvents:(BOOL)x;
- (void)setHasShadow:(BOOL)x;
- (void)setHidesOnDeactivate:(BOOL)x;
- (void)setOpaque:(BOOL)x;
- (void)setBackgroundColor:(NSColor *)c;
- (void)setLevel:(NSInteger)level;
- (void)setCollectionBehavior:(NSUInteger)b;
- (void)setContentView:(NSView *)v;
- (void)setFrameOrigin:(NSPoint)p;
- (void)orderFrontRegardless;
- (void)orderOut:(id)obj;
- (void)close;
- (void)setTitle:(id)title;
- (void)setDelegate:(id)delegate;
- (void)setCanHide:(BOOL)canHide;
- (void)setContentMinSize:(NSSize)size;
- (void)setContentSize:(NSSize)size;
- (id)contentView;
- (void)setFrame:(NSRect)rect display:(BOOL)display;
- (void)center;
- (void)makeKeyAndOrderFront:(id)sender;
- (BOOL)isVisible;
- (BOOL)isKeyWindow;
- (BOOL)isMiniaturized;
- (void)deminiaturize:(id)sender;
- (NSRect)frame;
@end
@interface NSPanel:NSWindow
@end
typedef NSInteger WKNavigationActionPolicy;
@class NSString,NSURL,NSMenuItem,NSScreen,NSNotification,WKOpenPanelParameters;
@protocol NSApplicationDelegate @end
@protocol NSWindowDelegate @end
@protocol WKScriptMessageHandler @end
@protocol WKNavigationDelegate @end
@protocol WKUIDelegate @end
extern NSString *NSHomeDirectory(void);
extern SEL NSSelectorFromString(NSString *);
extern double CFAbsoluteTimeGetCurrent(void);
enum { NSUTF8StringEncoding=4, NSModalResponseOK=1, WKNavigationActionPolicyAllow=1,
  WKNavigationActionPolicyCancel=0, NSJSONWritingFragmentsAllowed=4,
  NSWindowStyleMaskTitled=1,NSWindowStyleMaskClosable=2,NSWindowStyleMaskMiniaturizable=4,
  NSWindowStyleMaskResizable=8,NSApplicationActivationPolicyRegular=0 };

@interface NSString : NSObject
+ (id)stringWithUTF8String:(const char *)bytes;
+ (id)stringWithFormat:(NSString *)format,...;
- (id)initWithData:(NSData *)data encoding:(NSUInteger)encoding;
- (NSString *)stringByAppendingPathComponent:(NSString *)path;
- (BOOL)isEqualToString:(NSString *)other;
- (NSString *)pathExtension;
- (NSString *)lowercaseString;
- (const char *)UTF8String;
- (const char *)fileSystemRepresentation;
@end
@interface NSNumber:NSObject
+ (id)numberWithBool:(BOOL)value;
+ (id)numberWithInteger:(NSInteger)value;
- (NSUInteger)unsignedIntegerValue;
@end
@interface NSJSONSerialization:NSObject
+ (NSData *)dataWithJSONObject:(id)value options:(NSUInteger)options error:(id *)error;
@end
@interface NSArray<__covariant T>:NSObject
- (NSUInteger)count;
- (T)objectAtIndex:(NSUInteger)n;
@end
@interface NSDictionary:NSObject
- (id)objectForKey:(id)key;
@end
@interface NSURL:NSObject
+ (id)fileURLWithPath:(NSString *)path;
- (NSString *)path;
- (BOOL)isFileURL;
- (NSString *)scheme;
@end
@interface NSURLRequest:NSObject
- (NSURL *)URL;
@end
@interface NSBundle:NSObject
+ (id)mainBundle;
- (NSString *)resourcePath;
@end
@interface NSFileManager:NSObject
+ (id)defaultManager;
- (BOOL)createDirectoryAtPath:(NSString *)path withIntermediateDirectories:(BOOL)create attributes:(id)attributes error:(id *)error;
@end
@interface NSSavePanel:NSPanel
+ (id)savePanel;
- (void)setNameFieldStringValue:(NSString *)value;
- (NSInteger)runModal;
- (NSURL *)URL;
@end
@interface NSOpenPanel:NSSavePanel
+ (id)openPanel;
- (void)setCanChooseFiles:(BOOL)ok;
- (void)setCanChooseDirectories:(BOOL)ok;
- (void)setAllowsMultipleSelection:(BOOL)ok;
- (NSArray *)URLs;
@end
@interface NSMenu:NSObject
- (id)initWithTitle:(NSString *)title;
- (NSMenuItem *)addItemWithTitle:(NSString *)title action:(SEL)action keyEquivalent:(NSString *)key;
- (void)addItem:(NSMenuItem *)item;
- (void)setAutoenablesItems:(BOOL)value;
@end
@interface NSMenuItem:NSObject
+ (NSMenuItem *)separatorItem;
- (void)setSubmenu:(NSMenu *)menu;
- (void)setTarget:(id)target;
- (void)setEnabled:(BOOL)value;
- (void)setTitle:(NSString *)title;
@end
@interface NSStatusItem:NSObject
- (id)button;
- (void)setMenu:(NSMenu *)menu;
@end
@interface NSStatusBar:NSObject
+ (id)systemStatusBar;
- (NSStatusItem *)statusItemWithLength:(double)width;
@end
@interface NSImage (ImageFiles)
- (id)initWithContentsOfFile:(NSString *)file;
- (void)setTemplate:(BOOL)value;
@end
@interface NSScreen:NSObject
+ (NSArray *)screens;
+ (NSScreen *)mainScreen;
- (NSRect)visibleFrame;
- (NSRect)frame;
- (NSDictionary *)deviceDescription;
@end
@interface NSApplication:NSObject
+ (id)sharedApplication;
- (BOOL)setActivationPolicy:(NSInteger)policy;
- (void)activateIgnoringOtherApps:(BOOL)flag;
- (void)setMainMenu:(NSMenu *)menu;
- (void)setDelegate:(id)delegate;
- (void)run;
- (void)terminate:(id)sender;
@end
@interface NSNotificationCenter:NSObject
- (void)addObserver:(id)observer selector:(SEL)selector name:(NSString *)name object:(id)object;
@end
@interface NSDistributedNotificationCenter:NSNotificationCenter
+ (id)defaultCenter;
@end
@interface NSWorkspace:NSObject
+ (id)sharedWorkspace;
- (NSNotificationCenter *)notificationCenter;
@end
@interface NSTimer:NSObject
+ (NSTimer *)scheduledTimerWithTimeInterval:(double)interval target:(id)target selector:(SEL)sel userInfo:(id)info repeats:(BOOL)repeats;
- (void)invalidate;
@end
@interface NSAlert:NSObject
- (void)setMessageText:(NSString *)text;
- (void)setInformativeText:(NSString *)text;
- (NSInteger)runModal;
@end
@interface WKFrameInfo:NSObject
- (BOOL)isMainFrame;
@end
@interface WKScriptMessage:NSObject
- (id)body;
- (id)webView;
- (WKFrameInfo *)frameInfo;
@end
@interface WKUserContentController:NSObject
- (void)addScriptMessageHandler:(id)handler name:(NSString *)name;
@end
@interface WKNavigationAction:NSObject
- (WKFrameInfo *)targetFrame;
- (NSURLRequest *)request;
@end
@interface WKPreferences:NSObject
- (void)setJavaScriptCanOpenWindowsAutomatically:(BOOL)flag;
@end
@interface WKWebViewConfiguration:NSObject
- (WKUserContentController *)userContentController;
- (WKPreferences *)preferences;
@end
@interface WKWebView:NSView
- (id)initWithFrame:(NSRect)rect configuration:(WKWebViewConfiguration *)config;
- (void)setUIDelegate:(id)delegate;
- (void)setNavigationDelegate:(id)delegate;
- (void)setUnderPageBackgroundColor:(NSColor *)color;
- (id)loadFileURL:(NSURL *)file allowingReadAccessToURL:(NSURL *)parent;
- (void)evaluateJavaScript:(NSString *)code completionHandler:(id)callback;
@end
