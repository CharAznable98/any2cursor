#ifdef A2C_CROSS
#import "appkit-abi.h"
#else
#import <AppKit/AppKit.h>
#import <Carbon/Carbon.h>
#import <ServiceManagement/ServiceManagement.h>
#endif
#include "mac-panel.h"
#include "mac-input.h"
#include <stdio.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

@interface Desktop : NSObject <NSApplicationDelegate,NSWindowDelegate>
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
NSWindow *panel;
NSPanel *actor;
NSView *actorView;
static NSString *resources;
static NSTimer *timer,*watch;
static NSStatusItem *tray;
static NSMenuItem *guideItem,*pauseItem,*restoreItem,*propItem;
static NSRect box;
static double top;
BOOL dialog;
static BOOL shown,closing;
static unsigned suspensions;
static EventHotKeyRef toggle;
static EventHandlerRef toggleHandler;

enum LoginState login_item(int change){
    SMAppService *service=[SMAppService mainAppService];
    if(!service)return LOGIN_BLOCKED;
    if(change==1&&[service status]!=SMAppServiceStatusEnabled&&![service registerAndReturnError:NULL]&&
        [service status]!=SMAppServiceStatusRequiresApproval)return LOGIN_BLOCKED;
    if(!change&&[service status]!=SMAppServiceStatusNotRegistered&&![service unregisterAndReturnError:NULL])
        return LOGIN_BLOCKED;
    switch([service status]){
        case SMAppServiceStatusEnabled:return LOGIN_ON;
        case SMAppServiceStatusNotRegistered:return LOGIN_OFF;
        case SMAppServiceStatusRequiresApproval:return LOGIN_APPROVAL;
        default:return LOGIN_BLOCKED;
    }
}
void watch_context(bool on){
    [watch invalidate];watch=nil;
    if(on)watch=[NSTimer scheduledTimerWithTimeInterval:.2 target:delegate selector:@selector(watch:) userInfo:nil repeats:YES];
}
static OSStatus pressed(EventHandlerCallRef call,EventRef event,void *unused){
    (void)call;(void)unused;
    EventHotKeyID id={0,0};
    if(GetEventParameter(event,kEventParamDirectObject,typeEventHotKeyID,NULL,sizeof id,NULL,&id)||
       id.signature!=0x41324352||id.id!=1)return eventNotHandledErr;
    shortcut_pressed();return 0;
}
bool shortcut(bool on){
    if(!on){
        if(toggle)UnregisterEventHotKey(toggle);
        if(toggleHandler)RemoveEventHandler(toggleHandler);
        toggle=NULL;toggleHandler=NULL;return true;
    }
    EventTypeSpec type={kEventClassKeyboard,kEventHotKeyPressed};
    EventHotKeyID key={0x41324352,1};
    EventTargetRef target=GetApplicationEventTarget();
    if(InstallEventHandler(target,pressed,1,&type,NULL,&toggleHandler)||
       RegisterEventHotKey(kVK_ANSI_A,controlKey|optionKey|shiftKey,key,target,0,&toggle)){
        shortcut(false);return false;
    }
    return true;
}

// Quartz window metadata is available without recording the screen. Inspect
// only PID, layer and bounds. Ignore window titles and desktop elements.
static enum Context window_context(int pid,unsigned flags){
    static int previous;
    static unsigned checks;
    static enum Context cached;
    static double until;
    const double now=CFAbsoluteTimeGetCurrent();
    if(pid==previous&&checks==flags&&now<until&&until-now<.5)return cached;
    previous=pid;checks=flags;
    until=now+.38;
    NSArray *windows=[(NSArray *)CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly|
        kCGWindowListExcludeDesktopElements,kCGNullWindowID) autorelease];
    NSArray *screens=[NSScreen screens];
    bool menu=false;
    for(NSUInteger i=0;i<[windows count];i++){
        NSDictionary *window=[windows objectAtIndex:i];
        if([[window objectForKey:(NSString *)kCGWindowOwnerPID] intValue]!=pid)continue;
        int layer=[[window objectForKey:(NSString *)kCGWindowLayer] intValue];
        if((flags&AVOID_MENU)&&layer==101)menu=true;
        if(layer||!(flags&PAUSE_FULLSCREEN))continue;
        NSDictionary *box=[window objectForKey:(NSString *)kCGWindowBounds];
        double x=[[box objectForKey:@"X"] doubleValue],y=[[box objectForKey:@"Y"] doubleValue];
        double w=[[box objectForKey:@"Width"] doubleValue],h=[[box objectForKey:@"Height"] doubleValue];
        for(NSUInteger j=0;j<[screens count];j++){
            NSRect f=[[screens objectAtIndex:j] frame];
            if(x<=f.origin.x&&y<=top-f.origin.y-f.size.height&&x+w>=f.origin.x+f.size.width&&y+h>=top-f.origin.y)
                return cached=FULL_SCREEN;
        }
        // Only the foremost regular window counts, never one behind it.
        break;
    }
    if(menu)until=now;
    return cached=menu?MENU_BUSY:CLEAR;
}
enum Context desktop_context(unsigned flags,const char *excluded){
    NSRunningApplication *front=[[NSWorkspace sharedWorkspace] frontmostApplication];
    int pid=[front processIdentifier];
    if(pid<=0||pid==getpid())return CLEAR;
    if(*excluded){
        NSArray *names=[[NSString stringWithUTF8String:excluded] componentsSeparatedByString:@"|"];
        for(NSUInteger i=0;i<[names count];i++){
            NSString *name=[names objectAtIndex:i];
            if(([front bundleIdentifier]&&![name caseInsensitiveCompare:[front bundleIdentifier]])||
               ([front localizedName]&&![name caseInsensitiveCompare:[front localizedName]]))return EXCLUDED;
        }
    }
    if(flags&(PAUSE_FULLSCREEN|AVOID_MENU)){
        enum Context current=window_context(pid,flags);
        if(current!=CLEAR)return current;
    }
    if(flags&AVOID_MENU){
        NSPoint p=[NSEvent mouseLocation];
        NSArray *screens=[NSScreen screens];
        for(NSUInteger i=0;i<[screens count];i++){
            NSRect rect=[[screens objectAtIndex:i] frame];
            const double edge=rect.origin.y+rect.size.height;
            if(p.x>=rect.origin.x&&p.x<rect.origin.x+rect.size.width&&p.y<=edge&&
               p.y>edge-[[NSStatusBar systemStatusBar] thickness])return MENU_BUSY;
        }
        if(([NSEvent pressedMouseButtons]&1)&&[[NSCursor currentSystemCursor] isEqual:[NSCursor IBeamCursor]])return MENU_BUSY;
    }
    if(flags&AVOID_TYPING){
        // No keyboard monitor. The system reports elapsed times only.
        double age=CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateCombinedSessionState,kCGEventKeyDown);
        if(age>=0&&age<1.0&&age<CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateCombinedSessionState,kCGEventMouseMoved)
           &&age<CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateCombinedSessionState,kCGEventLeftMouseDown)
           &&![NSEvent pressedMouseButtons])return TYPING;
    }
    return CLEAR;
}

void displays(char *out,size_t capacity){
    NSArray *screens=[NSScreen screens];
    size_t pos=1;
    out[0]='[';
    for(NSUInteger i=0;i<[screens count]&&pos+320<capacity;i++){
        NSScreen *screen=[screens objectAtIndex:i];
        NSRect f=[screen frame],w=[screen visibleFrame];
        if(!i)top=f.origin.y+f.size.height;
        NSUInteger key=[[[screen deviceDescription] objectForKey:@"NSScreenNumber"] unsignedIntegerValue];
        int n=snprintf(out+pos,capacity-pos,
            "%s{\"id\":%lu,\"x\":%.0f,\"y\":%.0f,\"width\":%.0f,\"height\":%.0f,\"scale\":1,\"work\":[%.0f,%.0f,%.0f,%.0f]}",
            i?",":"",(unsigned long)key,f.origin.x,top-f.origin.y-f.size.height,f.size.width,f.size.height,
            w.origin.x,top-w.origin.y-w.size.height,w.origin.x+w.size.width,top-w.origin.y);
        if(n>0)pos+=(size_t)n;
    }
    strcpy(out+pos,"]");
}
static void present(BOOL changed){
    BOOL blocked=dialog;
    if(is_running()&&[panel isKeyWindow]&&[panel isVisible]&&![panel isMiniaturized]){
        NSRect p=[panel frame];
        NSPoint cursor=[NSEvent mouseLocation];
        if((p.origin.x<box.origin.x+box.size.width&&box.origin.x<p.origin.x+p.size.width&&
            p.origin.y<box.origin.y+box.size.height&&box.origin.y<p.origin.y+p.size.height)||
           (cursor.x>=p.origin.x&&cursor.x<p.origin.x+p.size.width&&
            cursor.y>=p.origin.y&&cursor.y<p.origin.y+p.size.height))blocked=YES;
    }
    actor_covered(blocked);
    BOOL visible=is_running()&&box.size.width>0&&!blocked;
    if(visible){
        if(changed||!shown)[actor setFrame:box display:NO];
        if(!shown)[actor orderFrontRegardless];
    }else if(shown)[actor orderOut:nil];
    shown=visible;
}
void set_dialog(BOOL open){
    dialog=open;
    present(NO);
}
unsigned physical_side(unsigned side){
    double scale=[actor backingScaleFactor];
    return (unsigned)(side*(scale>0?scale:1)+0.5);
}
void move_actor(int x,int y,int w,int h){
    box=NSMakeRect(x,top-y-h,w,h);present(YES);
}
void run_actor(char style){
    NSString *icon=[resources stringByAppendingPathComponent:style=='A'?@"images/amber.png":@"images/crosshair.png"];
    start_input(style,[icon fileSystemRepresentation]);
    if(!timer)timer=[NSTimer scheduledTimerWithTimeInterval:1.0/actor_hz() target:delegate selector:@selector(frame:) userInfo:nil repeats:YES];
}
void stop_actor(void){
    [timer invalidate];timer=nil;
    stop_input();box.size.width=0;present(NO);
}
void idle_mode(bool idle){
    if(!timer)return;
    [timer invalidate];
    timer=[NSTimer scheduledTimerWithTimeInterval:idle?1.0/30:1.0/actor_hz() target:delegate selector:@selector(frame:) userInfo:nil repeats:YES];
}
static void show(void){
    [app activateIgnoringOtherApps:YES];
    if([panel isMiniaturized])[panel deminiaturize:nil];
    [panel makeKeyAndOrderFront:nil];poll_panel();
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
void quit_app(void){[app terminate:nil];}

void show_prop(const struct PropDraw *p){
    static NSPanel *win;
    static NSImageView *view;
    static int left,upper;
    if(!p){
        if(win){
            [win orderOut:nil];[win close];[win release];[view release];
            view=nil;win=nil;
        }
        return;
    }
    NSRect frame=NSMakeRect(p->x,top-p->y-p->side,p->side,p->side);
    BOOL first=!win;
    if(first){
        win=[[Overlay alloc] initWithContentRect:frame styleMask:NSWindowStyleMaskNonactivatingPanel
            backing:NSBackingStoreBuffered defer:NO];
        if(!win)return;
        [win setReleasedWhenClosed:NO];[win setHidesOnDeactivate:NO];[win setCanHide:NO];
        [win setHasShadow:NO];[win setOpaque:NO];[win setBackgroundColor:[NSColor clearColor]];
        [win setLevel:27];
        [win setCollectionBehavior:NSWindowCollectionBehaviorCanJoinAllSpaces|NSWindowCollectionBehaviorStationary|
            NSWindowCollectionBehaviorIgnoresCycle|NSWindowCollectionBehaviorFullScreenAuxiliary];
        view=[[NSImageView alloc] initWithFrame:NSMakeRect(0,0,p->side,p->side)];
        [win setContentView:view];
    }
    if(first||p->changed){
        NSImage *img=surface_image(p->data,p->pixels,p->side);
        [view setImage:img];[img release];
    }
    if(first||p->x!=left||p->y!=upper||p->changed){
        [win setFrame:frame display:NO];
        left=p->x;upper=p->y;
    }
    [win setIgnoresMouseEvents:!p->interactive];
    if(first)[win orderFrontRegardless];
}


void menu_state(bool loaded,bool paused,bool styled,const char *prop){
    [propItem setHidden:!loaded||!prop||!*prop];
    [propItem setEnabled:loaded&&!paused];
    if(prop&&*prop)[propItem setTitle:[@"扔出或收起" stringByAppendingString:[NSString stringWithUTF8String:prop]]];
    [guideItem setEnabled:loaded];[pauseItem setEnabled:loaded];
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
    NSImage *icon=[[NSImage alloc] initWithContentsOfFile:[resources stringByAppendingPathComponent:@"images/trayTemplate@2x.png"]];
    [icon setTemplate:YES];[icon setSize:NSMakeSize(18,18)];
    [[tray button] setImage:icon];[icon release];
    NSMenu *menu=[[NSMenu alloc] initWithTitle:@"Any2Cursor"];
    [menu setAutoenablesItems:NO];
    item(menu,@"打开控制面板",@selector(open:));
    guideItem=item(menu,@"互动预览…",@selector(guide:));
    propItem=item(menu,@"桌面道具",@selector(prop:));
    [menu addItem:[NSMenuItem separatorItem]];
    pauseItem=item(menu,@"暂停桌面角色",@selector(pause:));
    restoreItem=item(menu,@"恢复系统光标",@selector(restore:));
    [menu addItem:[NSMenuItem separatorItem]];
    [menu addItemWithTitle:@"退出 Any2Cursor" action:@selector(terminate:) keyEquivalent:@"q"];
    menu_state(false,false,false,NULL);
    [tray setMenu:menu];
    [menu release];[standard release];[edit release];[bar release];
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
    [alert setInformativeText:@"请确认 Any2Cursor 有权在本机保存作品。"];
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
    resources=[[[NSBundle mainBundle] resourcePath] retain];
    menus();
    panel=[[NSWindow alloc] initWithContentRect:NSMakeRect(0,0,968,704)
        styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable|NSWindowStyleMaskMiniaturizable|NSWindowStyleMaskResizable
        backing:NSBackingStoreBuffered defer:NO];
    [panel setDelegate:self];[panel setTitle:@"Any2Cursor"];[panel setReleasedWhenClosed:NO];
    [panel setContentMinSize:NSMakeSize(812,580)];place_panel(968,704);
    actor=[[Overlay alloc] initWithContentRect:NSMakeRect(0,0,158,158)
        styleMask:NSWindowStyleMaskNonactivatingPanel backing:NSBackingStoreBuffered defer:NO];
    [actor setIgnoresMouseEvents:YES];[actor setReleasedWhenClosed:NO];[actor setHidesOnDeactivate:NO];
    [actor setHasShadow:NO];[actor setOpaque:NO];[actor setCanHide:NO];[actor setLevel:26];
    [actor setBackgroundColor:[NSColor clearColor]];
    [actor setCollectionBehavior:NSWindowCollectionBehaviorCanJoinAllSpaces|NSWindowCollectionBehaviorStationary|
        NSWindowCollectionBehaviorIgnoresCycle|NSWindowCollectionBehaviorFullScreenAuxiliary];
    actorView=[[NSView alloc] initWithFrame:NSMakeRect(0,0,158,158)];
    [actor setContentView:actorView];
    init_panel();
    NSString *works=[base stringByAppendingPathComponent:@"works"];
    if(!start_core([works fileSystemRepresentation],panel_time())){
        fatal();return;
    }
    NSNotificationCenter *center=[[NSWorkspace sharedWorkspace] notificationCenter];
    [center addObserver:self selector:@selector(willLaunch:) name:NSWorkspaceWillLaunchApplicationNotification object:nil];
    [center addObserver:self selector:@selector(didLaunch:) name:NSWorkspaceDidLaunchApplicationNotification object:nil];
    [center addObserver:self selector:@selector(sleep:) name:@"NSWorkspaceWillSleepNotification" object:nil];
    [center addObserver:self selector:@selector(wake:) name:@"NSWorkspaceDidWakeNotification" object:nil];
    [center addObserver:self selector:@selector(resign:) name:@"NSWorkspaceSessionDidResignActiveNotification" object:nil];
    [center addObserver:self selector:@selector(active:) name:@"NSWorkspaceSessionDidBecomeActiveNotification" object:nil];
    center=[NSDistributedNotificationCenter defaultCenter];
    [center addObserver:self selector:@selector(lock:) name:@"com.apple.screenIsLocked" object:nil];
    [center addObserver:self selector:@selector(unlock:) name:@"com.apple.screenIsUnlocked" object:nil];
    [NSTimer scheduledTimerWithTimeInterval:1.0/60 target:self selector:@selector(poll:) userInfo:nil repeats:YES];
    show();
}
- (void)poll:(NSTimer *)sender {
    static BOOL slow=NO;
    BOOL hidden=![panel isVisible]||[panel isMiniaturized];
    if(hidden!=slow){
        slow=hidden;
        [sender invalidate];
        [NSTimer scheduledTimerWithTimeInterval:slow?0.25:1.0/60 target:self selector:@selector(poll:) userInfo:nil repeats:YES];
    }
    poll_panel();
}
- (void)watch:(id)sender {(void)sender;refresh_context();}
- (void)open:(id)sender {(void)sender;show();}
- (void)prop:(id)sender {(void)sender;send_text(PANEL,"tray prop");dispatch();}
- (void)guide:(id)sender {(void)sender;show();send_text(PANEL,"tray guide");dispatch();}
- (void)pause:(id)sender {(void)sender;send_text(PANEL,"tray pause");dispatch();}
- (void)restore:(id)sender {(void)sender;send_text(PANEL,"tray restore");dispatch();}
- (void)willLaunch:(id)notice {(void)notice;observe_launch(true);}
- (void)didLaunch:(id)notice {(void)notice;observe_launch(false);}
- (void)sleep:(id)notice {(void)notice;sleep_flag(1,YES);}
- (void)wake:(id)notice {(void)notice;sleep_flag(1,NO);}
- (void)resign:(id)notice {(void)notice;sleep_flag(2,YES);}
- (void)active:(id)notice {(void)notice;sleep_flag(2,NO);}
- (void)lock:(id)notice {(void)notice;sleep_flag(4,YES);}
- (void)unlock:(id)notice {(void)notice;sleep_flag(4,NO);}
- (void)frame:(id)sender {
    (void)sender;
    present(NO);
    pump_input(panel_time(),top);dispatch();
}
- (void)applicationDidChangeScreenParameters:(NSNotification *)n {(void)n;display_changed();}
- (void)applicationWillTerminate:(NSNotification *)n {(void)n;closing=YES;stop_core();}
- (BOOL)applicationShouldHandleReopen:(NSApplication *)sender hasVisibleWindows:(BOOL)visible {
    (void)sender;(void)visible;show();return NO;
}
- (BOOL)windowShouldClose:(NSWindow *)sender {
    if(!tray)[app terminate:nil];else [sender orderOut:nil];
    return NO;
}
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
