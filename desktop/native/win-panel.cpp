#define UNICODE
#include "win-view.h"
#include <windowsx.h>
#include <mmsystem.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>

namespace {
struct Paint{HDC dc;double scale;HFONT fonts[2][48];int clip;};
double scale=1;
unsigned char *sound;
bool tracking,hand;
int px(double n){return (int)lround(n*scale);}
COLORREF rgb(uint32_t color){return RGB((color>>16)&255,(color>>8)&255,color&255);}
void picture(HDC dc,const RECT &r,const uint8_t *data,unsigned width,unsigned height){
    if(!width||!height||!data)return;
    BITMAPINFO info={};info.bmiHeader.biSize=sizeof(BITMAPINFOHEADER);
    info.bmiHeader.biWidth=(LONG)width;info.bmiHeader.biHeight=-(LONG)height;
    info.bmiHeader.biPlanes=1;info.bmiHeader.biBitCount=32;
    void *raw=nullptr;
    HBITMAP bmp=CreateDIBSection(dc,&info,DIB_RGB_COLORS,&raw,nullptr,0);
    if(!bmp)return;
    auto dst=(uint8_t*)raw;
    for(unsigned i=0;i<width*height;++i,dst+=4,data+=4){
        for(int j=0;j<3;j++)dst[j]=(BYTE)((data[2-j]*data[3]+127)/255);
        dst[3]=data[3];
    }
    HDC temp=CreateCompatibleDC(dc);auto prev=SelectObject(temp,bmp);
    BLENDFUNCTION alpha={AC_SRC_OVER,0,255,AC_SRC_ALPHA};
    AlphaBlend(dc,r.left,r.top,r.right-r.left,r.bottom-r.top,temp,0,0,(int)width,(int)height,alpha);
    SelectObject(temp,prev);DeleteDC(temp);DeleteObject(bmp);
}
}
const wchar_t *panel_font(void){
    static const wchar_t *selected=nullptr;
    if(selected)return selected;
    const wchar_t *faces[]={L"Microsoft YaHei UI",L"Microsoft YaHei",L"Noto Sans CJK SC",L"SimSun"};
    HDC dc=GetDC(panel);
    for(auto face:faces){
        HFONT font=CreateFontW(-16,0,0,0,400,0,0,0,DEFAULT_CHARSET,0,0,0,0,face);
        auto prev=SelectObject(dc,font);
        WORD glyph=0xffff;
        DWORD result=GetGlyphIndicesW(dc,L"作",1,&glyph,GGI_MARK_NONEXISTING_GLYPHS);
        SelectObject(dc,prev);DeleteObject(font);
        if(result!=GDI_ERROR&&glyph&&glyph!=0xffff){selected=face;break;}
    }
    ReleaseDC(panel,dc);
    if(!selected)selected=faces[0];
    return selected;
}
void play_audio(const uint8_t *data,size_t count){
    if(sound){PlaySoundW(nullptr,nullptr,0);free(sound);sound=nullptr;}
    if(!data||!count)return;
    sound=(unsigned char*)malloc(count);
    if(!sound)return;
    memcpy(sound,data,count);
    if(!PlaySoundW((LPCWSTR)sound,nullptr,SND_ASYNC|SND_MEMORY|SND_NODEFAULT))a2c_message("silent");
}
unsigned physical_side(unsigned side){return side;}
void draw_item(void *ctx,uint32_t kind,const Box *b,uint32_t color,int size,uint32_t style,
               const char *text,const uint8_t *data,uint32_t width,uint32_t height){
    Paint &p=*(Paint*)ctx;HDC dc=p.dc;
    RECT r={px(b->x),px(b->y),px(b->x+b->w),px(b->y+b->h)};
    COLORREF ink=rgb(color);
    switch(kind){
    case 0:{
        if(b->w<=0||b->h<=0)break;
        HPEN rim=style>1?CreatePen(PS_SOLID,px(style),ink):nullptr;
        auto pen=SelectObject(dc,rim?(HGDIOBJ)rim:GetStockObject(style?DC_PEN:NULL_PEN));
        auto brush=SelectObject(dc,GetStockObject(style?NULL_BRUSH:DC_BRUSH));
        SetDCPenColor(dc,ink);SetDCBrushColor(dc,ink);
        if(2*size>=b->w&&2*size>=b->h&&size)Ellipse(dc,r.left,r.top,r.right,r.bottom);
        else if(size>0)RoundRect(dc,r.left,r.top,r.right,r.bottom,px(size*2),px(size*2));
        else Rectangle(dc,r.left,r.top,r.right,r.bottom);
        SelectObject(dc,brush);SelectObject(dc,pen);if(rim)DeleteObject(rim);break;
    }
    case 1:{
        if(!*text||size<1||size>=48)break;
        const bool bold=(style&4)!=0;
        auto &font=p.fonts[bold][size];
        if(!font)font=CreateFontW(-px(size),0,0,0,bold?600:400,0,0,0,DEFAULT_CHARSET,
            OUT_DEFAULT_PRECIS,CLIP_DEFAULT_PRECIS,CLEARTYPE_QUALITY,DEFAULT_PITCH,panel_font());
        auto prev=SelectObject(dc,font);
        SetTextColor(dc,ink);
        wchar_t *label=wide(text);
        UINT flags=DT_END_ELLIPSIS|DT_SINGLELINE|DT_VCENTER|DT_NOPREFIX|
            (style&1?DT_CENTER:style&2?DT_RIGHT:DT_LEFT);
        if(label)DrawTextW(dc,label,-1,&r,flags);
        free(label);SelectObject(dc,prev);break;
    }
    case 2:picture(dc,r,data,width,height);break;
    case 3:p.clip=SaveDC(dc);IntersectClipRect(dc,r.left,r.top,r.right,r.bottom);break;
    case 4:if(p.clip){RestoreDC(dc,p.clip);p.clip=0;}break;
    case 5:{
        auto pen=CreatePen(PS_SOLID,px(size),ink);auto old=SelectObject(dc,pen);
        MoveToEx(dc,r.left,r.top,nullptr);LineTo(dc,px(b->w),px(b->h));
        SelectObject(dc,old);DeleteObject(pen);break;
    }
    }
}
void paint_panel(void){
    PAINTSTRUCT ps;HDC screen=BeginPaint(panel,&ps);
    RECT r;GetClientRect(panel,&r);
    if(r.right>0&&r.bottom>0){
        HDC dc=CreateCompatibleDC(screen);
        auto bitmap=CreateCompatibleBitmap(screen,r.right,r.bottom);
        auto old=SelectObject(dc,bitmap);
        SetBkMode(dc,TRANSPARENT);
        FillRect(dc,&r,(HBRUSH)(COLOR_WINDOW+1));
        Paint p={};p.dc=dc;p.scale=scale;
        a2c_paint(&p);
        BitBlt(screen,0,0,r.right,r.bottom,dc,0,0,SRCCOPY);
        SelectObject(dc,old);DeleteObject(bitmap);DeleteDC(dc);
        for(auto &sizes:p.fonts)for(auto font:sizes)if(font)DeleteObject(font);
    }
    EndPaint(panel,&ps);
}
void poll_panel(void){
    RECT r={};GetClientRect(panel,&r);
    const bool visible=IsWindowVisible(panel)&&!IsIconic(panel);
    double next=GetDpiForWindow(panel)/96.0;
    if(r.right>0&&r.bottom>0){
        next=fmin(next,fmin(r.right/812.,r.bottom/580.));
        if(next>.05)scale=next;
    }
    if(a2c_poll(frame_time_ms(),(int)lround(r.right/scale),(int)lround(r.bottom/scale),visible))
        InvalidateRect(panel,nullptr,FALSE);
    dispatch();
}
bool panel_message(HWND hwnd,UINT msg,WPARAM wp,LPARAM lp){
    if(hwnd!=panel)return false;
    POINT pt={GET_X_LPARAM(lp),GET_Y_LPARAM(lp)};
    unsigned kind=0;double arg=0;
    switch(msg){
        case WM_ERASEBKGND:return true;
        case WM_PAINT:paint_panel();return true;
        case WM_DROPFILES:drop_files((HDROP)wp);dispatch();return true;
        case WM_MOUSEMOVE:
            if(!tracking){
                TRACKMOUSEEVENT event={sizeof event,TME_LEAVE,panel,0};
                tracking=TrackMouseEvent(&event)!=0;
            }
            break;
        case WM_LBUTTONDOWN:kind=1;SetCapture(panel);break;
        case WM_LBUTTONUP:kind=2;ReleaseCapture();break;
        case WM_RBUTTONDOWN:kind=3;break;
        case WM_RBUTTONUP:kind=4;break;
        case WM_MBUTTONDOWN:kind=5;break;
        case WM_MBUTTONUP:kind=6;break;
        case WM_MOUSEWHEEL:kind=7;arg=-GET_WHEEL_DELTA_WPARAM(wp)/120.;ScreenToClient(panel,&pt);break;
        case WM_MOUSELEAVE:tracking=false;if(GetCapture()==panel)return true;kind=8;pt.x=pt.y=-1;break;
        case WM_SETCURSOR:
            if(LOWORD(lp)==HTCLIENT){SetCursor(LoadCursorW(nullptr,hand?IDC_HAND:IDC_ARROW));return true;}
            return false;
        case WM_KEYDOWN:
            kind=9;
            if(wp==VK_TAB)arg=(GetKeyState(VK_SHIFT)&0x8000)?2:1;
            else if(wp==VK_RETURN||wp==VK_SPACE)arg=3;
            else if(wp==VK_ESCAPE)arg=4;
            else if(wp==VK_PRIOR||wp==VK_UP)arg=5;
            else if(wp==VK_NEXT||wp==VK_DOWN)arg=6;
            else if(wp==VK_LEFT||wp==VK_RIGHT)arg=wp==VK_LEFT?10:11;
            else if(wp==VK_HOME)arg=12;
            else if(GetKeyState(VK_CONTROL)&0x8000)arg=wp=='O'?7:wp=='S'?8:wp=='Z'?9:0;
            if(!arg)return false;
            break;
        default:return false;
    }
    hand=a2c_event(kind,pt.x/scale,pt.y/scale,arg,frame_time_ms());
    if(kind==0)SetCursor(LoadCursorW(nullptr,hand?IDC_HAND:IDC_ARROW));
    dispatch();if(kind)poll_panel();
    return true;
}
