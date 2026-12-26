#ifdef A2C_CROSS
#import "appkit-abi.h"
#else
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#endif
#include "storage-posix.h"
#include "mac-input.h"
#include <stdio.h>
#include <string.h>
#include <time.h>

@interface Desktop : NSObject <NSApplicationDelegate,NSWindowDelegate,WKUIDelegate,WKNavigationDelegate,WKScriptMessageHandler>
@end
@interface Overlay : NSPanel
@end
@implementation Overlay
// Keep the framing square at the physical edge even below the menu bar.
- (NSRect)constrainFrameRect:(NSRect)frame toScreen:(NSScreen *)screen {
    (void)screen;return frame;
}
@end

static Desktop *delegate;
static NSApplication *app;
static NSWindow *panel;
static NSPanel *actor;
static WKWebView *pages[2];
static NSString *documents[2],*ui;
static NSTimer *timer;
static NSStatusItem *tray;
static NSMenuItem *editItem,*pauseItem,*restoreItem;
static NSRect box,oldPanel;
static double top;
static BOOL editing,dialog,shown,closing,navigated[2];
static unsigned readyViews,suspensions;

const char *platform_name(void){return "darwin";}
bool has_tray(void){return tray!=nil;}
void send_text(enum View to,const char *text){
    if(!pages[to]||closing)return;
    // Quote with the system JSON encoder. Model names are data, including
    // quotes, Unicode, backslashes and any would-be script delimiters.
    NSString *value=[NSString stringWithUTF8String:text];
    if(!value)return;
    NSData *json=[NSJSONSerialization dataWithJSONObject:value options:NSJSONWritingFragmentsAllowed error:NULL];
    NSString *literal=[[[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding] autorelease];
    [pages[to] evaluateJavaScript:[NSString stringWithFormat:@"window.a2cReceive(%@)",literal] completionHandler:nil];
}
void displays(char *out,size_t capacity){
    NSArray *screens=[NSScreen screens];
    size_t pos=1;
    out[0]='[';
    for(NSUInteger i=0;i<[screens count]&&pos+192<capacity;i++){
        NSScreen *screen=[screens objectAtIndex:i];
        NSRect f=[screen frame];
        if(!i)top=f.origin.y+f.size.height;
        NSUInteger key=[[[screen deviceDescription] objectForKey:@"NSScreenNumber"] unsignedIntegerValue];
        int n=snprintf(out+pos,capacity-pos,
            "%s{\"id\":%lu,\"x\":%.0f,\"y\":%.0f,\"width\":%.0f,\"height\":%.0f,\"scale\":1}",
            i?",":"",(unsigned long)key,f.origin.x,top-f.origin.y-f.size.height,f.size.width,f.size.height);
        if(n>0)pos+=(size_t)n;
    }
    strcpy(out+pos,"]");
}
static void present(BOOL changed){
    BOOL visible=is_running()&&box.size.width>0&&!dialog;
    if(visible&&[panel isKeyWindow]&&[panel isVisible]&&![panel isMiniaturized]){
        NSRect p=[panel frame];
        if(p.origin.x<box.origin.x+box.size.width&&box.origin.x<p.origin.x+p.size.width&&
           p.origin.y<box.origin.y+box.size.height&&box.origin.y<p.origin.y+p.size.height)visible=NO;
    }
    if(visible){
        if(changed||!shown)[actor setFrame:box display:NO];
        if(!shown)[actor orderFrontRegardless];
    }else if(shown)[actor orderOut:nil];
    shown=visible;
}
void move_actor(int x,int y,int w,int h){
    box=NSMakeRect(x,top-y-h,w,h);present(YES);
}
void run_actor(char style){
    NSString *icon=[ui stringByAppendingPathComponent:style=='A'?@"images/amber.png":@"images/crosshair.png"];
    start_input(style,[icon fileSystemRepresentation]);
    if(!timer)timer=[NSTimer scheduledTimerWithTimeInterval:1.0/60 target:delegate selector:@selector(frame:) userInfo:nil repeats:YES];
}
void stop_actor(void){
    [timer invalidate];timer=nil;
    stop_input();box.size.width=0;present(NO);
}
static void show(void){
    [app activateIgnoringOtherApps:YES];
    if([panel isMiniaturized])[panel deminiaturize:nil];
    [panel makeKeyAndOrderFront:nil];
}
static void place_panel(double width,double height){
    NSScreen *screen=[panel screen]?:[NSScreen mainScreen];
    if(screen){
        NSRect area=[screen visibleFrame],frame=[panel frame],content=[[panel contentView] bounds];
        double maxWidth=area.size.width-(frame.size.width-content.size.width);
        double maxHeight=area.size.height-(frame.size.height-content.size.height);
        if(maxWidth<width)width=maxWidth;
        if(maxHeight<height)height=maxHeight;
    }
    [panel setContentSize:NSMakeSize(width,height)];[panel center];
}
void window_action(const char *action){
    if(!strcmp(action,"quit"))[app terminate:nil];
    if(!strcmp(action,"show"))show();
    if(!strcmp(action,"hide"))[panel orderOut:nil];
    if(!strcmp(action,"editor")&&!editing){
        oldPanel=[panel frame];editing=YES;
        place_panel(1220,900);
    }
    if(!strcmp(action,"back")&&editing){[panel setFrame:oldPanel display:YES];editing=NO;}
}
void menu_state(bool loaded,bool paused,bool styled){
    [editItem setEnabled:loaded];[pauseItem setEnabled:loaded];
    [pauseItem setTitle:paused?@"继续显示角色":@"暂停桌面角色"];
    [restoreItem setEnabled:loaded&&styled];
}
static NSMenuItem *item(NSMenu *menu,NSString *title,SEL action){
    NSMenuItem *button=[menu addItemWithTitle:title action:action keyEquivalent:@""];
    [button setTarget:delegate];return button;
}
static void menus(void){
    NSMenu *bar=[[NSMenu alloc] initWithTitle:@"Any2Cursor"];
    NSMenu *standard=[[NSMenu alloc] initWithTitle:@"Any2Cursor"];
    item(standard,@"打开控制面板",@selector(open:));
    [standard addItemWithTitle:@"退出 Any2Cursor" action:@selector(terminate:) keyEquivalent:@"q"];
    [[bar addItemWithTitle:@"Any2Cursor" action:NULL keyEquivalent:@""] setSubmenu:standard];
    NSMenu *edit=[[NSMenu alloc] initWithTitle:@"编辑"];
    [edit addItemWithTitle:@"撤销" action:@selector(undo:) keyEquivalent:@"z"];
    [edit addItemWithTitle:@"重做" action:@selector(redo:) keyEquivalent:@"Z"];
    [edit addItemWithTitle:@"剪切" action:@selector(cut:) keyEquivalent:@"x"];
    [edit addItemWithTitle:@"复制" action:@selector(copy:) keyEquivalent:@"c"];
    [edit addItemWithTitle:@"粘贴" action:@selector(paste:) keyEquivalent:@"v"];
    [edit addItemWithTitle:@"全选" action:@selector(selectAll:) keyEquivalent:@"a"];
    [[bar addItemWithTitle:@"编辑" action:NULL keyEquivalent:@""] setSubmenu:edit];
    [app setMainMenu:bar];
    tray=[[[NSStatusBar systemStatusBar] statusItemWithLength:-1] retain];
    NSImage *icon=[[NSImage alloc] initWithContentsOfFile:[ui stringByAppendingPathComponent:@"images/trayTemplate@2x.png"]];
    [icon setTemplate:YES];[icon setSize:NSMakeSize(18,18)];
    [[tray button] setImage:icon];[icon release];
    NSMenu *menu=[[NSMenu alloc] initWithTitle:@"Any2Cursor"];
    [menu setAutoenablesItems:NO];
    item(menu,@"打开控制面板",@selector(open:));
    editItem=item(menu,@"编辑互动…",@selector(edit:));
    [menu addItem:[NSMenuItem separatorItem]];
    pauseItem=item(menu,@"暂停桌面角色",@selector(pause:));
    restoreItem=item(menu,@"恢复系统光标",@selector(restore:));
    [menu addItem:[NSMenuItem separatorItem]];
    [menu addItemWithTitle:@"退出 Any2Cursor" action:@selector(terminate:) keyEquivalent:@"q"];
    menu_state(false,false,false);
    [tray setMenu:menu];
    [menu release];[standard release];[edit release];[bar release];
}
enum Result export_user(const char *kind,const unsigned char *data,size_t size,size_t split){
    if(dialog)return FAILURE;
    dialog=YES;present(NO);
    enum Result result=CANCEL;
    if(split){
        NSOpenPanel *picker=[NSOpenPanel openPanel];
        [picker setCanChooseFiles:NO];[picker setCanChooseDirectories:YES];
        [picker setTitle:@"选择作品导出位置"];
        if([picker runModal]==NSModalResponseOK)
            result=save_folder([[[picker URL] path] fileSystemRepresentation],data,size,split)?OK:FAILURE;
    }else{
        NSSavePanel *picker=[NSSavePanel savePanel];
        [picker setNameFieldStringValue:!strcmp(kind,"zip")?@"Any2Cursor.zip":!strcmp(kind,"json")?@"manifest.json":@"model.glb"];
        if([picker runModal]==NSModalResponseOK){
            NSString *path=[[picker URL] path];
            result=[[[path pathExtension] lowercaseString] isEqualToString:[NSString stringWithUTF8String:kind]]&&
                save_bytes([path fileSystemRepresentation],data,size,false)?OK:FAILURE;
        }
    }
    dialog=NO;reset_ticks();present(NO);return result;
}

static void load_view(enum View role,NSWindow *window){
    WKWebViewConfiguration *config=[[WKWebViewConfiguration alloc] init];
    [[config preferences] setJavaScriptCanOpenWindowsAutomatically:NO];
    if([[config preferences] respondsToSelector:NSSelectorFromString(@"setInactiveSchedulingPolicy:")])
        [[config preferences] setValue:[NSNumber numberWithInteger:2] forKey:@"inactiveSchedulingPolicy"];
    [[config userContentController] addScriptMessageHandler:delegate name:@"a2c"];
    WKWebView *view=[[WKWebView alloc] initWithFrame:[[window contentView] bounds] configuration:config];
    [config release];
    pages[role]=view;
    [view setUIDelegate:delegate];[view setNavigationDelegate:delegate];
    if(role==ACTOR){
        [view setUnderPageBackgroundColor:[NSColor clearColor]];
        // macOS WebKit also paints a default page backing on older systems.
        if([view respondsToSelector:NSSelectorFromString(@"_setDrawsBackground:")])
            [view setValue:[NSNumber numberWithBool:NO] forKey:@"drawsBackground"];
    }
    [window setContentView:view];
    documents[role]=[[ui stringByAppendingPathComponent:role==ACTOR?@"overlay.html":@"panel.html"] retain];
    [view loadFileURL:[NSURL fileURLWithPath:documents[role]] allowingReadAccessToURL:[NSURL fileURLWithPath:ui]];
}
static void sleep_flag(unsigned bit,BOOL on){
    if(on)suspensions|=bit;else suspensions&=~bit;
    suspend_actor(suspensions!=0);
}
static void fatal(void){
    if(closing)return;
    closing=YES;shutdown_actor();
    NSAlert *alert=[[NSAlert alloc] init];
    [alert setMessageText:@"Any2Cursor 无法继续运行"];
    [alert setInformativeText:@"请确认应用程序完整、系统 WebKit 可用并且有权保存本地作品。"];
    [alert runModal];[alert release];
    [app terminate:nil];
}
@implementation Desktop
- (void)applicationDidFinishLaunching:(NSNotification *)notice {
    (void)notice;
    NSString *base=[NSHomeDirectory() stringByAppendingPathComponent:@"Library/Application Support/Any2Cursor"];
    if(![[NSFileManager defaultManager] createDirectoryAtPath:base withIntermediateDirectories:YES attributes:nil error:NULL]){
        fatal();return;
    }
    set_library([[base stringByAppendingPathComponent:@"works"] fileSystemRepresentation]);
    ui=[[[[NSBundle mainBundle] resourcePath] stringByAppendingPathComponent:@"ui"] retain];
    menus();
    panel=[[NSWindow alloc] initWithContentRect:NSMakeRect(0,0,968,704)
        styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable|NSWindowStyleMaskMiniaturizable|NSWindowStyleMaskResizable
        backing:NSBackingStoreBuffered defer:NO];
    [panel setDelegate:self];[panel setTitle:@"Any2Cursor"];[panel setReleasedWhenClosed:NO];
    [panel setContentMinSize:NSMakeSize(810,610)];place_panel(968,704);
    actor=[[Overlay alloc] initWithContentRect:NSMakeRect(0,0,158,158)
        styleMask:NSWindowStyleMaskNonactivatingPanel backing:NSBackingStoreBuffered defer:NO];
    [actor setIgnoresMouseEvents:YES];[actor setReleasedWhenClosed:NO];[actor setHidesOnDeactivate:NO];
    [actor setHasShadow:NO];[actor setOpaque:NO];[actor setCanHide:NO];[actor setLevel:26];
    [actor setBackgroundColor:[NSColor clearColor]];
    [actor setCollectionBehavior:NSWindowCollectionBehaviorCanJoinAllSpaces|NSWindowCollectionBehaviorStationary|
        NSWindowCollectionBehaviorIgnoresCycle|NSWindowCollectionBehaviorFullScreenAuxiliary];
    load_view(PANEL,panel);load_view(ACTOR,actor);
    NSNotificationCenter *center=[[NSWorkspace sharedWorkspace] notificationCenter];
    [center addObserver:self selector:@selector(sleep:) name:@"NSWorkspaceWillSleepNotification" object:nil];
    [center addObserver:self selector:@selector(wake:) name:@"NSWorkspaceDidWakeNotification" object:nil];
    [center addObserver:self selector:@selector(resign:) name:@"NSWorkspaceSessionDidResignActiveNotification" object:nil];
    [center addObserver:self selector:@selector(active:) name:@"NSWorkspaceSessionDidBecomeActiveNotification" object:nil];
    center=[NSDistributedNotificationCenter defaultCenter];
    [center addObserver:self selector:@selector(lock:) name:@"com.apple.screenIsLocked" object:nil];
    [center addObserver:self selector:@selector(unlock:) name:@"com.apple.screenIsUnlocked" object:nil];
    [NSTimer scheduledTimerWithTimeInterval:30 target:self selector:@selector(check:) userInfo:nil repeats:NO];
    show();
}
- (void)check:(id)sender {(void)sender;if(readyViews!=3)fatal();}
- (void)open:(id)sender {(void)sender;show();}
- (void)edit:(id)sender {(void)sender;show();send_text(PANEL,"tray editor");}
- (void)pause:(id)sender {(void)sender;send_text(PANEL,"tray pause");}
- (void)restore:(id)sender {(void)sender;send_text(PANEL,"tray restore");}
- (void)sleep:(id)notice {(void)notice;sleep_flag(1,YES);}
- (void)wake:(id)notice {(void)notice;sleep_flag(1,NO);}
- (void)resign:(id)notice {(void)notice;sleep_flag(2,YES);}
- (void)active:(id)notice {(void)notice;sleep_flag(2,NO);}
- (void)lock:(id)notice {(void)notice;sleep_flag(4,YES);}
- (void)unlock:(id)notice {(void)notice;sleep_flag(4,NO);}
- (void)frame:(id)sender {
    (void)sender;
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC,&ts);
    present(NO);
    pump_input(ts.tv_sec*1000.0+ts.tv_nsec/1e6,top);
}
- (void)applicationDidChangeScreenParameters:(NSNotification *)n {(void)n;display_changed();}
- (void)applicationWillTerminate:(NSNotification *)n {(void)n;closing=YES;shutdown_actor();}
- (BOOL)applicationShouldHandleReopen:(NSApplication *)sender hasVisibleWindows:(BOOL)visible {
    (void)sender;(void)visible;show();return NO;
}
- (BOOL)windowShouldClose:(NSWindow *)sender {
    if(!tray)[app terminate:nil];else [sender orderOut:nil];
    return NO;
}
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)m {
    (void)controller;
    if(![[m frameInfo] isMainFrame]||![[m body] isKindOfClass:[NSString class]])return;
    if([m webView]!=pages[PANEL]&&[m webView]!=pages[ACTOR])return;
    enum View which=[m webView]==pages[PANEL]?PANEL:ACTOR;
    const char *text=[[m body] UTF8String];
    if(text&&!strcmp(text,"ready"))readyViews|=1u<<which;
    message(which,text);
}
- (void)webView:(WKWebView *)view decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))reply {
    WKFrameInfo *frame=[action targetFrame];
    NSURL *url=[[action request] URL];
    enum View which=view==pages[PANEL]?PANEL:ACTOR;
    BOOL allow=NO;
    if([frame isMainFrame]&&!navigated[which]&&[url isFileURL]&&[[url path] isEqualToString:documents[which]]){
        allow=YES;navigated[which]=YES;
    }else if(frame&&![frame isMainFrame]&&which==PANEL&&[[url scheme] isEqualToString:@"about"])allow=YES;
    reply(allow?WKNavigationActionPolicyAllow:WKNavigationActionPolicyCancel);
}
- (void)webView:(WKWebView *)view runOpenPanelWithParameters:(WKOpenPanelParameters *)params
    initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> *))reply {
    (void)params;(void)frame;
    if(view!=pages[PANEL]||dialog){reply(nil);return;}
    NSOpenPanel *picker=[NSOpenPanel openPanel];
    [picker setAllowsMultipleSelection:YES];[picker setCanChooseDirectories:NO];
    dialog=YES;present(NO);
    reply([picker runModal]==NSModalResponseOK?[picker URLs]:nil);
    dialog=NO;reset_ticks();present(NO);
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)view {(void)view;fatal();}
@end

int main(void){
    @autoreleasepool{
        app=[NSApplication sharedApplication];
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        delegate=[[Desktop alloc] init];
        [app setDelegate:delegate];
        [app run];
    }
    return 0;
}
