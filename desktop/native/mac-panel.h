#pragma once
#ifdef A2C_CROSS
#import "appkit-abi.h"
#else
#import <AppKit/AppKit.h>
#include "appkit-text.h"
#import <CoreGraphics/CoreGraphics.h>
#endif
#include "shell.h"

extern NSWindow *panel;
extern NSPanel *actor;
extern NSView *actorView;
extern BOOL dialog;
void set_dialog(BOOL open);
void init_panel(void);
void poll_panel(void);
double panel_time(void);
