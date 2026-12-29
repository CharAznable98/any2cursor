// Exercise the real OS coordination layer without an interactive login.
#include "../native/shell.h"
#include "../native/win-input.h"
#include <assert.h>
#include <string.h>

static int starts, stops, moves, presents, rebases, pauses;
static bool idle, hotkey, watch, pending;
static char style;
static enum Context current;
static struct Request request;

bool a2c_start(const char *dir,const char *screens,int login,double now){
    return dir && screens && !login && now==0;
}
void a2c_stop(void){}
void gpu_close(void){}
bool a2c_next(struct Request *r){if(!pending)return false;*r=request;pending=false;return true;}
void a2c_message(const char *text){
    if(!strcmp(text,"rebase"))++rebases;
    if(!strcmp(text,"tray pause"))++pauses;
}
void displays(char *json,size_t n){assert(n>2);strcpy(json,"[]");}
enum LoginState login_item(int change){assert(change==-1);return LOGIN_OFF;}
void dialog_request(const struct Request *r){(void)r;dispatch();}
void show_prop(const struct PropDraw *p){assert(!p);}
void menu_state(bool loaded,bool paused,bool styled,const char *prop){(void)prop;(void)loaded;(void)paused;(void)styled;}
void quit_app(void){}
void play_audio(const uint8_t *data,size_t n){assert(!data&&!n);}
bool shortcut(bool on){hotkey=on;return true;}
void idle_mode(bool value){idle=value;}
void watch_context(bool on){watch=on;}
enum Context desktop_context(unsigned flags,const char *excluded){assert(flags&&excluded);return current;}
void run_actor(char c){idle=false;style=c;++starts;}
void stop_actor(void){++stops;}
void move_actor(int x,int y,int w,int h){assert(x==-77&&y==1&&w==101&&h==101);++moves;}
unsigned physical_side(unsigned n){return 2*n;}
bool a2c_tick(double t,const char *message,struct Tick *r){
    *r=(struct Tick){-77,1,101,t>=80,!strcmp(message,"draw"),60,{0}};
    return true;
}
void a2c_present(uint32_t n){assert(n==202);++presents;}
static void configure(int status){
    pending=true;
    request=(struct Request){.op=CONFIG,.a=AVOID_TYPING|SHORTCUT|PAUSE_FULLSCREEN,.b=status,.text="Sample"};
    dispatch();
}
int main(void){
    // A late context poll must not restart the fade timer. Suppress a raw
    // click in transit and synthetic pointer refreshes as the actor settles.
    assert(!typing_hint(1600,1300,1000,1100,1100));
    assert(!typing_hint(1600,1590,300,800,800));
    assert(!typing_hint(1600,1460,600,800,1450));
    assert(typing_hint(1600,1450,600,900,1300));
    assert(typing_hint(1610,1600,1450,900,1300));
    assert(!typing_hint(2450,1450,1450,900,1300));
    assert(!typing_hint(1650,1450,1450,1620,1300));
    assert(typing_hint(20,UINT32_MAX-30,0,UINT32_MAX-700,UINT32_MAX-300));
    assert(start_core(".",0));
    configure(0);
    assert(!is_running()&&!hotkey&&!watch);
    configure(1);
    assert(is_running()&&hotkey&&watch&&starts==1&&rebases==1&&style=='S');
    tick_sent(1,"draw");tick_sent(16,"");tick_sent(80,"draw");
    assert(moves==1&&presents==2&&idle);
    assert(skip_unchanged(120,0,0,false));
    assert(!skip_unchanged(160,0,0,false));
    assert(!skip_unchanged(130,0,0,true)&&!idle);
    actor_covered(true);tick_sent(161,"draw");assert(presents==2);
    actor_covered(false);tick_sent(162,"draw");assert(presents==3);
    configure(5);assert(style=='A'&&rebases==1);
    current=FULL_SCREEN;refresh_context();assert(!is_running()&&watch);
    current=CLEAR;refresh_context();assert(is_running()&&rebases==2);
    current=EXCLUDED;refresh_context();assert(!is_running());
    current=TYPING;refresh_context();assert(is_running());
    suspend_actor(true);shortcut_pressed();assert(!is_running()&&!watch&&!pauses);
    suspend_actor(false);shortcut_pressed();assert(is_running()&&pauses==1);
    configure(3);assert(!is_running()&&!watch&&hotkey);
    suspend_actor(true);suspend_actor(false);assert(!is_running());
    configure(1);actor_failed();assert(!is_running()&&!watch&&stops>0);
    stop_core();assert(!hotkey);
    return 0;
}
