#define UNICODE
#include "win-view.h"
#include <windowsx.h>
#include <objidl.h>
#include <gdiplus.h>
#include <mmsystem.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>

namespace {
struct Paint{
    HDC dc;
    HFONT fonts[2][48];
    int clip;
    Gdiplus::FontFamily family{panel_font()};
};
double scale=1;
unsigned char *sound;
bool tracking,hand;
int px(double n){return (int)lround(n*scale);}
COLORREF rgb(uint32_t color){return RGB((color>>16)&255,(color>>8)&255,color&255);}
// AppKit fills at pixel boundaries and antialiases paths. The classic GDI
// RoundRect instead omits the last row and column and has jagged corners.
// Scope Graphics to a single item so DrawText and the DC clip stay valid.
void path(HDC dc,const RECT &r,uint32_t color,int radius,unsigned stroke){
    using namespace Gdiplus;
    if(!radius&&!stroke){
        SetDCBrushColor(dc,rgb(color));
        FillRect(dc,&r,(HBRUSH)GetStockObject(DC_BRUSH));
        return;
    }
    RECT clip;GetClipBox(dc,&clip);
    Graphics g(dc);
    g.SetClip(Rect(clip.left,clip.top,clip.right-clip.left,clip.bottom-clip.top));
    g.SetSmoothingMode(SmoothingModeAntiAlias);
    g.SetPixelOffsetMode(PixelOffsetModeHalf);
    const int w=r.right-r.left,h=r.bottom-r.top,d=px(2*radius);
    GraphicsPath p;
    if(!radius)p.AddRectangle(Rect(r.left,r.top,w,h));
    else if(d>=w&&d>=h)p.AddEllipse(r.left,r.top,w,h);
    else{
        const int a=d<w?d:w,b=d<h?d:h;
        p.AddArc(r.left,r.top,a,b,180.f,90.f);
        p.AddArc(r.right-a,r.top,a,b,270.f,90.f);
        p.AddArc(r.right-a,r.bottom-b,a,b,0.f,90.f);
        p.AddArc(r.left,r.bottom-b,a,b,90.f,90.f);
        p.CloseFigure();
    }
    const Color c(0xff000000u|color);
    if(stroke){Pen pen(c,(REAL)(stroke*scale));g.DrawPath(&pen,&p);}
    else{SolidBrush brush(c);g.FillPath(&brush,&p);}
}
void picture(HDC dc,const RECT &r,const uint8_t *data,unsigned width,unsigned height){
    using namespace Gdiplus;
    if(!width||!height||!data)return;
    auto raw=(BYTE*)malloc(width*height*4);
    if(!raw)return;
    for(unsigned i=0;i<width*height;++i,data+=4){
        BYTE *dst=raw+i*4;
        for(int j=0;j<3;j++)dst[j]=(BYTE)((data[2-j]*data[3]+127)/255);
        dst[3]=data[3];
    }
    {
        Bitmap image((INT)width,(INT)height,(INT)width*4,PixelFormat32bppPARGB,raw);
        Graphics g(dc);
        g.SetPixelOffsetMode(PixelOffsetModeHalf);
        // In particular, sample the shared 2x illustration with a low-pass
        // filter on standard displays, instead of AlphaBlend's point resize.
        const int w=r.right-r.left,h=r.bottom-r.top;
        if(w<(int)width)g.SetInterpolationMode(InterpolationModeHighQualityBicubic);
        else if(w>(int)width)g.SetInterpolationMode(InterpolationModeBilinear);
        else g.SetInterpolationMode(InterpolationModeNearestNeighbor);
        g.DrawImage(&image,r.left,r.top,w,h);
    }
    free(raw);
}
// Keep the shared layout in device-independent units. Classic DrawText can
// snap CJK glyphs to embedded bitmap strikes, even with smoothing enabled.
bool paint_label(Paint &p,const RECT &r,const wchar_t *label,int size,unsigned style,uint32_t color){
    using namespace Gdiplus;
    if(!p.family.IsAvailable())return false;
    const bool bold=(style&4)!=0;
    // Match the advance of the semibold AppKit headings at the same scale.
    const int em=bold&&size>=18?size-1:size;
    Font font(&p.family,(REAL)(em*scale),bold?FontStyleBold:FontStyleRegular,UnitPixel);
    if(!font.IsAvailable())return false;
    RECT clip;GetClipBox(p.dc,&clip);
    Graphics g(p.dc);
    g.SetClip(Rect(clip.left,clip.top,clip.right-clip.left,clip.bottom-clip.top));
    g.SetTextRenderingHint(TextRenderingHintAntiAlias);
    StringFormat format(StringFormat::GenericTypographic());
    format.SetFormatFlags(StringFormatFlagsNoWrap);
    format.SetAlignment(style&1?StringAlignmentCenter:style&2?StringAlignmentFar:StringAlignmentNear);
    format.SetLineAlignment(StringAlignmentCenter);
    format.SetTrimming(StringTrimmingEllipsisCharacter);
    SolidBrush brush(Color(0xff000000u|color));
    RectF box((REAL)r.left,(REAL)r.top,(REAL)(r.right-r.left),(REAL)(r.bottom-r.top));
    return g.DrawString(label,-1,&font,box,&format,&brush)==Ok;
}
// GDI fallback for fonts or styles unsupported by GDI+.
HFONT label_font(HDC dc,int size,bool bold){
    const auto make=[&](int em){
        return CreateFontW(-em,0,0,0,bold?600:400,0,0,0,DEFAULT_CHARSET,
            OUT_DEFAULT_PRECIS,CLIP_DEFAULT_PRECIS,ANTIALIASED_QUALITY,DEFAULT_PITCH,panel_font());
    };
    // Match a full-width ideograph to the layout's logical em. Windows may
    // report a wider advance for a requested height depending on the CJK font.
    const int em=px(size);
    HFONT font=make(em);
    auto old=SelectObject(dc,font);
    SIZE glyph={};
    GetTextExtentPoint32W(dc,L"作",1,&glyph);
    SelectObject(dc,old);
    if(glyph.cx>0&&abs(glyph.cx-em)>1){
        HFONT adjusted=make(MulDiv(em,em,glyph.cx));
        if(adjusted){DeleteObject(font);font=adjusted;}
    }
    return font;
}
}
bool open_graphics(ULONG_PTR *token){
    Gdiplus::GdiplusStartupInput input;
    return Gdiplus::GdiplusStartup(token,&input,nullptr)==Gdiplus::Ok;
}
void close_graphics(ULONG_PTR token){Gdiplus::GdiplusShutdown(token);}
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
    case 0:
        if(r.right>r.left&&r.bottom>r.top)path(dc,r,color,size,style);
        break;
    case 1:{
        if(!*text||size<1||size>=48)break;
        wchar_t *label=wide(text);
        if(!label)break;
        if(paint_label(p,r,label,size,style,color)){free(label);break;}
        const bool bold=(style&4)!=0;
        auto &font=p.fonts[bold][size];
        if(!font)font=label_font(dc,size,bold);
        auto prev=SelectObject(dc,font);
        SetTextColor(dc,ink);
        UINT flags=DT_END_ELLIPSIS|DT_SINGLELINE|DT_VCENTER|DT_NOPREFIX|
            (style&1?DT_CENTER:style&2?DT_RIGHT:DT_LEFT);
        DrawTextW(dc,label,-1,&r,flags);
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
        const RECT d=IsRectEmpty(&ps.rcPaint)?r:ps.rcPaint;
        IntersectClipRect(dc,d.left,d.top,d.right,d.bottom);
        FillRect(dc,&d,(HBRUSH)(COLOR_WINDOW+1));
        Paint p={};p.dc=dc;
        Box dirty={(int)floor(d.left/scale),(int)floor(d.top/scale),
            (int)ceil((d.right-d.left)/scale),(int)ceil((d.bottom-d.top)/scale)};
        a2c_paint(&p,dirty);
        BitBlt(screen,d.left,d.top,d.right-d.left,d.bottom-d.top,dc,d.left,d.top,SRCCOPY);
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
    const Box dirty=a2c_poll(frame_time_ms(),(int)lround(r.right/scale),(int)lround(r.bottom/scale),visible);
    if(dirty.w>0&&dirty.h>0){
        RECT area={px(dirty.x),px(dirty.y),px(dirty.x+dirty.w),px(dirty.y+dirty.h)};
        InvalidateRect(panel,dirty.x||dirty.y?&area:nullptr,FALSE);
    }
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
        case WM_LBUTTONUP:kind=2;if(!(wp&(MK_MBUTTON|MK_RBUTTON)))ReleaseCapture();break;
        case WM_RBUTTONDOWN:kind=3;SetCapture(panel);break;
        case WM_RBUTTONUP:kind=4;if(!(wp&(MK_MBUTTON|MK_LBUTTON)))ReleaseCapture();break;
        case WM_MBUTTONDOWN:kind=5;SetCapture(panel);break;
        case WM_MBUTTONUP:kind=6;if(!(wp&(MK_LBUTTON|MK_RBUTTON)))ReleaseCapture();break;
        case WM_MOUSEHWHEEL:kind=14;arg=GET_WHEEL_DELTA_WPARAM(wp);ScreenToClient(panel,&pt);break;
        case WM_MOUSEWHEEL:kind=13;arg=-GET_WHEEL_DELTA_WPARAM(wp);ScreenToClient(panel,&pt);break;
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
            else if(GetKeyState(VK_CONTROL)&0x8000)arg=wp=='O'?7:wp=='S'?8:0;
            if(!arg)return false;
            break;
        default:return false;
    }
    hand=a2c_event(kind,pt.x/scale,pt.y/scale,arg,frame_time_ms());
    if(kind==0)SetCursor(LoadCursorW(nullptr,hand?IDC_HAND:IDC_ARROW));
    dispatch();if(kind)poll_panel();
    return true;
}
