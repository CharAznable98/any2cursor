#pragma once
#include "win-files.h"
#include "win-clock.h"
#include <shellapi.h>

enum { TRAY_ICON=WM_APP+1, NEXT_FRAME, SHOW_PANEL };
enum { POLL=1, LAYOUT=2 };
extern HWND actor;
char *utf8(const wchar_t *w);
wchar_t *wide(const char *s);
bool open_graphics(ULONG_PTR *token);
void close_graphics(ULONG_PTR token);
void paint_panel(void);
void poll_panel(void);
bool panel_message(HWND window,UINT msg,WPARAM wp,LPARAM lp);
void drop_files(HDROP drop);

const wchar_t *panel_font(void);
