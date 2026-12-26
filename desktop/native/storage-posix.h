#pragma once
#include "shell.h"
void set_library(const char *directory);
bool save_bytes(const char *path,const unsigned char *data,size_t size,bool exclusive);
bool save_folder(const char *parent,const unsigned char *data,size_t size,size_t split);
