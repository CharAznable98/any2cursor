#include "shell.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static bool ready[2],running,sleeping;
static unsigned in_flight;
static double last_ack,last_tick;
static char requested;
static unsigned char *upload;
static size_t length,capacity;
static bool receiving;
static const char alphabet[]="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
enum { BLOCK=98304 };

static void reset(void){
    free(upload);upload=NULL;
    capacity=length=0;receiving=false;
}

static bool append(const char *text){
    size_t n=strlen(text);
    if(!receiving||!n||n%4||n>BLOCK*4/3)return false;
    size_t bytes=n/4*3-(text[n-1]=='=')-(text[n-2]=='=');
    if((text[n-2]=='='&&text[n-1]!='=')||length+bytes>MAX_BLOB)return false;
    if(length+bytes>capacity){
        size_t next=capacity*2+BLOCK;
        if(next>MAX_BLOB)next=MAX_BLOB;
        unsigned char *p=realloc(upload,next);
        if(!p)return false;
        capacity=next;upload=p;
    }
    static unsigned char decode[256];
    if(!decode['B']){
        memset(decode,255,sizeof decode);
        for(int i=0;i<64;i++)decode[(unsigned char)alphabet[i]]=(unsigned char)i;
    }
    for(size_t i=0;i<n;i+=4){
        unsigned v=0;
        for(int j=0;j<4;j++){
            unsigned pos=(unsigned char)text[i+j];
            unsigned c=decode[pos];
            if(pos=='='&&i+4==n&&j>=2)c=0;
            if(c==255)return false;
            v=(v<<6)|c;
        }
        upload[length++]=(unsigned char)(v>>16);
        if(i+4<n||text[n-2]!='=')upload[length++]=(unsigned char)(v>>8);
        if(i+4<n||text[n-1]!='=')upload[length++]=(unsigned char)v;
    }
    return true;
}

static void reply(unsigned id,enum Result result){
    const char *answers[]={"error","ok","cancel","missing"};
    char line[64];
    snprintf(line,sizeof line,"reply %u %s",id,answers[result]);
    send_text(PANEL,line);
}

static enum Result parts(unsigned id,const unsigned char *bytes,size_t size){
    char *text=malloc(BLOCK*4/3+64);
    if(!text)return FAILURE;
    while(size){
        size_t n=size>BLOCK?BLOCK:size;
        char *p=text+snprintf(text,64,"reply %u part ",id);
        for(size_t i=0;i<n;i+=3){
            unsigned v=((unsigned)bytes[i]<<16)|(i+1<n?bytes[i+1]<<8:0)|(i+2<n?bytes[i+2]:0);
            *p++=alphabet[v>>18];*p++=alphabet[(v>>12)&63];
            *p++=i+1<n?alphabet[(v>>6)&63]:'=';
            *p++=i+2<n?alphabet[v&63]:'=';
        }
        *p=0;send_text(PANEL,text);
        bytes+=n;size-=n;
    }
    free(text);
    return OK;
}

static bool named(const char *path,const char *prefix,size_t digits,const char *suffix){
    size_t n=strlen(prefix);
    return strlen(path)==n+digits+strlen(suffix)&&!strncmp(path,prefix,n)&&
        !strcmp(path+n+digits,suffix)&&strspn(path+n,digits==36?"0123456789abcdef-":"0123456789abcdef")==digits;
}
static size_t file_limit(const char *path){
    if(!strcmp(path,"desktop.json"))return 1024*1024;
    if(named(path,"models/",64,".glb"))return 32*1024*1024;
    if(named(path,"manifests/",64,".json"))return 65536;
    return 0;
}
static enum Result file_action(const char *cmd,unsigned id,const char *path){
    enum Result result=FAILURE;
    size_t limit=file_limit(path);
    if(!strcmp(cmd,"read")||!strcmp(cmd,"backup")){
        bool backup=!strcmp(cmd,"backup");
        if(backup){
            if(!named(path,"desktop-backup-",36,".json"))return FAILURE;
            limit=1024*1024;
        }
        if(!limit)return FAILURE;
        unsigned char *data=NULL;
        size_t size=0;
        result=read_local(backup?"desktop.json":path,&data,&size,limit);
        if(result==OK)result=backup?write_local(path,data,size,true):parts(id,data,size);
        free(data);
    }else if(!strcmp(cmd,"delete")){
        if(limit&&strcmp(path,"desktop.json"))result=delete_local(path);
    }else if(receiving&&length){
        // A modal save dialog may dispatch callbacks (including stop).
        // Transfer ownership before entering a nested OS message loop.
        unsigned char *data=upload;
        size_t size=length;
        upload=NULL;reset();
        if(!strcmp(cmd,"write")&&size<=limit)result=write_local(path,data,size,false);
        if(!strcmp(cmd,"export")){
            if(!strcmp(path,"zip")||(!strcmp(path,"json")&&size<=65536)||(!strcmp(path,"glb")&&size<=32*1024*1024))
                result=export_user(path,data,size,0);
            else if(!strncmp(path,"folder-",7)){
                char *end=NULL;
                unsigned long n=strtoul(path+7,&end,10);
                if(!*end&&n&&n<=65536&&n<size&&size-n<=32*1024*1024)
                    result=export_user("folder",data,size,n);
            }
        }
        free(data);
    }
    return result;
}
bool is_running(void){return running&&!sleeping;}
bool can_tick(double now){
    if(!is_running())return false;
    if(in_flight&&now-last_ack>3500){actor_failed();return false;}
    return in_flight<2;
}
void tick_sent(double now,const char *packet){
    last_tick=now;
    if(!in_flight)last_ack=now;
    in_flight++;
    send_text(ACTOR,packet);
}
void reset_ticks(void){in_flight=0;}
void shutdown_actor(void){
    running=false;in_flight=0;stop_actor();reset();
}
void actor_failed(void){
    shutdown_actor();
    send_text(PANEL,"fault");
}
void suspend_actor(bool paused){
    if(sleeping==paused)return;
    sleeping=paused;
    in_flight=0;
    if(paused)stop_actor();
    else if(running){send_text(ACTOR,"rebase");run_actor(requested);}
    send_text(PANEL,paused?"sleep":"wake");
}

static void layout(bool boot){
    char json[MAX_LAYOUT]={0},packet[MAX_LAYOUT+128];
    displays(json,sizeof json);
    snprintf(packet,sizeof packet,"screens %s",json);
    send_text(ACTOR,packet);
    if(boot)snprintf(packet,sizeof packet,"boot {\"platform\":\"%s\",\"canHide\":%s,\"screens\":%s}",
        platform_name(),has_tray()?"true":"false",json);
    send_text(PANEL,packet);
}
void display_changed(void){
    if(ready[PANEL]&&ready[ACTOR])layout(false);
}
void message(enum View from,const char *packet){
    if((from!=ACTOR&&from!=PANEL)||!packet||strlen(packet)>MAX_PACKET)return;
    if(!strcmp(packet,"ready")){
        if(ready[from])return;
        ready[from]=true;
        if(ready[PANEL]&&ready[ACTOR])layout(true);
        return;
    }
    if(!ready[from])return;
    if(from==ACTOR){
        int x,y,w,h;
        unsigned n;
        if(!strcmp(packet,"drawn")){if(in_flight)in_flight--;last_ack=last_tick;}
        else if(!strcmp(packet,"fault"))actor_failed();
        else if(sscanf(packet,"prepared %u",&n)==1||sscanf(packet,"rejected %u",&n)==1)send_text(PANEL,packet);
        else if(is_running()&&sscanf(packet,"bounds %d %d %d %d",&x,&y,&w,&h)==4&&
                x>=-1000000&&x<=1000000&&y>=-1000000&&y<=1000000&&w>0&&w<=4096&&h>0&&h<=4096)
            move_actor(x,y,w,h);
        return;
    }
    if(!strncmp(packet,"actor ",6)){
        send_text(ACTOR,packet+6);return;
    }
    if(!strcmp(packet,"stop")){shutdown_actor();return;}
    if(!strncmp(packet,"run ",4)){
        char style=!strcmp(packet+4,"amber")?'A':!strcmp(packet+4,"crosshair")?'X':'S';
        bool change=!running||requested!=style;
        requested=style;running=true;
        if(change&&!sleeping)run_actor(requested);
        return;
    }
    int a,b,c;
    if(sscanf(packet,"menu %d %d %d",&a,&b,&c)==3){menu_state(a,b,c);return;}
    if(!strcmp(packet,"show")||!strcmp(packet,"hide")||!strcmp(packet,"editor")||
       !strcmp(packet,"back")||!strcmp(packet,"quit")){window_action(packet);return;}
    if(!strcmp(packet,"begin")){reset();receiving=true;return;}
    if(!strncmp(packet,"append ",7)){if(!append(packet+7))reset();return;}
    char command[16],path[128],extra;
    unsigned id;
    if(sscanf(packet,"%15s %u %127s %c",command,&id,path,&extra)==3)
        reply(id,file_action(command,id,path));
}
