// Only used by Zig cross-compilation without a macOS SDK. Apple builds use
// AppKit directly. Declarations below cover public 64-bit APIs on both CPUs.
#pragma once
#include "appkit-text.h"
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
enum { kCGWindowListOptionOnScreenOnly=1,kCGWindowListExcludeDesktopElements=16,kCGNullWindowID=0,
       kCGEventSourceStateCombinedSessionState=0,kCGEventKeyDown=10,kCGEventMouseMoved=5,kCGEventLeftMouseDown=1 };
extern const void *CGWindowListCopyWindowInfo(unsigned options,unsigned relativeToWindow);
extern const void *const kCGWindowOwnerPID,*const kCGWindowLayer,*const kCGWindowBounds;
extern double CGEventSourceSecondsSinceLastEventType(int source,unsigned kind);
typedef int OSStatus;
typedef void *EventHandlerCallRef,*EventRef,*EventTargetRef,*EventHandlerRef,*EventHotKeyRef;
typedef struct { unsigned signature,id; } EventHotKeyID;
typedef struct { unsigned eventClass,eventKind; } EventTypeSpec;
enum { kEventClassKeyboard=0x6b657962,kEventHotKeyPressed=5,kEventParamDirectObject=0x2d2d2d2d,
       typeEventHotKeyID=0x686b6964,eventNotHandledErr=-9874,kVK_ANSI_A=0,controlKey=4096,optionKey=2048,shiftKey=512 };
extern EventTargetRef GetApplicationEventTarget(void);
extern OSStatus GetEventParameter(EventRef,unsigned,unsigned,unsigned *,unsigned,unsigned *,void *);
extern OSStatus InstallEventHandler(EventTargetRef,OSStatus (*)(EventHandlerCallRef,EventRef,void *),
                                    unsigned,const EventTypeSpec *,void *,EventHandlerRef *);
extern OSStatus RegisterEventHotKey(unsigned,unsigned,EventHotKeyID,EventTargetRef,unsigned,EventHotKeyRef *);
extern OSStatus RemoveEventHandler(EventHandlerRef);
extern OSStatus UnregisterEventHotKey(EventHotKeyRef);
__attribute__((objc_root_class)) @interface NSObject
+ (id)alloc;
+ (Class)class;
- (id)init;
- (id)retain;
- (id)autorelease;
- (BOOL)respondsToSelector:(SEL)selector;
- (BOOL)isKindOfClass:(Class)type;
- (BOOL)isEqual:(id)other;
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
- (double)scrollingDeltaX;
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
- (id)initWithFrame:(NSRect)r;
- (NSRect)bounds;
@end
@interface NSImageView : NSView
- (id)initWithFrame:(NSRect)frame;
- (void)setImage:(NSImage *)image;
@end
@class NSScreen;
@interface NSWindow : NSObject
- (double)backingScaleFactor;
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
@class NSString,NSURL,NSMenuItem,NSScreen,NSNotification,NSArray;
@protocol NSApplicationDelegate @end
@protocol NSWindowDelegate @end
extern NSString *NSHomeDirectory(void);
extern SEL NSSelectorFromString(NSString *);
extern double CFAbsoluteTimeGetCurrent(void);
enum { NSUTF8StringEncoding=4, NSModalResponseOK=1,
  NSWindowStyleMaskTitled=1,NSWindowStyleMaskClosable=2,NSWindowStyleMaskMiniaturizable=4,
  NSWindowStyleMaskResizable=8,NSApplicationActivationPolicyRegular=0 };

@interface NSString : NSObject
- (NSString *)stringByAppendingString:(NSString *)other;
+ (id)stringWithUTF8String:(const char *)bytes;
+ (id)stringWithFormat:(NSString *)format,...;
- (id)initWithData:(NSData *)data encoding:(NSUInteger)encoding;
- (NSString *)stringByAppendingPathComponent:(NSString *)path;
- (BOOL)isEqualToString:(NSString *)other;
- (NSInteger)caseInsensitiveCompare:(NSString *)other;
- (NSArray *)componentsSeparatedByString:(NSString *)separator;
- (NSString *)pathExtension;
- (NSString *)lowercaseString;
- (const char *)UTF8String;
- (const char *)fileSystemRepresentation;
@end
@interface NSNumber:NSObject
+ (id)numberWithBool:(BOOL)value;
+ (id)numberWithInteger:(NSInteger)value;
- (NSUInteger)unsignedIntegerValue;
- (int)intValue;
- (double)doubleValue;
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
@interface NSBundle:NSObject
+ (id)mainBundle;
- (NSString *)resourcePath;
@end
@interface NSFileManager:NSObject
+ (id)defaultManager;
- (BOOL)createDirectoryAtPath:(NSString *)path withIntermediateDirectories:(BOOL)create attributes:(id)attributes error:(id *)error;
@end
@interface NSSavePanel:NSPanel
- (void)setAllowedFileTypes:(NSArray *)types;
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
- (void)setHidden:(BOOL)value;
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
- (double)thickness;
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
@interface NSCursor:NSObject
+ (NSCursor *)currentSystemCursor;
+ (NSCursor *)IBeamCursor;
@end
@interface NSRunningApplication:NSObject
- (int)processIdentifier;
- (NSString *)localizedName;
- (NSString *)bundleIdentifier;
@end
enum { SMAppServiceStatusNotRegistered=0, SMAppServiceStatusEnabled=1, SMAppServiceStatusRequiresApproval=2 };
@interface SMAppService:NSObject
+ (SMAppService *)mainAppService;
- (NSInteger)status;
- (BOOL)registerAndReturnError:(id *)error;
- (BOOL)unregisterAndReturnError:(id *)error;
@end
@interface NSWorkspace:NSObject
+ (id)sharedWorkspace;
- (NSRunningApplication *)frontmostApplication;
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

// Native controls and drawing.
typedef NSUInteger NSDragOperation;
typedef NSInteger NSLineBreakMode;
typedef const void *CGImageRef,*CGDataProviderRef,*CGColorSpaceRef,*CFDataRef;
typedef void *CGContextRef;
typedef unsigned short unichar;
enum { NSAlertFirstButtonReturn=1000,NSAlertSecondButtonReturn=1001,NSDragOperationCopy=1,NSDragOperationNone=0,
       NSLineBreakByTruncatingTail=4,
       NSEventModifierFlagShift=1<<17,NSEventModifierFlagCommand=1<<20,
       NSHomeFunctionKey=0xf729,NSPageUpFunctionKey=0xf72c,NSPageDownFunctionKey=0xf72d,NSLeftArrowFunctionKey=0xf702,
       NSRightArrowFunctionKey=0xf703,NSUpArrowFunctionKey=0xf700,NSDownArrowFunctionKey=0xf701,
       kCGImageAlphaLast=3,kCGBitmapByteOrderDefault=0,kCGRenderingIntentDefault=0};
extern NSString *const NSFontAttributeName,*const NSForegroundColorAttributeName,*const NSParagraphStyleAttributeName;
extern NSString *const NSPasteboardTypeFileURL;
extern double const NSFontWeightRegular,NSFontWeightSemibold;
extern void NSRectFill(NSRect);
extern void NSRectClip(NSRect);
extern CGDataProviderRef CGDataProviderCreateWithCFData(CFDataRef);
extern void CGDataProviderRelease(CGDataProviderRef);
extern CGColorSpaceRef CGColorSpaceCreateDeviceRGB(void);
extern void CGColorSpaceRelease(CGColorSpaceRef);
extern CGImageRef CGImageCreate(unsigned long,unsigned long,unsigned long,unsigned long,unsigned long,CGColorSpaceRef,unsigned,CGDataProviderRef,const double *,BOOL,unsigned);
extern void CGImageRelease(CGImageRef);
extern void CGContextSaveGState(CGContextRef);
extern void CGContextRestoreGState(CGContextRef);
extern void CGContextTranslateCTM(CGContextRef,double,double);
extern void CGContextScaleCTM(CGContextRef,double,double);
extern void CGContextDrawImage(CGContextRef,NSRect,CGImageRef);

@interface NSGraphicsContext:NSObject
+ (id)currentContext;
+ (void)saveGraphicsState;
+ (void)restoreGraphicsState;
- (CGContextRef)CGContext;
@end
@interface NSColor (Draw)
+ (id)colorWithSRGBRed:(double)r green:(double)g blue:(double)b alpha:(double)a;
- (void)set;
@end
@interface NSBezierPath:NSObject
+ (id)bezierPath;
+ (id)bezierPathWithRoundedRect:(NSRect)rect xRadius:(double)x yRadius:(double)y;
+ (id)bezierPathWithOvalInRect:(NSRect)rect;
- (void)moveToPoint:(NSPoint)p;
- (void)lineToPoint:(NSPoint)p;
- (void)setLineWidth:(double)v;
- (void)fill;
- (void)stroke;
@end
@interface NSFont:NSObject
+ (id)systemFontOfSize:(double)size weight:(double)w;
@end
@interface NSMutableParagraphStyle:NSObject
- (void)setAlignment:(NSInteger)v;
- (void)setLineBreakMode:(NSLineBreakMode)v;
@end
@interface NSDictionary (Make)
+ (instancetype)dictionaryWithObjects:(const id[])o forKeys:(const id[])k count:(NSUInteger)n;
@end
@interface NSArray (Make)
+ (instancetype)arrayWithObjects:(const id[])o count:(NSUInteger)n;
- (NSString *)componentsJoinedByString:(NSString *)separator;
@end
@interface NSMutableArray:NSArray
+ (id)array;
- (void)addObject:(id)obj;
@end
@interface NSString (Draw)
- (NSSize)sizeWithAttributes:(NSDictionary *)v;
- (void)drawInRect:(NSRect)r withAttributes:(NSDictionary *)v;
- (NSUInteger)length;
- (unichar)characterAtIndex:(NSUInteger)i;
- (BOOL)containsString:(NSString *)s;
@end
@interface NSEvent (Input)
- (NSPoint)locationInWindow;
- (BOOL)hasPreciseScrollingDeltas;
- (NSUInteger)modifierFlags;
- (NSString *)charactersIgnoringModifiers;
@end
@interface NSPasteboard:NSObject
- (NSArray *)readObjectsForClasses:(NSArray *)classes options:(NSDictionary *)opt;
@end
@protocol NSDraggingInfo
- (NSPasteboard *)draggingPasteboard;
@end
@interface NSView (Controls)
- (void)setNeedsDisplay:(BOOL)flag;
- (void)setNeedsDisplayInRect:(NSRect)rect;
- (NSPoint)convertPoint:(NSPoint)p fromView:(NSView *)view;
- (void)registerForDraggedTypes:(NSArray *)types;
@end
@interface NSWindow (Controls)
- (void)setAcceptsMouseMovedEvents:(BOOL)on;
- (BOOL)makeFirstResponder:(id)responder;
- (void)setInitialFirstResponder:(id)responder;
@end
@interface NSAlert (Input)
- (id)addButtonWithTitle:(NSString *)name;
- (void)setAccessoryView:(NSView *)view;
- (NSWindow *)window;
@end
@interface NSMenu (Popup)
- (BOOL)popUpMenuPositioningItem:(NSMenuItem *)i atLocation:(NSPoint)p inView:(NSView *)v;
@end
@interface NSMenuItem (Tag)
- (void)setTag:(NSInteger)t;
- (NSInteger)tag;
@end
@interface NSCursor (Input)
+ (id)pointingHandCursor;
+ (id)arrowCursor;
- (void)set;
@end
@interface NSTextField:NSView
- (void)setStringValue:(NSString *)s;
- (NSString *)stringValue;
@end
@interface NSScrollView:NSView
- (void)setHasVerticalScroller:(BOOL)v;
- (void)setDocumentView:(NSView *)v;
@end
@interface NSTextView:NSView
- (void)setRichText:(BOOL)v;
- (void)setAllowsUndo:(BOOL)v;
- (void)setAutomaticQuoteSubstitutionEnabled:(BOOL)v;
- (void)setAutomaticDashSubstitutionEnabled:(BOOL)v;
- (void)setString:(NSString *)s;
- (NSString *)string;
@end
@interface NSSound:NSObject
- (id)initWithData:(NSData *)data;
- (BOOL)play;
- (BOOL)stop;
@end
@interface NSImage (Bitmap)
- (id)initWithCGImage:(CGImageRef)image size:(NSSize)size;
@end

extern unsigned CGEventSourceCounterForEventType(int,unsigned);
typedef struct { unsigned mSelector, mScope, mElement; } AudioObjectPropertyAddress;
extern int AudioObjectGetPropertyData(unsigned,const AudioObjectPropertyAddress*,unsigned,const void*,unsigned*,void*);
enum {
    kAudioObjectSystemObject=1, kAudioHardwarePropertyDefaultOutputDevice=0x644f7574,
    kAudioObjectPropertyScopeGlobal=0x676c6f62, kAudioDevicePropertyScopeOutput=0x6f757470,
    kAudioDevicePropertyMute=0x6d757465, kCGBitmapByteOrder32Little=2<<12, kCGImageAlphaPremultipliedFirst=2
};

extern NSString *const NSWorkspaceWillLaunchApplicationNotification,*const NSWorkspaceDidLaunchApplicationNotification;
