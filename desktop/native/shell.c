// UI-thread coordination only. Session lock, manual pause and foreground
// policy are independent. A temporary interruption must never persist a pause.
#include "shell.h"
#include <stdio.h>
#include <string.h>
static bool running,sleeping,active,resting,hotkey,watching,covered,handling,started;
static unsigned policy,generation;
unsigned signal_generation(void){return generation;}
static uint8_t cursor[CURSOR_BYTES];
const uint8_t *cursor_data(void){return cursor;}
unsigned actor_policy(void){return policy;}
static enum Context context;
static char excluded[8193],applied,requested;
static double last_tick;
static int left,top,side;
static unsigned pump_hz=60;
unsigned actor_hz(void){return pump_hz;}

void send_text(enum View from,const char *text){(void)from;a2c_message(text);}
bool is_running(void){return active;}
void actor_covered(bool value){
    if(!active||value==covered)return;
    ++generation;
    if(value)show_prop(NULL);
    covered=value;a2c_message(covered?"covered":"revealed");
}
static void rest(bool idle){
    if(idle!=resting){resting=idle;idle_mode(idle);}
}
bool skip_unchanged(double now,double x,double y,bool events){
    static double px,py;
    if(events||x!=px||y!=py)rest(false);
    px=x;py=y;return resting&&now-last_tick<80;
}
bool can_tick(double now){(void)now;return active;}
void tick_sent(double now,const char *packet){
    struct Tick t;
    if(!a2c_tick(now,packet,&t))return;
    show_prop(!covered&&t.prop.side?&t.prop:NULL);
    last_tick=now;
    if(left!=t.x||top!=t.y||side!=t.side){
        left=t.x;top=t.y;side=t.side;move_actor(left,top,side,side);
    }
    if(!covered&&t.draw)a2c_present(physical_side((unsigned)side));
    if(pump_hz!=t.hz){
        pump_hz=t.hz;
        if(!resting&&!t.rest)idle_mode(false);
    }
    rest(t.rest);
}
void reset_ticks(void){rest(false);side=0;}
void refresh_context(void){
    const bool needed=running&&!sleeping&&((policy&(AVOID_TYPING|AVOID_MENU|PAUSE_FULLSCREEN))||*excluded);
    if(needed!=watching){watching=needed;watch_context(watching);}
    enum Context next=needed?desktop_context(policy,excluded):CLEAR;
    if(next!=context){
        char message[32];
        snprintf(message,sizeof message,"context %d",(int)next);a2c_message(message);context=next;
    }
    const bool show=running&&!sleeping&&context!=FULL_SCREEN&&context!=EXCLUDED;
    if(!show&&active){
        active=false;resting=covered=false;side=0;show_prop(NULL);stop_actor();
        a2c_message("freeze");play_audio(NULL,0);
    }else if(show&&(!active||applied!=requested)){
        if(!active)a2c_message("rebase");
        active=true;applied=requested;run_actor(applied);
    }
}
void shortcut_pressed(void){
    if(hotkey&&!sleeping){a2c_message("tray pause");dispatch();}
}
void shutdown_actor(void){running=false;refresh_context();}
void actor_failed(void){shutdown_actor();a2c_message("fault");}
void suspend_actor(bool paused){sleeping=paused;refresh_context();}
void display_changed(void){
    ++generation;
    char message[MAX_LAYOUT+16]="screens ";
    displays(message+8,MAX_LAYOUT);a2c_message(message);reset_ticks();
}
static void configure(const struct Request *r){
    const bool loaded=(r->b&1)!=0,paused=(r->b&2)!=0;
    requested=(r->b>>2)==1?'A':(r->b>>2)==2?'X':'S';
    if((r->b>>2)==3&&r->size==sizeof cursor&&r->data&&r->data[0]<32&&r->data[1]<32){
        requested='U';
        if(applied=='U'&&memcmp(cursor,r->data,sizeof cursor))applied=0;
        memcpy(cursor,r->data,sizeof cursor);
    }
    if(!(r->a&STYLE_ONLY))++generation;
    policy=(unsigned)r->a&~(unsigned)STYLE_ONLY;
    snprintf(excluded,sizeof excluded,"%s",r->text);
    bool wants=loaded&&(policy&SHORTCUT);
    if(hotkey!=wants){
        bool ok=shortcut(wants);hotkey=wants&&ok;
        a2c_message(ok?"permission ok":"permission denied");
    }
    menu_state(loaded,paused,requested!='S',r->title);
    running=loaded&&!paused;refresh_context();reset_ticks();
}
void dispatch(void){
    // Native modal loops may dispatch paint and timer events recursively.
    // Keep the request's borrowed bytes alive until the dialog returns.
    if(handling||!started)return;
    handling=true;
    struct Request r;
    while(started&&a2c_next(&r)){
        switch(r.op){
            case CONFIG:configure(&r);break;
            case LOGIN:{
                char response[32];
                snprintf(response,sizeof response,"login %d",(int)login_item(r.a));a2c_message(response);break;
            }
            case CHIME:play_audio(r.data,r.size);break;
            case QUIT_APP:quit_app();break;
            default:dialog_request(&r);break;
        }
    }
    handling=false;
}
bool start_core(const char *dir,double now){
    char layout[MAX_LAYOUT]={0};displays(layout,sizeof layout);
    started=a2c_start(dir,layout,(int)login_item(-1),now);
    dispatch();return started;
}
void stop_core(void){
    if(!started)return;
    started=false;shortcut(false);shutdown_actor();play_audio(NULL,0);gpu_close();a2c_stop();
}
