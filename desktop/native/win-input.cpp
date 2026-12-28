#define UNICODE
#include "win-view.h"
#include "win-input.h"
#include <stdio.h>
#include <string.h>

static HANDLE commands,samples,child;
static ULONGLONG ping;
static char request,partial[128];
static unsigned used;
static bool ready,mayOwn,limited;
static DWORD mouseAt,overlayAt,previousInput;
// Moving the overlay can refresh the system input clock even when the
// physical pointer has stopped. Do not interpret that as typing.
void overlay_moved(void){overlayAt=GetTickCount();}
// LASTINPUTINFO exposes only a time. Infer typing conservatively when that
// time advances without pointer activity. Never install a keyboard hook.
bool recently_typing(void){
    LASTINPUTINFO input={sizeof input,0};
    if(!GetLastInputInfo(&input))return false;
    bool hint=typing_hint(GetTickCount(),input.dwTime,previousInput,mouseAt,overlayAt);
    previousInput=input.dwTime;
    return hint;
}

static void release(HANDLE &h){if(h){CloseHandle(h);h=nullptr;}}
static bool write_command(char value){
    DWORD n=0;
    return commands&&WriteFile(commands,&value,1,&n,nullptr)&&n==1;
}
static void restore(){
    SystemParametersInfoW(SPI_SETCURSORS,0,nullptr,0);
    mayOwn=false;
}
void stop_input(void){
    write_command('Q');
    release(commands);
    // The helper restores the exact saved handles on Q, EOF or a missed
    // heartbeat. Only use the system scheme if the helper itself failed.
    if(child){
        DWORD code=0;
        if(WaitForSingleObject(child,900)==WAIT_OBJECT_0&&GetExitCodeProcess(child,&code)&&code&&mayOwn)restore();
    }
    release(samples);release(child);
    used=0;ready=limited=mayOwn=false;
}
static void failure(){
    if(mayOwn)restore();
    stop_input();limited=true;
    send_text(PANEL,"input limited");
    send_text(PANEL,request=='S'?"pointer system":"pointer blocked");
    send_text(ACTOR,"rebase");
}
static bool open_child(){
    // An explicit absolute path selects this very executable, even if renamed.
    // Only the argument after argv[0] is consumed by WinMain.
    wchar_t args[]=L"Any2Cursor.exe --mouse-worker";
    SECURITY_ATTRIBUTES sa={sizeof sa,nullptr,TRUE};
    HANDLE in=nullptr,out=nullptr;
    PROCESS_INFORMATION process={};
    STARTUPINFOW si={};
    si.cb=sizeof si;si.dwFlags=STARTF_USESTDHANDLES;
    if(CreatePipe(&in,&commands,&sa,4096)&&CreatePipe(&samples,&out,&sa,65536)&&
       SetHandleInformation(commands,HANDLE_FLAG_INHERIT,0)&&SetHandleInformation(samples,HANDLE_FLAG_INHERIT,0)){
        si.hStdInput=in;si.hStdOutput=out;si.hStdError=out;
        if(CreateProcessW(executable,args,nullptr,nullptr,TRUE,CREATE_NO_WINDOW,nullptr,folder,&si,&process)){
            child=process.hProcess;CloseHandle(process.hThread);
            ping=GetTickCount64();
        }
    }
    release(in);release(out);
    return child!=nullptr;
}
void start_input(char style){
    previousInput=overlayAt=mouseAt=GetTickCount();
    request=style;
    if(!child&&!open_child()){failure();return;}
    limited=false;
    if(ready){
        mayOwn|=style!='S';
        if(!write_command(style))failure();
    }
}
static bool handle(const char *line,char *packet,size_t capacity,size_t &pos){
    if(!strcmp(line,"activity")){
        mouseAt=GetTickCount();
        return true;
    }
    if(!strcmp(line,"ready")){
        ready=true;
        send_text(PANEL,"input ready");
        mayOwn=request!='S';
        return write_command(request);
    }
    if(!strcmp(line,"system")||!strcmp(line,"blocked")||!strcmp(line,"styled")){
        mayOwn=!strcmp(line,"styled");
        send_text(PANEL,mayOwn?"pointer styled":!strcmp(line,"system")?"pointer system":"pointer blocked");
    }else{
        size_t n=strlen(line);
        if(pos+n+2>=capacity)return false;
        memcpy(packet+pos,line,n);
        pos+=n;packet[pos++]='\n';packet[pos]=0;
    }
    return true;
}
void pump_input(void){
    ULONGLONG now=GetTickCount64();
    const double at=frame_time_ms();
    if(!can_tick(at))return;
    if(child&&(WaitForSingleObject(child,0)!=WAIT_TIMEOUT||
       (now-ping>=600&&!write_command('P'))))failure();
    if(now-ping>=600)ping=now;
    POINT p;
    if(!GetCursorPos(&p))return;
    static char packet[65536+256];
    size_t pos=(size_t)snprintf(packet,sizeof packet,"tick %ld %ld\n",p.x,p.y);
    const size_t header=pos;
    if(!limited&&samples){
        DWORD n=0;
        if(!PeekNamedPipe(samples,nullptr,0,nullptr,&n,nullptr)){failure();return;}
        char buffer[4096];
        while(n){
            DWORD count=0;
            if(!ReadFile(samples,buffer,n<sizeof buffer?n:(DWORD)sizeof buffer,&count,nullptr)||!count){
                failure();return;
            }
            n-=count;
            for(DWORD i=0;i<count;i++){
                if(buffer[i]=='\n'){
                    partial[used]=0;used=0;
                    if(!handle(partial,packet,sizeof packet,pos)){failure();return;}
                }else if(used+1<sizeof partial)partial[used++]=buffer[i];
            }
        }
    }
    static POINT prior;
    const bool events=pos>header;
    if(events||p.x!=prior.x||p.y!=prior.y)mouseAt=GetTickCount();
    prior=p;
    if(!skip_unchanged(at,p.x,p.y,events))tick_sent(at,packet);
}
