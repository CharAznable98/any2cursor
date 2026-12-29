// Runs on the AppKit main thread. Both monitors observe only mouse
// events. The local monitor returns the original NSEvent, also for menu clicks.
#ifdef A2C_CROSS
#import "appkit-abi.h"
#else
#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <CoreAudio/CoreAudio.h>
#endif
#include <dlfcn.h>
#include "mac-input.h"
#include <stdio.h>
#include <string.h>
#include <math.h>

static id globalMonitor, localMonitor;
static NSPanel *panel;
static unsigned int (*cursorVisible)(void);
static int ownsHide;
static CGDirectDisplayID displayID;

enum { CAPACITY = 512, STRIDE = 6 };
static double samples[CAPACITY * STRIDE];
static unsigned length;

static double hotX=16,hotY=16;
static unsigned keys;
static BOOL readingKeys,starting,launched;
static double level=-1,readAt;

void observe_launch(bool begin) {
    if(!is_running()||!(actor_policy()&OBSERVE_BUSY))return;
    if(begin){starting=YES;launched=NO;}else launched=YES;
}
static double outputLevel(void) {
    unsigned device=0,n=4,mute=0;
    AudioObjectPropertyAddress property={kAudioHardwarePropertyDefaultOutputDevice,kAudioObjectPropertyScopeGlobal,0};
    if(AudioObjectGetPropertyData(kAudioObjectSystemObject,&property,0,NULL,&n,&device)||!device)return -1;
    float v=0;n=4;
    property.mScope=kAudioDevicePropertyScopeOutput;
    property.mSelector=0x766d7663; // virtual main volume
    if(AudioObjectGetPropertyData(device,&property,0,NULL,&n,&v)||!isfinite(v)||v<0||v>1)return -1;
    n=4;property.mSelector=kAudioDevicePropertyMute;
    if(!AudioObjectGetPropertyData(device,&property,0,NULL,&n,&mute)&&mute)return 0;
    return v;
}
static void signalSample(unsigned kind,double value) {
    if(length>=CAPACITY)return;
    double *v=samples+STRIDE*length;
    v[0]=kind;v[1]=v[2]=v[3]=0;v[4]=value;
    v[5]=length?v[5-STRIDE]:0;
    ++length;
}
static void signals(double now){
    static unsigned generation;
    if(generation!=signal_generation()){
        generation=signal_generation();
        readingKeys=NO;level=-1;readAt=0;
    }
    const unsigned policy=actor_policy();
    if(policy&OBSERVE_BUSY){
        if(starting)signalSample(100,2);
        if(launched)signalSample(100,-1);
    }
    starting=launched=NO;
    if(policy&OBSERVE_TYPING){
        unsigned count=CGEventSourceCounterForEventType(kCGEventSourceStateCombinedSessionState,kCGEventKeyDown);
        if(readingKeys&&keys!=count)signalSample(101,1);
        keys=count;readingKeys=YES;
    }else readingKeys=NO;
    if(!(policy&OBSERVE_VOLUME)){level=-1;return;}
    if(now<readAt)return;
    double v=outputLevel();
    if(v>=0&&v!=level)signalSample(level<0?102:103,v);
    level=v;
    readAt=now+(v<0?600:80);
}
NSImage *surface_image(const uint8_t *data,int pixels,int side) {
    size_t n=(size_t)pixels;
    NSData *bytes=[NSData dataWithBytes:data length:n*n*4];
    CGDataProviderRef provider=CGDataProviderCreateWithCFData((CFDataRef)bytes);
    CGColorSpaceRef space=CGColorSpaceCreateDeviceRGB();
    CGImageRef image=provider&&space?CGImageCreate(n,n,8,32,4*n,space,
        (unsigned)kCGBitmapByteOrder32Little|(unsigned)kCGImageAlphaPremultipliedFirst,
        provider,NULL,NO,kCGRenderingIntentDefault):NULL;
    if(space)CGColorSpaceRelease(space);
    if(provider)CGDataProviderRelease(provider);
    if(!image)return nil;
    NSImage *bitmap=[[NSImage alloc] initWithCGImage:image size:NSMakeSize(side,side)];
    CGImageRelease(image);
    return bitmap;
}

static NSImage *workCursor(void) {
    const uint8_t *data=cursor_data();
    hotX=data[0];hotY=data[1];
    return surface_image(data+2,32,32);
}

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
    [panel setFrameOrigin:NSMakePoint(p.x - hotX, p.y - (32-hotY))];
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
    v[4]=0;
    if(type==22){
        double y=-[e scrollingDeltaY],x=-[e scrollingDeltaX];
        bool horizontal=x!=0&&(!y||(actor_policy()&WHEEL_X));
        v[0]=[e hasPreciseScrollingDeltas]?(horizontal?105:104):(horizontal?23:22);
        v[4]=horizontal?x:y;
        if(!v[4]){--length;return;}
    }
    v[5] = [e timestamp] * 1000;
}

void stop_input(void) {
    restore();
    if (globalMonitor) [NSEvent removeMonitor:globalMonitor];
    if (localMonitor) [NSEvent removeMonitor:localMonitor];
    globalMonitor = nil;
    localMonitor = nil;
    length = 0;
    starting=launched=readingKeys=NO;level=-1;readAt=0;
}

static BOOL change_style(char style,const char *file) {
    restore();
    if(style=='S')return YES;
    // Do not draw a second cursor if the active system role cannot be verified.
    cursorVisible=(unsigned int (*)(void))dlsym(RTLD_DEFAULT,"CGCursorIsVisible");
    if(!globalMonitor||!cursorVisible||!cursorVisible())return NO;
    hotX=hotY=16;
    NSImage *bitmap=style=='U'?workCursor():[[NSImage alloc] initWithContentsOfFile:[NSString stringWithUTF8String:file]];
    if(!bitmap)return NO;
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
    if (panel && CGDisplayHideCursor(displayID) == 0) {
        ownsHide = 1;
        syncCursor();
        if (ownsHide) {
            [panel orderFrontRegardless];
            return YES;
        }
    }
    restore();
    return NO;
}

static BOOL styled;
void start_input(char style,const char *image) {
    if(!globalMonitor){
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
    if(!globalMonitor||!localMonitor)stop_input();
    send_text(PANEL,globalMonitor?"input ready":"input limited");
    }
    styled=change_style(style,image)&&style!='S';
    send_text(PANEL,style=='S'?"pointer system":styled?"pointer styled":"pointer blocked");
}

void pump_input(double now,double top){
    syncCursor();
    if(styled&&!ownsHide){styled=NO;send_text(PANEL,"pointer blocked");}
    if(!can_tick(now))return;
    NSPoint p=[NSEvent mouseLocation];
    signals(now);
    if(skip_unchanged(now,p.x,top-p.y,length>0))return;
    static char packet[CAPACITY*180+128];
    size_t pos=(size_t)snprintf(packet,sizeof packet,"tick %.4f %.4f\n",p.x,top-p.y);
    for(unsigned i=0;i<length;i++){
        const double *v=samples+STRIDE*i;
        if(!v[0]){
            memcpy(packet+pos,"reset\n",7);pos+=6;continue;
        }
        int n=snprintf(packet+pos,sizeof packet-pos,"%d %.4f %.4f %d %.4f %.4f\n",
            (int)v[0],v[1],v[2],(int)v[3],v[4],v[5]);
        if(n<=0||(size_t)n>=sizeof packet-pos){length=0;send_text(ACTOR,"rebase");return;}
        pos+=(size_t)n;
    }
    length=0;tick_sent(now,packet);
}
