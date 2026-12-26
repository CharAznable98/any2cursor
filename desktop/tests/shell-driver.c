// Exercise the real native bridge + storage over an isolated stdin/stdout
// transport. No global mouse capture, system pointer change or OS window.
#include "../native/storage-posix.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

void send_text(enum View to,const char *text){printf("%c %s\n",to==PANEL?'p':'a',text);}
const char *platform_name(void){return "win32";}
bool has_tray(void){return true;}
void displays(char *s,size_t n){
    snprintf(s,n,"[{\"id\":1,\"x\":0,\"y\":0,\"width\":1920,\"height\":1080,\"scale\":1},"
        "{\"id\":2,\"x\":-1600,\"y\":0,\"width\":1600,\"height\":900,\"scale\":1.25}]");
}
void window_action(const char *action){printf("w %s\n",action);}
void menu_state(bool loaded,bool paused,bool styled){printf("m %d %d %d\n",loaded,paused,styled);}
void run_actor(char style){
    printf("r %c\n",style);
    send_text(PANEL,"input ready");send_text(PANEL,style=='S'?"pointer system":"pointer styled");
}
void stop_actor(void){puts("s stop");}
void move_actor(int x,int y,int w,int h){printf("b %d %d %d %d\n",x,y,w,h);}
enum Result export_user(const char *kind,const unsigned char *data,size_t size,size_t split){
    char path[32];
    snprintf(path,sizeof path,"export.%s",kind);
    bool ok=split?save_folder(".",data,size,split):save_bytes(path,data,size,false);
    return ok?OK:FAILURE;
}
int main(void){
    set_library("works");
    char *line=NULL;
    size_t cap=0;
    while(getline(&line,&cap,stdin)>0){
        line[strcspn(line,"\n")]=0;
        if(line[0]=='!')suspend_actor(line[2]=='1');
        else if(line[0]=='t'){
            double now=strtod(line+2,NULL);
            if(can_tick(now))tick_sent(now,"tick 70 90");
        }
        else if(strlen(line)>2)message(line[0]=='p'?PANEL:ACTOR,line+2);
        fflush(stdout);
    }
    shutdown_actor();free(line);
    return 0;
}
