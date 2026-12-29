#pragma once
#include "shell.h"
void start_input(char style,const char *image);
void stop_input(void);
void observe_launch(bool begin);
void pump_input(double now,double top);

NSImage *surface_image(const uint8_t *data,int pixels,int side);
