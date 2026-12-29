#define UNICODE
#include "win-view.h"
#include "win-input.h"
#include <mmdeviceapi.h>
#include <endpointvolume.h>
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

// Only the output level is sampled. COM calls run off the timer thread and
// the device is released on pause, switch or unplug. No input endpoint opens.
static volatile LONG volumeWanted,volumeRunning,level=-1;
static DWORD WINAPI read_volume(void *){
    const HRESULT init=CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    if(SUCCEEDED(init)){
        IMMDeviceEnumerator *devices=nullptr;
        IAudioEndpointVolume *out=nullptr;
        unsigned reads=0;
        while(InterlockedCompareExchange(&volumeWanted,0,0)){
            if(!devices)CoCreateInstance(__uuidof(MMDeviceEnumerator),nullptr,CLSCTX_INPROC_SERVER,
                                         __uuidof(IMMDeviceEnumerator),(void**)&devices);
            if(!out&&devices){
                IMMDevice *device=nullptr;
                if(SUCCEEDED(devices->GetDefaultAudioEndpoint(eRender,eMultimedia,&device))){
                    device->Activate(__uuidof(IAudioEndpointVolume),CLSCTX_INPROC_SERVER,nullptr,(void**)&out);
                    device->Release();
                }
            }
            float v=0;BOOL mute=FALSE;
            bool ok=out&&SUCCEEDED(out->GetMasterVolumeLevelScalar(&v))&&v>=0&&v<=1;
            if(ok&&SUCCEEDED(out->GetMute(&mute))&&mute)v=0;
            InterlockedExchange(&level,ok?(LONG)(v*1000000+0.5f):-1);
            if(out&&(!ok||(++reads%12)==0)){out->Release();out=nullptr;}
            Sleep(ok?80:600);
        }
        if(out)out->Release();
        if(devices)devices->Release();
        CoUninitialize();
    }
    InterlockedExchange(&level,-1);
    InterlockedExchange(&volumeRunning,0);
    return 0;
}
static LONG sentLevel=-1;
static int sentBusy=-1;
static DWORD lastTyped;
static void reset_signals(){
    InterlockedExchange(&volumeWanted,0);
    sentLevel=sentBusy=-1;
    lastTyped=GetTickCount();
}
static void signals(char *packet,size_t capacity,size_t &pos,double at){
    static unsigned generation;
    if(generation!=signal_generation()){
        generation=signal_generation();
        sentBusy=sentLevel=-1;
        LASTINPUTINFO li={sizeof li,0};
        lastTyped=GetLastInputInfo(&li)?li.dwTime:GetTickCount();
    }
    unsigned policy=actor_policy();
    auto append=[&](const char *kind,double value){
        if(pos+128>capacity)return;
        int n=snprintf(packet+pos,capacity-pos,"%s 0 0 0 %.6f %.3f\n",kind,value,at);
        if(n>0&&(size_t)n<capacity-pos)pos+=(size_t)n;
    };
    if(policy&OBSERVE_BUSY){
        CURSORINFO c={};c.cbSize=sizeof c;
        if(GetCursorInfo(&c)){
            int busy=c.hCursor&&(c.hCursor==LoadCursorW(nullptr,IDC_WAIT)||c.hCursor==LoadCursorW(nullptr,IDC_APPSTARTING));
            if(busy!=sentBusy){sentBusy=busy;append("busy",busy);}
        }
    }else sentBusy=-1;
    if(policy&OBSERVE_TYPING){
        // LASTINPUTINFO contains a timestamp only. Wait for physical mouse
        // events to arrive before considering a new timestamp keyboard activity.
        LASTINPUTINFO in={sizeof in,0};DWORD now=GetTickCount();
        if(GetLastInputInfo(&in)&&in.dwTime!=lastTyped&&now-in.dwTime>=32){
            if(typing_hint(now,in.dwTime,lastTyped,mouseAt,overlayAt))append("typing",1);
            lastTyped=in.dwTime;
        }
    }
    if(policy&OBSERVE_VOLUME){
        InterlockedExchange(&volumeWanted,1);
        if(!InterlockedCompareExchange(&volumeRunning,1,0)){
            HANDLE task=CreateThread(nullptr,0,read_volume,nullptr,0,nullptr);
            if(task)CloseHandle(task);else InterlockedExchange(&volumeRunning,0);
        }
        LONG value=InterlockedCompareExchange(&level,0,0);
        if(value!=sentLevel){
            if(value>=0)append(sentLevel<0?"volumeInit":"volume",value/1000000.);
            sentLevel=value;
        }
    }else{
        InterlockedExchange(&volumeWanted,0);
        sentLevel=-1;
    }
}

static void release(HANDLE &h){if(h){CloseHandle(h);h=nullptr;}}
static bool write_command(char value){
    DWORD n=0;
    if(!commands||!WriteFile(commands,&value,1,&n,nullptr)||n!=1)return false;
    return value!='U'||(WriteFile(commands,cursor_data(),CURSOR_BYTES,&n,nullptr)&&n==CURSOR_BYTES);
}
static void restore(){
    SystemParametersInfoW(SPI_SETCURSORS,0,nullptr,0);
    mayOwn=false;
}
void stop_input(void){
    reset_signals();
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
    if(CreatePipe(&in,&commands,&sa,65536)&&CreatePipe(&samples,&out,&sa,65536)&&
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
    if(!child)previousInput=overlayAt=mouseAt=GetTickCount();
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
    signals(packet,sizeof packet,pos,at);
    if(!skip_unchanged(at,p.x,p.y,pos>header))tick_sent(at,packet);
}
