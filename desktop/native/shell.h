#pragma once
#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>
#include "gpu.h"
#ifdef __cplusplus
extern "C" {
#endif

enum View { PANEL, ACTOR };
enum Result { FAILURE, OK, CANCEL, MISSING };
enum { MAX_LAYOUT=16384 };
enum Policy { AVOID_TYPING=1, AVOID_MENU=2, PAUSE_FULLSCREEN=4, SHORTCUT=8,
    OBSERVE_BUSY=16, OBSERVE_VOLUME=32, OBSERVE_TYPING=64, WHEEL_X=256, STYLE_ONLY=1024 };
enum { CURSOR_BYTES=2+32*32*4 };
const uint8_t *cursor_data(void);
unsigned actor_policy(void);
unsigned signal_generation(void);
enum Context { CLEAR, TYPING, MENU_BUSY, FULL_SCREEN, EXCLUDED };
enum LoginState { LOGIN_OFF, LOGIN_ON, LOGIN_APPROVAL, LOGIN_BLOCKED };
enum EffectKind { CONFIG=1, PICK, TEXT_LINE=4, TEXT_BLOCK, CHOOSE, CONFIRM, QUIT_APP, LOGIN, CHIME, ALERT };
struct Request { int op,a,b;const char *title,*text;const uint8_t *data;size_t size; };
struct PropDraw { int x,y,side,pixels;bool interactive,changed;const uint8_t *data; };
struct Tick { int x,y,side;bool rest,draw;uint8_t hz;struct PropDraw prop; };
unsigned actor_hz(void);
struct Box {int x,y,w,h;};

// Rust core. Strings are UTF-8. The native adapter owns handles; the core
// owns all models, previews, preference files, rules and animation clocks.
bool a2c_start(const char *dir,const char *screens,int login,double now);
void a2c_stop(void);
bool a2c_next(struct Request *out);
void a2c_reply(const char *result);
void a2c_drop(const char *paths);
void a2c_message(const char *message);
// Damage is in logical client coordinates. Zero extent means no paint.
struct Box a2c_poll(double now,int width,int height,bool visible);
bool a2c_event(uint32_t kind,double x,double y,double arg,double now);
void a2c_paint(void *context,struct Box dirty);
bool a2c_tick(double now,const char *packet,struct Tick *out);
void a2c_present(uint32_t side);

// Platform APIs, invoked only on the UI thread.
void draw_item(void *ctx,uint32_t kind,const struct Box *rect,uint32_t color,int size,uint32_t style,
               const char *text,const uint8_t *pixels,uint32_t width,uint32_t height);
void play_audio(const uint8_t *data,size_t size);
void dialog_request(const struct Request *request);
void displays(char *json,size_t capacity);
void quit_app(void);
void menu_state(bool loaded,bool paused,bool styled,const char *prop);
void show_prop(const struct PropDraw *prop);
enum LoginState login_item(int change);
void watch_context(bool on);
enum Context desktop_context(unsigned flags,const char *excluded);
bool shortcut(bool on);
void idle_mode(bool idle);
void run_actor(char style);
void stop_actor(void);
void move_actor(int x,int y,int width,int height);
unsigned physical_side(unsigned side);

// Lifetime and event pump shared by the two OS adapters.
bool start_core(const char *dir,double now);
void stop_core(void);
void dispatch(void);
void display_changed(void);
void suspend_actor(bool paused);
void refresh_context(void);
void actor_covered(bool covered);
void shortcut_pressed(void);
void actor_failed(void);
void reset_ticks(void);
void shutdown_actor(void);
bool is_running(void);
bool can_tick(double now);
bool skip_unchanged(double now,double x,double y,bool events);
void tick_sent(double now,const char *packet);
void send_text(enum View from,const char *text);
#ifdef __cplusplus
}
#endif
