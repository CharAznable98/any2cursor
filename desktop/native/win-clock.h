#pragma once
#include <windows.h>

// Windows timer ticks can be coarser than a single display interval.
// Use the performance counter for animation, gestures and panel playback.
// LASTINPUTINFO and the helper heartbeat stay in system tick units.
static inline double frame_time_ms(void) {
    LARGE_INTEGER counter, frequency;
    QueryPerformanceFrequency(&frequency);
    QueryPerformanceCounter(&counter);
    return (double)counter.QuadPart * (1000.0 / (double)frequency.QuadPart);
}
