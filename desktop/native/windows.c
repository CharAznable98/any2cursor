// This process owns the temporary cursor handles and outlives a broken parent
// pipe long enough to restore them. It never hooks the keyboard or eats input.
#define WIN32_LEAN_AND_MEAN
#define _WIN32_WINNT 0x0a00
#include <windows.h>
#include "win-clock.h"
#include "shell.h"
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>

static HANDLE input, output, queued;
static CRITICAL_SECTION lock;
static unsigned head, count;
static volatile LONG closed;
static char lines[512][112];
static ULONGLONG lastPing;
static POINT lastPoint;
static BOOL havePoint;
static unsigned held;

static DWORD WINAPI writer(LPVOID unused) {
    (void)unused;
    char line[112];
    for (;;) {
        WaitForSingleObject(queued, INFINITE);
        for (;;) {
            EnterCriticalSection(&lock);
            if (!count) { LeaveCriticalSection(&lock); break; }
            memcpy(line, lines[head], sizeof line);
            head = (head + 1) % 512;
            count--;
            LeaveCriticalSection(&lock);
            DWORD len = (DWORD)strlen(line), written;
            if (!WriteFile(output, line, len, &written, NULL) || written != len) {
                InterlockedExchange(&closed, 1);
                return 0;
            }
        }
    }
}

static void sendLine(const char *line) {
    EnterCriticalSection(&lock);
    if (count == 512) {
        head = 0; count = 1;
        strcpy(lines[0], "reset\n");
    }
    strcpy(lines[(head + count++) % 512], line);
    LeaveCriticalSection(&lock);
    SetEvent(queued);
}

static void event(const char *kind, POINT p, int delta) {
    char line[112];
    snprintf(line, sizeof line, "%s %ld %ld %u %d %.3f\n", kind, p.x, p.y, held, delta, frame_time_ms());
    sendLine(line);
}

static void move(POINT p) {
    if (!havePoint || p.x != lastPoint.x || p.y != lastPoint.y) {
        havePoint = TRUE;
        lastPoint = p;
        event("motion", p, 0);
    }
}

static void mouse(const RAWMOUSE *m) {
    POINT p;
    if (!GetCursorPos(&p)) return;
    // A device can keep reporting movement against a display edge. These
    // samples update LASTINPUTINFO but should never extend a motion gesture.
    if (!m->usButtonFlags && havePoint && p.x == lastPoint.x && p.y == lastPoint.y) {
        static ULONGLONG notified;
        ULONGLONG now = GetTickCount64();
        if (now - notified >= 80) {
            notified = now;
            sendLine("activity\n");
        }
        return;
    }
    move(p);
    const USHORT f = m->usButtonFlags;
    const BOOL swap = GetSystemMetrics(SM_SWAPBUTTON);
    const USHORT left = swap ? RI_MOUSE_RIGHT_BUTTON_DOWN : RI_MOUSE_LEFT_BUTTON_DOWN;
    const USHORT right = swap ? RI_MOUSE_LEFT_BUTTON_DOWN : RI_MOUSE_RIGHT_BUTTON_DOWN;
    if (f & left) { held |= 1; event("leftDown", p, 0); }
    if (f & (left << 1)) { held &= ~1u; event("leftUp", p, 0); }
    if (f & right) { held |= 2; event("rightDown", p, 0); }
    if (f & (right << 1)) { held &= ~2u; event("rightUp", p, 0); }
    if (f & RI_MOUSE_MIDDLE_BUTTON_DOWN) { held |= 4; event("middleDown", p, 0); }
    if (f & RI_MOUSE_MIDDLE_BUTTON_UP) { held &= ~4u; event("middleUp", p, 0); }
    if (f & RI_MOUSE_WHEEL) event("wheelWin", p, -(SHORT)m->usButtonData);
    if (f & RI_MOUSE_HWHEEL) event("wheelWinX", p, (SHORT)m->usButtonData);
}

// Standard shared cursor roles only. The OS takes ownership on success.
static const WORD roles[] = {32512,32513,32514,32515,32516,32642,32643,32644,32645,32646,32648,32649,32650,32651};
#define ROLE_COUNT (sizeof(roles)/sizeof(roles[0]))
static HCURSOR saved[ROLE_COUNT];
static BOOL replaced[ROLE_COUNT];
static char current = 'S';
static BYTE custom[CURSOR_BYTES];
static unsigned custom_left;
static DWORD hot(char design,unsigned k,LONG size){
    return design=='U'?(DWORD)custom[k]*(DWORD)size/32:(DWORD)size/2;
}

static BOOL restore(void) {
    BOOL ok = TRUE;
    for (unsigned i=0; i<ROLE_COUNT; i++) {
        if (saved[i] && replaced[i]) {
            if (!SetSystemCursor(saved[i], roles[i])) {
                DestroyCursor(saved[i]);
                ok = FALSE;
            }
        } else if (saved[i]) DestroyCursor(saved[i]);
        saved[i] = NULL;
        replaced[i] = FALSE;
    }
    current = 'S';
    return ok || SystemParametersInfoW(SPI_SETCURSORS, 0, NULL, 0);
}

static DWORD pixel(double x, double y, char style, WORD role) {
    const double r = sqrt(x*x+y*y);
    const double ax = fabs(x), ay = fabs(y);
    const DWORD dark = 0xff283534, paper = 0xffffffff;
    DWORD color = role == 32649 ? 0xff37c495 :
        (role == 32514 || role == 32650) ? 0xffa688ed :
        role == 32648 ? 0xffef6464 : 0xffff8d39;
    DWORD out = 0;
    if (style == 'A') {
        if (r <= 9) out = dark;
        if (r <= 8.3) out = paper;
        if (r <= 7.1) out = color;
        if ((x+2.8)*(x+2.8)+(y+3)*(y+3)<2.5) out = paper;
    } else {
        if (r <= 11 && (ax <= 2.1 || ay <= 2.1 || (r>4 && r<8))) out = paper;
        if (r <= 10 && (ax <= 1 || ay <= 1 || (r>5 && r<7))) out = dark;
        if (r <= 4.5) out = color;
    }
    if (r <= 1.3) out = dark;
    if (role == 32513 && ((ax<1.1 && ay<12) || (ax<4 && fabs(ay-11)<1))) out = dark;
    if (role == 32648 && fabs(x-y)<1.5 && r<8) out = dark;
    if ((role == 32644 && ax<1 && ay<12) || (role == 32645 && ay<1 && ax<12) ||
        (role == 32642 && fabs(x-y)<1.5 && r<12) || (role == 32643 && fabs(x+y)<1.5 && r<12) ||
        (role == 32646 && (ax<1 || ay<1) && r<12)) out = dark;
    return out;
}

// Supersample to premultiplied BGRA. Both styles share the true click hotspot.
static HCURSOR makeCursor(char style, WORD role) {
    const int size = max(24, min(128, GetSystemMetrics(SM_CXCURSOR)));
    BITMAPINFO info = {0};
    info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
    info.bmiHeader.biWidth = size;
    info.bmiHeader.biHeight = -size;
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    void *data = NULL;
    HBITMAP color = CreateDIBSection(NULL, &info, DIB_RGB_COLORS, &data, NULL, 0);
    if (!color) return NULL;
    for (int y=0; y<size; y++) for (int x=0; x<size; x++) {
        if(style=='U'){
            int src=(y*32/size)*32+x*32/size;
            memcpy((BYTE *)data+4*(y*size+x),custom+2+4*src,4);
            continue;
        }
        unsigned b=0,g=0,r=0,a=0;
        for (int i=0; i<4; i++) for (int j=0; j<4; j++) {
            DWORD v = pixel((x-size/2+(i-1.5)/4)*32/size, (y-size/2+(j-1.5)/4)*32/size, style, role);
            b+=v&255; g+=(v>>8)&255; r+=(v>>16)&255; a+=v>>24;
        }
        ((DWORD*)data)[y*size+x] = (a/16<<24)|(r/16<<16)|(g/16<<8)|b/16;
    }
    BYTE zeros[128*128/8] = {0};
    HBITMAP mask = CreateBitmap(size,size,1,1,zeros);
    ICONINFO icon = {FALSE, hot(style,0,size), hot(style,1,size), mask, color};
    HCURSOR result = mask ? CreateIconIndirect(&icon) : NULL;
    if (mask) DeleteObject(mask);
    DeleteObject(color);
    return result;
}

// Both built-in designs are color cursors with a centered click hotspot.
// Some desktop environments acknowledge SetSystemCursor but ignore it.
// Check the shared arrow, not the foreground app's possibly private cursor.
static BOOL hasHotspot(HCURSOR cursor,char design) {
    ICONINFO icon = {0};
    BITMAP bitmap = {0};
    if (!cursor || !GetIconInfo(cursor, &icon)) return FALSE;
    BOOL ok = !icon.fIcon && icon.hbmColor &&
        GetObjectW(icon.hbmColor, sizeof bitmap, &bitmap) == sizeof bitmap &&
        bitmap.bmWidth > 0 && bitmap.bmHeight > 0 &&
        labs((LONG)icon.xHotspot - (LONG)hot(design,0,bitmap.bmWidth)) <= 1 &&
        labs((LONG)icon.yHotspot - (LONG)hot(design,1,bitmap.bmHeight)) <= 1;
    if (icon.hbmColor) DeleteObject(icon.hbmColor);
    if (icon.hbmMask) DeleteObject(icon.hbmMask);
    return ok;
}

static void style(char next) {
    // A rejected change restores 'S' internally. A subsequent user request
    // for 'S' must still clear the warning in the control panel.
    if (next == current && next!='U') {
        sendLine(current == 'S' ? "system\n" : "styled\n");
        return;
    }
    BOOL ok = restore();
    if (ok && next != 'S') {
        for (unsigned i=0; i<ROLE_COUNT; i++) {
            HCURSOR old = LoadCursorW(NULL, MAKEINTRESOURCEW(roles[i]));
            if (!old) { ok=FALSE; break; }
            saved[i] = CopyImage(old, IMAGE_CURSOR, 0, 0, 0);
            if (!saved[i]) { ok=FALSE; break; }
            HCURSOR replacement = makeCursor(next, roles[i]);
            if (!replacement || !SetSystemCursor(replacement, roles[i])) {
                if (replacement) DestroyCursor(replacement);
                ok=FALSE; break;
            }
            replaced[i]=TRUE;
            if (roles[i] == 32512 && !hasHotspot(LoadCursorW(NULL, MAKEINTRESOURCEW(roles[i])),next)) {
                ok=FALSE;
                break;
            }
        }
        if (ok) current=next;
        else restore();
    }
    sendLine(ok ? (current=='S' ? "system\n" : "styled\n") : "blocked\n");
}

static BOOL pump(void) {
    DWORD available, length;
    char bytes[CURSOR_BYTES+128];
    if (InterlockedCompareExchange(&closed,0,0) ||
        !PeekNamedPipe(input, NULL, 0, NULL, &available, NULL)) return FALSE;
    if (available) {
        if (!ReadFile(input, bytes, min(available,sizeof bytes), &length,NULL) || !length) return FALSE;
        lastPing = GetTickCount64();
        for (DWORD i=0; i<length; i++) {
            char c=bytes[i];
            // A style update can cross pipe reads. Its bytes are never commands.
            if(custom_left){
                custom[CURSOR_BYTES-custom_left]=(BYTE)c;
                if(--custom_left==0)style(custom[0]<32&&custom[1]<32?'U':'S');
                continue;
            }
            if(c=='U'){custom_left=CURSOR_BYTES;continue;}
            if (c=='Q') return FALSE;
            if (c=='A'||c=='X'||c=='S') style(c);
        }
    }
    return GetTickCount64() - lastPing < 5000;
}

static LRESULT CALLBACK receiveMouse(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    if (msg==WM_INPUT) {
        RAWINPUT data;
        UINT n=sizeof data;
        if (GetRawInputData((HRAWINPUT)lp, RID_INPUT, &data, &n, sizeof(RAWINPUTHEADER)) != (UINT)-1 &&
            data.header.dwType==RIM_TYPEMOUSE) mouse(&data.data.mouse);
    } else if (msg==WM_TIMER) {
        if (!pump()) { restore(); PostQuitMessage(0); return 0; }
        POINT p;
        if (GetCursorPos(&p)) move(p);
        else if (havePoint) {
            havePoint=FALSE; held=0;
            sendLine("reset\n");
            style('S');
        }
    } else if (msg==WM_ENDSESSION || msg==WM_CLOSE || msg==WM_DESTROY) {
        restore(); PostQuitMessage(0); return 0;
    }
    return DefWindowProcW(hwnd,msg,wp,lp);
}

int run_mouse_worker(void) {
    input=GetStdHandle(STD_INPUT_HANDLE); output=GetStdHandle(STD_OUTPUT_HANDLE);
    if (GetFileType(input)!=FILE_TYPE_PIPE || GetFileType(output)!=FILE_TYPE_PIPE) return 1;
    InitializeCriticalSection(&lock);
    queued=CreateEventW(NULL,FALSE,FALSE,NULL);
    if (!queued || !CreateThread(NULL,0,writer,NULL,0,NULL)) return 2;
    WNDCLASSW wc={0};
    wc.hInstance=GetModuleHandleW(NULL); wc.lpfnWndProc=receiveMouse; wc.lpszClassName=L"Any2Cursor.Mouse";
    if (!RegisterClassW(&wc)) return 3;
    HWND hwnd=CreateWindowExW(0,wc.lpszClassName,L"",0,0,0,0,0,HWND_MESSAGE,NULL,wc.hInstance,NULL);
    if (!hwnd) return 4;
    RAWINPUTDEVICE device={1,2,RIDEV_INPUTSINK,hwnd};
    if (!RegisterRawInputDevices(&device,1,sizeof device)) return 5;
    lastPing=GetTickCount64();
    if (!SetTimer(hwnd,1,16,NULL)) return 6;
    sendLine("ready\n");
    MSG msg;
    while (GetMessageW(&msg,NULL,0,0)>0) DispatchMessageW(&msg);
    restore();
    return 0;
}
