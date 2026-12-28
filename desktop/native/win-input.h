#pragma once
#include <stdbool.h>
#include <stdint.h>
#ifdef __cplusplus
extern "C" int run_mouse_worker(void);
#endif
void start_input(char style);
void stop_input(void);
void pump_input(void);
void overlay_moved(void);
bool recently_typing(void);

// LASTINPUTINFO and GetTickCount use the same wrapping millisecond clock.
// Compare ages rather than absolute timestamps. The most recent event can
// reach the window before Raw Input has come through the helper's pipe.
static inline bool typing_hint(uint32_t now,uint32_t input,uint32_t previous,
                               uint32_t mouse,uint32_t overlay){
    uint32_t age=now-input;
    if(age<32)age=now-previous;
    return age<1000&&now-mouse>age+300&&now-overlay>age+50;
}
