#pragma once
#include <stddef.h>
#include <stdbool.h>

enum View { PANEL, ACTOR };
enum Result { FAILURE, OK, CANCEL, MISSING };
enum { MAX_BLOB=33*1024*1024, MAX_PACKET=1024*1024, MAX_LAYOUT=16384 };

// Browser -> native. The platform supplies the identity of the sending
// top-level document, independently of any string in the packet.
void message(enum View from,const char *packet);
void display_changed(void);
void suspend_actor(bool paused);
void actor_failed(void);
void reset_ticks(void);
void shutdown_actor(void);
bool is_running(void);
bool can_tick(double now);
void tick_sent(double now,const char *packet);

// Native -> browser. No arbitrary command, URL, or path is exposed to JS.
void send_text(enum View to,const char *text);
const char *platform_name(void);
bool has_tray(void);
void displays(char *json,size_t capacity);
void window_action(const char *action);
void menu_state(bool loaded,bool paused,bool styled);
void run_actor(char style);
void stop_actor(void);
void move_actor(int x,int y,int width,int height);
enum Result read_local(const char *name,unsigned char **data,size_t *size,size_t limit);
enum Result write_local(const char *name,const unsigned char *data,size_t size,bool exclusive);
enum Result delete_local(const char *name);
enum Result export_user(const char *kind,const unsigned char *data,size_t size,size_t split);
