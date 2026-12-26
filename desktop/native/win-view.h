#pragma once
#include "win-files.h"

enum { FROM_VIEW=WM_APP+1, VIEW_ERROR, TRAY_ICON, NEXT_FRAME, SHOW_PANEL };
enum { BOOT=1, LAYOUT=2 };
extern HWND actor;
void receive_packet(void);
extern wchar_t folder[PATH_CAPACITY];
bool start_views(void);
void resize_view(enum View which);
void close_views(void);
void set_visible(enum View which,bool visible);
void focus_panel(void);
