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
wchar_t folder[PATH_CAPACITY];
static const wchar_t className[]=L"Any2Cursor.Main";
static HINSTANCE module;
static NOTIFYICONDATAW tray;
static bool registered,loaded,paused,styled,shown,editing,closing,busy;
static unsigned suspensions;
static RECT oldPanel,box;
static UINT taskbar;
static HANDLE timer;
static volatile LONG queued;
static bool timed;

const char *platform_name(void){return "win32";}
bool has_tray(void){return registered;}
void menu_state(bool work,bool pause,bool style){loaded=work;paused=pause;styled=style;}
struct Layout {char *data;size_t n,pos;};
static BOOL CALLBACK monitor(HMONITOR screen,HDC,LPRECT rect,LPARAM arg){
    auto &out=*reinterpret_cast<Layout*>(arg);
    if(out.pos+192>=out.n)return FALSE;
    UINT x=96,y=96;
    if(FAILED(GetDpiForMonitor(screen,MDT_EFFECTIVE_DPI,&x,&y)))x=96;
    MONITORINFOEXW info={};
    info.cbSize=sizeof info;
    // Hash the device name for stable selection, without exposing its
    // identifying text to the browser or persistently recording geometry.
    unsigned id=2166136261u;
    if(GetMonitorInfoW(screen,&info)){
        for(const wchar_t *p=info.szDevice;*p;p++)id=(id^*p)*16777619u;
    }else id=(unsigned)(uintptr_t)screen;
    int n=snprintf(out.data+out.pos,out.n-out.pos,
        "%s{\"id\":%u,\"x\":%ld,\"y\":%ld,\"width\":%ld,\"height\":%ld,\"scale\":%.6f}",
        out.pos>1?",":"",id,rect->left,rect->top,rect->right-rect->left,rect->bottom-rect->top,x/96.0);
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
    return GetWindowRect(panel,&p)&&IntersectRect(&part,&p,&box);
}
static void render(bool changed){
    if(!actor)return;
    bool visible=is_running()&&box.right>box.left&&!covered();
    if(!visible){
        if(shown)ShowWindow(actor,SW_HIDE);
    }else if(!shown||changed){
        SetWindowPos(actor,HWND_TOPMOST,box.left,box.top,box.right-box.left,box.bottom-box.top,
            SWP_NOACTIVATE|SWP_NOOWNERZORDER|SWP_SHOWWINDOW|SWP_NOSENDCHANGING);
    }
    shown=visible;
}
void move_actor(int x,int y,int w,int h){
    box={x,y,x+w,y+h};render(true);
}
static void WINAPI next_frame(void*,BOOLEAN){
    if(!InterlockedExchange(&queued,1))PostMessageW(panel,NEXT_FRAME,0,0);
}
void run_actor(char style){
    start_input(style);
    if(timer)return;
    timed=timeBeginPeriod(1)==TIMERR_NOERROR;
    if(!CreateTimerQueueTimer(&timer,nullptr,next_frame,nullptr,0,16,WT_EXECUTEDEFAULT))actor_failed();
}
void stop_actor(void){
    if(timer){DeleteTimerQueueTimer(nullptr,timer,INVALID_HANDLE_VALUE);timer=nullptr;}
    if(timed){timeEndPeriod(1);timed=false;}
    InterlockedExchange(&queued,0);
    SetRectEmpty(&box);render(false);
    stop_input();
}
static void show(){
    set_visible(PANEL,true);
    ShowWindow(panel,IsIconic(panel)?SW_RESTORE:SW_SHOW);
    SetForegroundWindow(panel);focus_panel();
}
static void hide(){
    if(!registered){PostMessageW(panel,WM_CLOSE,1,0);return;}
    ShowWindow(panel,SW_HIDE);set_visible(PANEL,false);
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
void window_action(const char *action){
    if(!strcmp(action,"show"))show();
    if(!strcmp(action,"hide"))hide();
    if(!strcmp(action,"quit"))PostMessageW(panel,WM_CLOSE,1,0);
    if(!strcmp(action,"editor")&&!IsZoomed(panel)&&!editing){
        GetWindowRect(panel,&oldPanel);editing=true;place(true);
    }
    if(!strcmp(action,"back")&&editing){
        editing=false;
        if(!IsZoomed(panel))SetWindowPos(panel,nullptr,oldPanel.left,oldPanel.top,oldPanel.right-oldPanel.left,
            oldPanel.bottom-oldPanel.top,SWP_NOZORDER|SWP_NOACTIVATE);
    }
}
static void menu(){
    HMENU items=CreatePopupMenu();
    UINT enabled=loaded?MF_STRING:MF_STRING|MF_GRAYED;
    AppendMenuW(items,MF_STRING,1,L"打开控制面板");
    AppendMenuW(items,enabled,2,L"编辑互动…");
    AppendMenuW(items,MF_SEPARATOR,0,nullptr);
    AppendMenuW(items,enabled,3,paused?L"继续显示角色":L"暂停桌面角色");
    AppendMenuW(items,loaded&&styled?MF_STRING:MF_GRAYED,4,L"恢复系统光标");
    AppendMenuW(items,MF_SEPARATOR,0,nullptr);
    AppendMenuW(items,MF_STRING,5,L"退出 Any2Cursor");
    POINT p;GetCursorPos(&p);
    SetForegroundWindow(panel);
    int choice=TrackPopupMenu(items,TPM_RETURNCMD|TPM_RIGHTBUTTON,p.x,p.y,0,panel,nullptr);
    DestroyMenu(items);PostMessageW(panel,WM_NULL,0,0);
    if(choice==1||choice==2)show();
    if(choice==2)send_text(PANEL,"tray editor");
    if(choice==3)send_text(PANEL,"tray pause");
    if(choice==4)send_text(PANEL,"tray restore");
    if(choice==5)window_action("quit");
}
static void dispose(){
    if(closing)return;
    closing=true;
    shutdown_actor();
    WTSUnRegisterSessionNotification(panel);
    if(registered)Shell_NotifyIconW(NIM_DELETE,&tray);
    close_views();
    if(actor)DestroyWindow(actor);
    PostQuitMessage(0);
}
static void fault(){
    if(closing||busy)return;
    busy=true;
    shutdown_actor();
    MessageBoxW(panel,L"无法启动或继续显示 3D 角色。请确认完整解压应用、安装了 Microsoft Edge WebView2 运行时，并更新显卡驱动。",
        L"Any2Cursor",MB_ICONERROR|MB_OK);
    dispose();
}
static void suspend(unsigned bit,bool on){
    if(on)suspensions|=bit;else suspensions&=~bit;
    suspend_actor(suspensions!=0);
}
static LRESULT CALLBACK panel_proc(HWND hwnd,UINT msg,WPARAM wp,LPARAM lp){
    if(taskbar&&msg==taskbar){
        registered=Shell_NotifyIconW(NIM_ADD,&tray);
        if(!registered)show();
        return 0;
    }
    switch(msg){
        case WM_CLOSE:if(wp||!registered)dispose();else hide();return 0;
        case WM_QUERYENDSESSION:shutdown_actor();return TRUE;
        case WM_ENDSESSION:if(wp)dispose();return 0;
        case WM_SETFOCUS:focus_panel();break;
        case SHOW_PANEL:show();return 0;
        case TRAY_ICON:
            if(lp==WM_LBUTTONUP)show();
            if(lp==WM_RBUTTONUP||lp==WM_CONTEXTMENU)menu();
            return 0;
        case WM_GETMINMAXINFO:{
            auto *m=reinterpret_cast<MINMAXINFO*>(lp);
            m->ptMinTrackSize={dip(hwnd,820),dip(hwnd,644)};return 0;
        }
        case WM_SIZE:
            if(wp!=SIZE_MINIMIZED)resize_view(PANEL);
            break;
        case WM_MOVE:resize_view(PANEL);break;
        case WM_DPICHANGED:{
            auto r=reinterpret_cast<RECT*>(lp);
            SetWindowPos(hwnd,nullptr,r->left,r->top,r->right-r->left,r->bottom-r->top,SWP_NOZORDER|SWP_NOACTIVATE);
            SetTimer(hwnd,LAYOUT,150,nullptr);return 0;
        }
        case WM_DISPLAYCHANGE:case WM_SETTINGCHANGE:SetTimer(hwnd,LAYOUT,150,nullptr);break;
        case WM_TIMER:
            KillTimer(hwnd,wp);
            if(wp==BOOT)fault();else if(wp==LAYOUT)display_changed();
            return 0;
        case WM_WTSSESSION_CHANGE:
            if(wp==WTS_SESSION_LOCK||wp==WTS_SESSION_UNLOCK)suspend(1,wp==WTS_SESSION_LOCK);
            if(wp==WTS_CONSOLE_DISCONNECT||wp==WTS_CONSOLE_CONNECT)suspend(2,wp==WTS_CONSOLE_DISCONNECT);
            break;
        case WM_POWERBROADCAST:
            if(wp==PBT_APMSUSPEND)suspend(4,true);
            if(wp==PBT_APMRESUMEAUTOMATIC||wp==PBT_APMRESUMESUSPEND)suspend(4,false);
            return TRUE;
        case VIEW_ERROR:fault();return 0;
        case FROM_VIEW:receive_packet();return 0;
        case NEXT_FRAME:
            InterlockedExchange(&queued,0);
            if(is_running()){render(false);pump_input();}
            return 0;
    }
    return DefWindowProcW(hwnd,msg,wp,lp);
}
static LRESULT CALLBACK actor_proc(HWND hwnd,UINT msg,WPARAM wp,LPARAM lp){
    if(msg==WM_NCHITTEST)return HTTRANSPARENT;
    if(msg==WM_MOUSEACTIVATE)return MA_NOACTIVATE;
    if(msg==WM_SIZE||msg==WM_DPICHANGED)resize_view(ACTOR);
    if(msg==WM_ERASEBKGND)return TRUE;
    return DefWindowProcW(hwnd,msg,wp,lp);
}
static bool create(){
    DWORD n=GetModuleFileNameW(nullptr,folder,PATH_CAPACITY);
    if(!n||n>=PATH_CAPACITY||!init_data())return false;
    auto slash=wcsrchr(folder,L'\\');
    if(!slash)return false;
    *slash=0;
    if(!verify_resources(folder))return false;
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
    SetTimer(panel,BOOT,30000,nullptr);
    show();
    return start_views();
}
int WINAPI WinMain(HINSTANCE instance,HINSTANCE,LPSTR,int){
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32|LOAD_LIBRARY_SEARCH_APPLICATION_DIR);
    HANDLE mutex=CreateMutexW(nullptr,FALSE,L"Local\\Any2Cursor.Desktop");
    if(mutex&&GetLastError()==ERROR_ALREADY_EXISTS){
        HWND other=FindWindowW(className,nullptr);
        if(other)PostMessageW(other,SHOW_PANEL,0,0);
        return 0;
    }
    if(FAILED(OleInitialize(nullptr)))return 1;
    module=instance;
    if(!create())fault();
    MSG msg;
    while(GetMessageW(&msg,nullptr,0,0)>0){TranslateMessage(&msg);DispatchMessageW(&msg);}
    OleUninitialize();
    if(mutex)CloseHandle(mutex);
    return 0;
}
