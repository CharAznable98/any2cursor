#pragma once
#include <windows.h>
extern "C" {
#include "shell.h"
}
enum { PATH_CAPACITY=4096 };
extern HWND panel;
extern wchar_t folder[PATH_CAPACITY];
extern wchar_t dataRoot[PATH_CAPACITY];
extern bool inDialog;
extern wchar_t works[PATH_CAPACITY];
bool init_data(void);
bool verify_resources(const wchar_t *base);
bool join_path(wchar_t *result,const wchar_t *dir,const wchar_t *leaf);
