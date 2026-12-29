#define UNICODE
#include "win-view.h"
#include "win-input.h"
#include <shellapi.h>
#include <shellscalingapi.h>
#include <wtsapi32.h>
#include <mmsystem.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

HWND panel,actor;
wchar_t executable[PATH_CAPACITY];
wchar_t folder[PATH_CAPACITY];
static const wchar_t className[]=L"Any2Cursor.Main";
static HINSTANCE module;
static NOTIFYICONDATAW tray;
static bool registered,loaded,paused,styled,shown,closing;
static unsigned suspensions;
static RECT box;
static UINT taskbar;
static HANDLE timer;
static volatile LONG queued;
static bool timed;
static double deadline;
static bool saving;
enum { WATCH=3, TOGGLE=4 };

static ULONGLONG nextWatch;
void watch_context(bool on){
    if(on){nextWatch=GetTickCount64()+200;SetTimer(panel,WATCH,200,nullptr);}
    else{nextWatch=0;KillTimer(panel,WATCH);}
}
// Posted animation frames can starve low-priority WM_TIMER messages. Keep
// foreground checks responsive under load and also when rendering is paused.
static void poll_context(void){
    const ULONGLONG now=GetTickCount64();
    if(nextWatch&&now>=nextWatch){nextWatch=now+200;refresh_context();}
}
bool shortcut(bool on){
    if(!on){UnregisterHotKey(panel,TOGGLE);return true;}
    return RegisterHotKey(panel,TOGGLE,MOD_CONTROL|MOD_ALT|MOD_SHIFT|MOD_NOREPEAT,'A')!=0;
}
static bool excluded_app(DWORD pid,const char *list){
    if(!*list)return false;
    HANDLE process=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,FALSE,pid);
    if(!process)return false;
    wchar_t path[PATH_CAPACITY];
    DWORD n=PATH_CAPACITY;
    bool ok=QueryFullProcessImageNameW(process,0,path,&n)!=0;
    CloseHandle(process);
    if(!ok)return false;
    const wchar_t *leaf=wcsrchr(path,L'\\');
    leaf=leaf?leaf+1:path;
    while(*list){
        size_t length=strcspn(list,"|");
        wchar_t name[256];
        int count=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,list,(int)length,name,256);
        if(count>0&&CompareStringOrdinal(name,count,leaf,-1,TRUE)==CSTR_EQUAL)return true;
        list+=length;
        if(*list)list++;
    }
    return false;
}
static bool fullscreen(HWND window){
    if(!IsWindowVisible(window)||IsIconic(window)||window==GetShellWindow()||window==GetDesktopWindow())return false;
    wchar_t name[128]={};
    GetClassNameW(window,name,128);
    if(!wcscmp(name,L"Progman")||!wcscmp(name,L"WorkerW")||!wcscmp(name,L"Shell_TrayWnd"))return false;
    // Client area, not the outer frame of a maximized, captioned window.
    MONITORINFO monitor={};
    monitor.cbSize=sizeof monitor;
    RECT rect;
    POINT origin={};
    if(!GetMonitorInfoW(MonitorFromWindow(window,MONITOR_DEFAULTTONEAREST),&monitor)||
        !GetClientRect(window,&rect)||!ClientToScreen(window,&origin))return false;
    const RECT &screen=monitor.rcMonitor;
    return origin.x<=screen.left&&origin.y<=screen.top&&origin.x+rect.right>=screen.right&&
           origin.y+rect.bottom>=screen.bottom;
}
enum Context desktop_context(unsigned flags,const char *excluded){
    HWND front=GetForegroundWindow();
    DWORD pid=0;
    if(!front||!GetWindowThreadProcessId(front,&pid)||pid==GetCurrentProcessId())return CLEAR;
    if(excluded_app(pid,excluded))return EXCLUDED;
    if((flags&PAUSE_FULLSCREEN)&&fullscreen(front))return FULL_SCREEN;
    if(flags&AVOID_MENU){
        GUITHREADINFO info={};
        info.cbSize=sizeof info;
        if(GetGUIThreadInfo(0,&info)&&(info.flags&(GUI_INMENUMODE|GUI_POPUPMENUMODE|GUI_SYSTEMMENUMODE)))return MENU_BUSY;
        CURSORINFO cursor={};
        cursor.cbSize=sizeof cursor;
        if(GetCursorInfo(&cursor)&&cursor.hCursor==LoadCursorW(nullptr,IDC_IBEAM)&&
           (GetAsyncKeyState(VK_LBUTTON)&0x8000))return MENU_BUSY;
    }
    return (flags&AVOID_TYPING)&&recently_typing()?TYPING:CLEAR;
}


// A prop gets its own nonactivating surface. Only the draggable part under
// the pointer receives clicks. Global button events still go to the player.
static LRESULT CALLBACK prop_proc(HWND hwnd,UINT message,WPARAM wp,LPARAM lp){
    if(message==WM_MOUSEACTIVATE)return MA_NOACTIVATE;
    return DefWindowProcW(hwnd,message,wp,lp);
}
void show_prop(const PropDraw *p){
    static HWND window;
    static bool interactive;
    static POINT pos;
    static const wchar_t name[]=L"Any2Cursor.Prop";
    if(!p){
        if(window)DestroyWindow(window);
        window=nullptr;
        return;
    }
    const bool first=!window;
    if(first){
        WNDCLASSW wc={};
        wc.hInstance=module;wc.lpfnWndProc=prop_proc;wc.lpszClassName=name;
        wc.hCursor=LoadCursorW(nullptr,IDC_ARROW);
        if(!RegisterClassW(&wc)&&GetLastError()!=ERROR_CLASS_ALREADY_EXISTS)return;
        window=CreateWindowExW(WS_EX_TOPMOST|WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE|WS_EX_LAYERED,
            name,L"",WS_POPUP,0,0,0,0,nullptr,nullptr,module,nullptr);
        if(!window)return;
        interactive=true;
    }
    if(interactive!=p->interactive){
        LONG_PTR ex=GetWindowLongPtrW(window,GWL_EXSTYLE);
        interactive=p->interactive;
        SetWindowLongPtrW(window,GWL_EXSTYLE,interactive?(ex&~(LONG_PTR)WS_EX_TRANSPARENT):(ex|WS_EX_TRANSPARENT));
    }
    if(!first&&!p->changed){
        if(pos.x!=p->x||pos.y!=p->y){
            pos={p->x,p->y};
            SetWindowPos(window,HWND_TOPMOST,p->x,p->y,0,0,SWP_NOSIZE|SWP_NOACTIVATE);
        }
        return;
    }
    BITMAPINFO info={};
    info.bmiHeader.biSize=sizeof(BITMAPINFOHEADER);
    info.bmiHeader.biWidth=p->pixels;info.bmiHeader.biHeight=-p->pixels;
    info.bmiHeader.biPlanes=1;info.bmiHeader.biBitCount=32;
    void *dst=nullptr;
    HDC dc=CreateCompatibleDC(nullptr);
    HBITMAP dib=CreateDIBSection(dc,&info,DIB_RGB_COLORS,&dst,nullptr,0);
    bool ok=false;
    if(dc&&dib&&dst){
        memcpy(dst,p->data,4u*(size_t)p->pixels*(size_t)p->pixels);
        HGDIOBJ old=SelectObject(dc,dib);
        SIZE size={p->side,p->side};
        POINT origin={};
        pos={p->x,p->y};
        BLENDFUNCTION blend={AC_SRC_OVER,0,255,AC_SRC_ALPHA};
        ok=UpdateLayeredWindow(window,nullptr,&pos,&size,dc,&origin,0,&blend,ULW_ALPHA)!=0;
        SelectObject(dc,old);
    }
    if(dib)DeleteObject(dib);
    if(dc)DeleteDC(dc);
    if(!ok){DestroyWindow(window);window=nullptr;}
    else if(first)ShowWindow(window,SW_SHOWNOACTIVATE);
}


static wchar_t propLabel[160];
void menu_state(bool work,bool pause,bool style,const char *prop){
    loaded=work;paused=pause;styled=style;
    propLabel[0]=0;
    wchar_t *label=prop&&*prop?wide(prop):nullptr;
    if(label){
        for(wchar_t *c=label;*c;c++)if(*c==L'&')*c=L'＆';
        swprintf(propLabel,160,L"扔出或收起%ls",label);
        free(label);
    }
}
struct Layout {char *data;size_t n,pos;};
static BOOL CALLBACK monitor(HMONITOR screen,HDC,LPRECT rect,LPARAM arg){
    auto &out=*reinterpret_cast<Layout*>(arg);
    if(out.pos+320>=out.n)return FALSE;
    UINT x=96,y=96;
    if(FAILED(GetDpiForMonitor(screen,MDT_EFFECTIVE_DPI,&x,&y)))x=96;
    MONITORINFOEXW info={};
    info.cbSize=sizeof info;
    // Hash the device name for stable selection, without exposing its
    // display name or persistently recording geometry.
    unsigned id=2166136261u;
    if(GetMonitorInfoW(screen,&info)){
        for(const wchar_t *p=info.szDevice;*p;p++)id=(id^*p)*16777619u;
    }else{id=(unsigned)(uintptr_t)screen;info.rcWork=*rect;}
    const RECT &w=info.rcWork;
    int n=snprintf(out.data+out.pos,out.n-out.pos,
        "%s{\"id\":%u,\"x\":%ld,\"y\":%ld,\"width\":%ld,\"height\":%ld,\"scale\":%.6f,\"work\":[%ld,%ld,%ld,%ld]}",
        out.pos>1?",":"",id,rect->left,rect->top,rect->right-rect->left,rect->bottom-rect->top,x/96.0,w.left,w.top,w.right,w.bottom);
    if(n>0)out.pos+=n;
    return TRUE;
}
void displays(char *data,size_t n){
    Layout layout={data,n,1};
    data[0]='[';
    EnumDisplayMonitors(nullptr,nullptr,monitor,(LPARAM)&layout);
    strcpy(data+layout.pos,"]");
}
static bool covered(){
    if(inDialog)return true;
    if(GetForegroundWindow()!=panel||!IsWindowVisible(panel)||IsIconic(panel))return false;
    RECT p,part;
    POINT cursor;
    return GetWindowRect(panel,&p)&&(IntersectRect(&part,&p,&box)||
        (GetCursorPos(&cursor)&&PtInRect(&p,cursor)));
}
static void render(bool changed){
    if(!actor)return;
    const bool blocked=is_running()&&covered();
    actor_covered(blocked);
    bool visible=is_running()&&box.right>box.left&&!blocked;
    if(!visible){
        if(shown)ShowWindow(actor,SW_HIDE);
    }else if(!shown||changed){
        SetWindowPos(actor,HWND_TOPMOST,box.left,box.top,box.right-box.left,box.bottom-box.top,
            SWP_NOACTIVATE|SWP_NOOWNERZORDER|SWP_SHOWWINDOW|SWP_NOSENDCHANGING);
        overlay_moved();
    }
    shown=visible;
}
void move_actor(int x,int y,int w,int h){
    box={x,y,x+w,y+h};render(true);
}
static void WINAPI next_frame(void*,BOOLEAN){
    if(!InterlockedExchange(&queued,1)&&!PostMessageW(panel,NEXT_FRAME,0,0))
        InterlockedExchange(&queued,0);
}
// Round against a monotonic deadline at the selected rate. The periodic interval
// also wakes the pump after a delayed message or an OS modal loop.
static void schedule_frame(void){
    if(!timer||saving)return;
    const double now=frame_time_ms(),period=1000.0/actor_hz();
    if(now-deadline>=period||deadline>now+period)deadline=now;
    deadline+=period;
    const double delay=deadline-now;
    ChangeTimerQueueTimer(nullptr,timer,(DWORD)(delay<1?1:delay+0.5),32);
}
void run_actor(char style){
    start_input(style);
    if(timer)return;
    deadline=0;saving=false;
    timed=timeBeginPeriod(1)==TIMERR_NOERROR;
    if(!CreateTimerQueueTimer(&timer,nullptr,next_frame,nullptr,0,32,WT_EXECUTEDEFAULT))actor_failed();
}
void idle_mode(bool idle){
    if(!timer)return;
    saving=idle;deadline=0;
    if(idle&&timed){timeEndPeriod(1);timed=false;}
    if(!idle&&!timed)timed=timeBeginPeriod(1)==TIMERR_NOERROR;
    if(idle)ChangeTimerQueueTimer(nullptr,timer,32,32);
    else schedule_frame();
}
void stop_actor(void){
    if(timer){DeleteTimerQueueTimer(nullptr,timer,INVALID_HANDLE_VALUE);timer=nullptr;}
    if(timed){timeEndPeriod(1);timed=false;}
    InterlockedExchange(&queued,0);
    SetRectEmpty(&box);render(false);
    stop_input();
}
static void show(){
    SetTimer(panel,POLL,16,nullptr);
    ShowWindow(panel,IsIconic(panel)?SW_RESTORE:SW_SHOW);
    SetForegroundWindow(panel);poll_panel();
}
static void hide(){
    if(!registered){PostMessageW(panel,WM_CLOSE,1,0);return;}
    ShowWindow(panel,SW_HIDE);SetTimer(panel,POLL,250,nullptr);
}
static int dip(HWND win,int value){return MulDiv(value,(int)GetDpiForWindow(win),96);}
static void place(bool large){
    MONITORINFO info={};
    info.cbSize=sizeof info;
    if(!GetMonitorInfoW(MonitorFromWindow(panel,MONITOR_DEFAULTTONEAREST),&info))return;
    RECT work=info.rcWork;
    int w=work.right-work.left,h=work.bottom-work.top;
    RECT rect={0,0,dip(panel,large?1220:968),dip(panel,large?900:704)};
    AdjustWindowRectExForDpi(&rect,WS_OVERLAPPEDWINDOW,FALSE,0,GetDpiForWindow(panel));
    int width=rect.right-rect.left,height=rect.bottom-rect.top;
    if(width>w)width=w;
    if(height>h)height=h;
    SetWindowPos(panel,nullptr,work.left+(w-width)/2,work.top+(h-height)/2,width,height,SWP_NOZORDER|SWP_NOACTIVATE);
}
void quit_app(void){PostMessageW(panel,WM_CLOSE,1,0);}
static void menu(){
    HMENU items=CreatePopupMenu();
    UINT enabled=loaded?MF_STRING:MF_STRING|MF_GRAYED;
    AppendMenuW(items,MF_STRING,1,L"打开控制面板");
    AppendMenuW(items,enabled,2,L"互动预览…");
    if(loaded&&*propLabel)AppendMenuW(items,paused?MF_GRAYED:MF_STRING,7,propLabel);
    AppendMenuW(items,MF_SEPARATOR,0,nullptr);
    AppendMenuW(items,enabled,3,paused?L"继续显示角色":L"暂停桌面角色");
    AppendMenuW(items,loaded&&styled?MF_STRING:MF_GRAYED,4,L"恢复系统光标");
    AppendMenuW(items,MF_SEPARATOR,0,nullptr);
    AppendMenuW(items,MF_STRING,6,L"软件许可…");
    AppendMenuW(items,MF_STRING,5,L"退出 Any2Cursor");
    POINT p;GetCursorPos(&p);
    SetForegroundWindow(panel);
    int choice=TrackPopupMenu(items,TPM_RETURNCMD|TPM_RIGHTBUTTON,p.x,p.y,0,panel,nullptr);
    DestroyMenu(items);PostMessageW(panel,WM_NULL,0,0);
    if(choice==1||choice==2)show();
    if(choice==2)send_text(PANEL,"tray guide");
    if(choice==3)send_text(PANEL,"tray pause");
    if(choice==4)send_text(PANEL,"tray restore");
    if(choice==5)a2c_message("tray quit");
    if(choice==6)show_licenses();
    if(choice==7)send_text(PANEL,"tray prop");
    dispatch();
}
static void dispose(){
    if(closing)return;
    closing=true;
    KillTimer(panel,POLL);stop_core();
    WTSUnRegisterSessionNotification(panel);
    if(registered)Shell_NotifyIconW(NIM_DELETE,&tray);
    if(actor)DestroyWindow(actor);
    PostQuitMessage(0);
}
static void fault(){
    if(closing)return;
    MessageBoxW(panel,L"无法启动。请检查应用数据目录的读写权限。",L"Any2Cursor",MB_ICONERROR|MB_OK);
    dispose();
}
static void suspend(unsigned bit,bool on){
    if(on)suspensions|=bit;else suspensions&=~bit;
    suspend_actor(suspensions!=0);
}
static LRESULT CALLBACK panel_proc(HWND hwnd,UINT msg,WPARAM wp,LPARAM lp){
    if(!closing&&panel_message(hwnd,msg,wp,lp))return 1;
    if(taskbar&&msg==taskbar){
        registered=Shell_NotifyIconW(NIM_ADD,&tray);
        if(!registered)show();
        return 0;
    }
    switch(msg){
        case WM_CLOSE:if(wp)dispose();else if(registered)hide();else{a2c_message("tray quit");dispatch();}return 0;
        case WM_QUERYENDSESSION:shutdown_actor();return TRUE;
        case WM_ENDSESSION:if(wp)dispose();return 0;
        case SHOW_PANEL:show();return 0;
        case TRAY_ICON:
            if(lp==WM_LBUTTONUP)show();
            if(lp==WM_RBUTTONUP||lp==WM_CONTEXTMENU)menu();
            return 0;
        case WM_GETMINMAXINFO:{
            auto *m=reinterpret_cast<MINMAXINFO*>(lp);
            // Use the same minimum client area as AppKit at each display DPI.
            RECT frame={0,0,dip(hwnd,812),dip(hwnd,580)};
            AdjustWindowRectExForDpi(&frame,WS_OVERLAPPEDWINDOW,FALSE,0,GetDpiForWindow(hwnd));
            m->ptMinTrackSize={frame.right-frame.left,frame.bottom-frame.top};return 0;
        }
        case WM_SIZE:
            if(wp!=SIZE_MINIMIZED)if(panel)poll_panel();
            break;
        case WM_MOVE:if(panel)render(false);break;
        case WM_DPICHANGED:{
            auto r=reinterpret_cast<RECT*>(lp);
            SetWindowPos(hwnd,nullptr,r->left,r->top,r->right-r->left,r->bottom-r->top,SWP_NOZORDER|SWP_NOACTIVATE);
            SetTimer(hwnd,LAYOUT,150,nullptr);return 0;
        }
        case WM_DISPLAYCHANGE:case WM_SETTINGCHANGE:SetTimer(hwnd,LAYOUT,150,nullptr);break;
        case WM_TIMER:
            if(wp==WATCH){poll_context();return 0;}
            if(wp==POLL){poll_panel();return 0;}
            KillTimer(hwnd,wp);if(wp==LAYOUT)display_changed();
            return 0;
        case WM_HOTKEY:if(wp==TOGGLE)shortcut_pressed();return 0;
        case WM_WTSSESSION_CHANGE:
            if(wp==WTS_SESSION_LOCK||wp==WTS_SESSION_UNLOCK)suspend(1,wp==WTS_SESSION_LOCK);
            if(wp==WTS_CONSOLE_DISCONNECT||wp==WTS_CONSOLE_CONNECT)suspend(2,wp==WTS_CONSOLE_DISCONNECT);
            break;
        case WM_POWERBROADCAST:
            if(wp==PBT_APMSUSPEND)suspend(4,true);
            if(wp==PBT_APMRESUMEAUTOMATIC||wp==PBT_APMRESUMESUSPEND)suspend(4,false);
            return TRUE;
        case NEXT_FRAME:
            InterlockedExchange(&queued,0);
            poll_context();
            if(is_running()){schedule_frame();render(false);pump_input();dispatch();}
            return 0;
    }
    return DefWindowProcW(hwnd,msg,wp,lp);
}
static LRESULT CALLBACK actor_proc(HWND hwnd,UINT msg,WPARAM wp,LPARAM lp){
    if(msg==WM_NCHITTEST)return HTTRANSPARENT;
    if(msg==WM_MOUSEACTIVATE)return MA_NOACTIVATE;
    if(msg==WM_ERASEBKGND)return TRUE;
    return DefWindowProcW(hwnd,msg,wp,lp);
}
static bool create(){
    DWORD n=GetModuleFileNameW(nullptr,executable,PATH_CAPACITY);
    if(!n||n>=PATH_CAPACITY||!init_data())return false;
    wcscpy(folder,executable);
    auto slash=wcsrchr(folder,L'\\');
    if(!slash)return false;
    *slash=0;
    WNDCLASSW wc={};
    wc.hInstance=module;wc.hIcon=LoadIconW(module,MAKEINTRESOURCEW(1));
    wc.lpszClassName=className;wc.lpfnWndProc=panel_proc;
    wc.hCursor=LoadCursorW(nullptr,IDC_ARROW);wc.hbrBackground=(HBRUSH)(COLOR_WINDOW+1);
    if(!RegisterClassW(&wc))return false;
    wc.lpszClassName=L"Any2Cursor.Actor";wc.lpfnWndProc=actor_proc;wc.hbrBackground=nullptr;
    if(!RegisterClassW(&wc))return false;
    panel=CreateWindowExW(0,className,L"Any2Cursor",WS_OVERLAPPEDWINDOW,CW_USEDEFAULT,CW_USEDEFAULT,980,750,
        nullptr,nullptr,module,nullptr);
    if(!panel)return false;
    place(false);
    actor=CreateWindowExW(WS_EX_TOPMOST|WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE|WS_EX_NOREDIRECTIONBITMAP|
        WS_EX_TRANSPARENT|WS_EX_LAYERED,wc.lpszClassName,L"Any2Cursor",WS_POPUP,0,0,158,158,nullptr,nullptr,module,nullptr);
    if(!actor||!SetLayeredWindowAttributes(actor,0,255,LWA_ALPHA))return false;
    taskbar=RegisterWindowMessageW(L"TaskbarCreated");
    tray.cbSize=sizeof tray;tray.hWnd=panel;tray.uID=1;tray.uFlags=NIF_ICON|NIF_MESSAGE|NIF_TIP;
    tray.uCallbackMessage=TRAY_ICON;tray.hIcon=wc.hIcon;wcscpy(tray.szTip,L"Any2Cursor");
    registered=Shell_NotifyIconW(NIM_ADD,&tray);
    WTSRegisterSessionNotification(panel,NOTIFY_FOR_THIS_SESSION);
    DragAcceptFiles(panel,TRUE);
    char *dir=utf8(works);
    bool ok=dir&&start_core(dir,frame_time_ms());
    free(dir);if(!ok)return false;
    show();return true;
}
int WINAPI WinMain(HINSTANCE instance,HINSTANCE,LPSTR args,int){
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32|LOAD_LIBRARY_SEARCH_APPLICATION_DIR);
    // Start the independent watchdog before the singleton and any UI state.
    if(!strcmp(args,"--mouse-worker"))return run_mouse_worker();
    if(!strcmp(args,"--restore"))return SystemParametersInfoW(SPI_SETCURSORS,0,nullptr,0)?0:1;
    HANDLE mutex=CreateMutexW(nullptr,FALSE,L"Local\\Any2Cursor.Desktop");
    if(mutex&&GetLastError()==ERROR_ALREADY_EXISTS){
        HWND other=FindWindowW(className,nullptr);
        if(other)PostMessageW(other,SHOW_PANEL,0,0);
        return 0;
    }
    if(FAILED(OleInitialize(nullptr)))return 1;
    ULONG_PTR graphics;
    if(!open_graphics(&graphics)){OleUninitialize();return 1;}
    module=instance;
    if(!create())fault();
    MSG msg;
    while(GetMessageW(&msg,nullptr,0,0)>0){TranslateMessage(&msg);DispatchMessageW(&msg);}
    close_graphics(graphics);
    OleUninitialize();
    if(mutex)CloseHandle(mutex);
    return 0;
}
