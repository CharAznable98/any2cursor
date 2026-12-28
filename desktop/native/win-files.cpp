#define UNICODE
#include "win-view.h"
#include <bcrypt.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <commdlg.h>
#include <stdio.h>
#include <stdlib.h>
#include <wchar.h>

wchar_t dataRoot[PATH_CAPACITY];
wchar_t works[PATH_CAPACITY];
bool inDialog;

bool join_path(wchar_t *result,const wchar_t *dir,const wchar_t *leaf){
    int n=swprintf(result,PATH_CAPACITY,L"%ls\\%ls",dir,leaf);
    return n>0&&n<PATH_CAPACITY;
}
static bool directory(const wchar_t *dir){
    if(CreateDirectoryW(dir,nullptr))return true;
    DWORD attr=GetFileAttributesW(dir);
    return attr!=INVALID_FILE_ATTRIBUTES&&(attr&FILE_ATTRIBUTE_DIRECTORY)&&!(attr&FILE_ATTRIBUTE_REPARSE_POINT);
}
bool init_data(void){
    wchar_t base[MAX_PATH],path[PATH_CAPACITY];
    if(FAILED(SHGetFolderPathW(nullptr,CSIDL_APPDATA|CSIDL_FLAG_CREATE,nullptr,0,base)))return false;
    return join_path(dataRoot,base,L"Any2Cursor")&&directory(dataRoot)&&
        join_path(works,dataRoot,L"works")&&directory(works)&&
        join_path(path,works,L"models")&&directory(path)&&
        join_path(path,works,L"manifests")&&directory(path);
}
// Use the standard per-user Startup folder. Leave an existing shortcut
// untouched if it points somewhere else (e.g. another installation).
enum LoginState login_item(int change){
    wchar_t startup[MAX_PATH],link[PATH_CAPACITY],app[PATH_CAPACITY];
    if(FAILED(SHGetFolderPathW(nullptr,CSIDL_STARTUP,nullptr,0,startup))||
       !join_path(link,startup,L"Any2Cursor.lnk")||!join_path(app,folder,L"Any2Cursor.exe"))return LOGIN_BLOCKED;
    DWORD attr=GetFileAttributesW(link);
    bool exists=attr!=INVALID_FILE_ATTRIBUTES;
    if(!exists&&GetLastError()!=ERROR_FILE_NOT_FOUND)return LOGIN_BLOCKED;
    if(!exists&&change<=0)return LOGIN_OFF;
    if(exists&&(attr&(FILE_ATTRIBUTE_REPARSE_POINT|FILE_ATTRIBUTE_DIRECTORY)))return LOGIN_BLOCKED;
    IShellLinkW *item=nullptr;
    if(FAILED(CoCreateInstance(CLSID_ShellLink,nullptr,CLSCTX_INPROC_SERVER,IID_IShellLinkW,(void**)&item)))
        return LOGIN_BLOCKED;
    IPersistFile *file=nullptr;
    enum LoginState result=LOGIN_BLOCKED;
    if(SUCCEEDED(item->QueryInterface(IID_IPersistFile,(void**)&file))){
        if(exists){
            wchar_t path[PATH_CAPACITY]={};
            if(SUCCEEDED(file->Load(link,STGM_READ))&&SUCCEEDED(item->GetPath(path,PATH_CAPACITY,nullptr,SLGP_RAWPATH))&&
               !lstrcmpiW(app,path))result=LOGIN_ON;
        }else if(change==1&&SUCCEEDED(item->SetPath(app))&&SUCCEEDED(item->SetWorkingDirectory(folder))&&
                 SUCCEEDED(file->Save(link,TRUE)))result=LOGIN_ON;
        file->Release();
    }
    item->Release();
    if(change==0&&result==LOGIN_ON)return DeleteFileW(link)?LOGIN_OFF:LOGIN_BLOCKED;
    return result;
}
static Result read_file(const wchar_t *path,unsigned char **bytes,size_t *size,size_t limit){
    HANDLE fd=CreateFileW(path,GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,
        FILE_FLAG_OPEN_REPARSE_POINT|FILE_FLAG_SEQUENTIAL_SCAN,nullptr);
    if(fd==INVALID_HANDLE_VALUE)return GetLastError()==ERROR_FILE_NOT_FOUND?MISSING:FAILURE;
    LARGE_INTEGER n;
    DWORD read=0;
    bool ok=GetFileType(fd)==FILE_TYPE_DISK&&GetFileSizeEx(fd,&n)&&n.QuadPart>0&&(size_t)n.QuadPart<=limit;
    if(ok){
        *size=(size_t)n.QuadPart;
        *bytes=(unsigned char*)malloc(*size);
        ok=*bytes&&ReadFile(fd,*bytes,(DWORD)*size,&read,nullptr)&&read==*size;
    }
    CloseHandle(fd);
    return ok?OK:FAILURE;
}
// Reject a helper from another build before enabling global input.
bool verify_resources(const wchar_t *base){
    struct Resource { const wchar_t *name; size_t length; unsigned char hash[32]; };
    static const Resource files[]={
        #include "resources.inc"
    };
    for(const auto &file:files){
        wchar_t path[PATH_CAPACITY];
        unsigned char hash[32],*data=nullptr;
        size_t size=0;
        bool ok=join_path(path,base,file.name)&&read_file(path,&data,&size,file.length)==OK&&
            size==file.length&&BCryptHash(BCRYPT_SHA256_ALG_HANDLE,nullptr,0,data,(ULONG)size,hash,sizeof hash)==0&&
            !memcmp(hash,file.hash,sizeof hash);
        free(data);
        if(!ok)return false;
    }
    return true;
}

char *utf8(const wchar_t *w){
    if(!w)return nullptr;
    int n=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,w,-1,nullptr,0,nullptr,nullptr);
    if(n<1)return nullptr;
    char *data=(char*)malloc((size_t)n);
    if(data)WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,w,-1,data,n,nullptr,nullptr);
    return data;
}
wchar_t *wide(const char *s){
    if(!s)return nullptr;
    int n=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,s,-1,nullptr,0);
    if(n<1)return nullptr;
    wchar_t *data=(wchar_t*)malloc((size_t)n*sizeof(wchar_t));
    if(data)MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,s,-1,data,n);
    return data;
}
void drop_files(HDROP drop){
    unsigned count=DragQueryFileW(drop,0xffffffff,nullptr,0);
    wchar_t files[PATH_CAPACITY*2+2]={};
    bool ok=count>0&&count<=2;
    for(unsigned i=0;ok&&i<count;i++){
        unsigned len=DragQueryFileW(drop,i,nullptr,0);
        if(i)wcscat(files,L"\n");
        ok=len>0&&len<PATH_CAPACITY&&DragQueryFileW(drop,i,files+wcslen(files),PATH_CAPACITY)==len;
    }
    DragFinish(drop);
    if(ok){char *data=utf8(files);a2c_drop(data);free(data);}
    else MessageBoxW(panel,L"请选择一个作品 ZIP，或一个 GLB 和可选的 JSON。",L"Any2Cursor",MB_OK);
}
static wchar_t *pick(const Request *r){
    const bool save=r->op==SAVE,folderMode=!strcmp(r->text,"folder"),json=!strcmp(r->text,"json"),zip=!strcmp(r->text,"zip");
    if(folderMode){
        IFileOpenDialog *picker=nullptr;
        if(FAILED(CoCreateInstance(CLSID_FileOpenDialog,nullptr,CLSCTX_INPROC_SERVER,IID_IFileOpenDialog,(void**)&picker)))return nullptr;
        IShellItem *result=nullptr;
        wchar_t *path=nullptr;
        if(SUCCEEDED(picker->SetOptions(FOS_PICKFOLDERS|FOS_FORCEFILESYSTEM|FOS_PATHMUSTEXIST))&&
           SUCCEEDED(picker->Show(panel))&&SUCCEEDED(picker->GetResult(&result))){
            PWSTR text=nullptr;
            if(SUCCEEDED(result->GetDisplayName(SIGDN_FILESYSPATH,&text))){path=_wcsdup(text);CoTaskMemFree(text);}
            result->Release();
        }
        picker->Release();return path;
    }
    const DWORD capacity=65536;
    wchar_t *paths=(wchar_t*)calloc(capacity,sizeof(wchar_t));
    if(!paths)return nullptr;
    OPENFILENAMEW ofn={};ofn.lStructSize=sizeof ofn;ofn.hwndOwner=panel;
    ofn.lpstrFile=paths;ofn.nMaxFile=capacity;
    ofn.Flags=OFN_EXPLORER|OFN_NOCHANGEDIR|OFN_PATHMUSTEXIST|OFN_HIDEREADONLY|OFN_DONTADDTORECENT;
    if(!save&&!json)ofn.Flags|=OFN_ALLOWMULTISELECT;
    ofn.lpstrFilter=json?L"互动清单 (*.json)\0*.json\0":!save?L"作品 (*.zip, *.glb, *.json)\0*.zip;*.glb;*.json\0":
        zip?L"作品 ZIP\0*.zip\0":L"模型 GLB\0*.glb\0";
    if(save){
        ofn.Flags|=OFN_OVERWRITEPROMPT;
        ofn.lpstrDefExt=json?L"json":zip?L"zip":L"glb";
        wcscpy(paths,json?L"manifest.json":zip?L"Any2Cursor.zip":L"model.glb");
        if(GetSaveFileNameW(&ofn))return paths;
    }else{
        ofn.Flags|=OFN_FILEMUSTEXIST;
        if(GetOpenFileNameW(&ofn)){
            const wchar_t *name=paths+wcslen(paths)+1;
            if(!*name)return paths;
            wchar_t *files=(wchar_t*)calloc(2*PATH_CAPACITY+2,sizeof(wchar_t));
            if(!files){free(paths);return nullptr;}
            unsigned count=0;
            while(*name){
                if(count)wcscat(files,L"\n");
                if(++count>2||!join_path(files+wcslen(files),paths,name)){
                    free(files);files=nullptr;
                    MessageBoxW(panel,L"请选择一个作品 ZIP，或一个 GLB 和可选的 JSON。",L"Any2Cursor",MB_OK);break;
                }
                name+=wcslen(name)+1;
            }
            free(paths);return files;
        }
    }
    free(paths);return nullptr;
}
static LRESULT CALLBACK prompt_proc(HWND w,UINT msg,WPARAM wp,LPARAM lp){
    if(msg==WM_CLOSE||(msg==WM_COMMAND&&(LOWORD(wp)==IDOK||LOWORD(wp)==IDCANCEL))){
        SetWindowLongPtrW(w,GWLP_USERDATA,msg==WM_CLOSE?IDCANCEL:LOWORD(wp));return 0;
    }
    return DefWindowProcW(w,msg,wp,lp);
}
static wchar_t *prompt(const wchar_t *title,const wchar_t *initial,bool multi){
    WNDCLASSW wc={};wc.lpszClassName=L"Any2Cursor.TextEntry";wc.hInstance=GetModuleHandleW(nullptr);
    wc.lpfnWndProc=prompt_proc;wc.hbrBackground=(HBRUSH)(COLOR_WINDOW+1);
    wc.hCursor=LoadCursorW(nullptr,IDC_ARROW);RegisterClassW(&wc);
    RECT p;GetWindowRect(panel,&p);
    const auto dip=[](int n){return MulDiv(n,(int)GetDpiForWindow(panel),96);};
    int width=multi?664:474,height=multi?458:122;
    const DWORD flags=WS_POPUP|WS_CAPTION|WS_SYSMENU|DS_MODALFRAME;
    RECT f={0,0,dip(width),dip(height)};
    AdjustWindowRectExForDpi(&f,flags,FALSE,WS_EX_DLGMODALFRAME,GetDpiForWindow(panel));
    int w=f.right-f.left,h=f.bottom-f.top;
    HWND box=CreateWindowExW(WS_EX_DLGMODALFRAME,wc.lpszClassName,title,flags,(p.left+p.right-w)/2,(p.top+p.bottom-h)/2,
        w,h,panel,nullptr,wc.hInstance,nullptr);
    if(!box)return nullptr;
    size_t n=wcslen(initial);
    auto crlf=(wchar_t*)calloc(2*n+1,sizeof(wchar_t));
    if(!crlf){DestroyWindow(box);return nullptr;}
    for(size_t i=0,j=0;i<n;i++){
        if(initial[i]==L'\n'&&(!i||initial[i-1]!=L'\r'))crlf[j++]=L'\r';
        crlf[j++]=initial[i];
    }
    HWND input=CreateWindowExW(WS_EX_CLIENTEDGE,L"EDIT",nullptr,WS_CHILD|WS_VISIBLE|WS_TABSTOP|ES_AUTOVSCROLL|ES_AUTOHSCROLL|
        (multi?WS_VSCROLL|WS_HSCROLL|ES_MULTILINE|ES_WANTRETURN:0),dip(16),dip(14),dip(width-32),dip(height-82),box,(HMENU)3,wc.hInstance,nullptr);
    HWND ok=CreateWindowW(L"BUTTON",L"确定",WS_CHILD|WS_VISIBLE|WS_TABSTOP|BS_DEFPUSHBUTTON,dip(width-116),dip(height-52),dip(100),dip(35),box,(HMENU)IDOK,wc.hInstance,nullptr);
    HWND cancel=CreateWindowW(L"BUTTON",L"取消",WS_CHILD|WS_VISIBLE|WS_TABSTOP,dip(width-225),dip(height-52),dip(100),dip(35),box,(HMENU)IDCANCEL,wc.hInstance,nullptr);
    HFONT font=CreateFontW(-dip(15),0,0,0,400,0,0,0,DEFAULT_CHARSET,0,0,CLEARTYPE_QUALITY,0,panel_font());
    SendMessageW(input,WM_SETFONT,(WPARAM)font,TRUE);SendMessageW(ok,WM_SETFONT,(WPARAM)font,TRUE);SendMessageW(cancel,WM_SETFONT,(WPARAM)font,TRUE);
    SendMessageW(input,EM_SETLIMITTEXT,131072,0);SetWindowTextW(input,crlf);free(crlf);
    EnableWindow(panel,FALSE);ShowWindow(box,SW_SHOW);SetFocus(input);
    if(!multi)SendMessageW(input,EM_SETSEL,0,-1);
    MSG m;
    while(!GetWindowLongPtrW(box,GWLP_USERDATA)&&IsWindow(box)){
        if(GetMessageW(&m,nullptr,0,0)<=0){PostQuitMessage(0);break;}
        if(m.message==WM_KEYDOWN){
            if(m.wParam==VK_ESCAPE){SendMessageW(box,WM_CLOSE,0,0);continue;}
            if(m.wParam==VK_RETURN&&(!multi||(GetKeyState(VK_CONTROL)&0x8000))){
                SendMessageW(box,WM_COMMAND,GetFocus()==cancel?IDCANCEL:IDOK,0);continue;
            }
            if(m.wParam=='A'&&(GetKeyState(VK_CONTROL)&0x8000)){SendMessageW(input,EM_SETSEL,0,-1);continue;}
        }
        if(!IsDialogMessageW(box,&m)){TranslateMessage(&m);DispatchMessageW(&m);}
    }
    wchar_t *value=nullptr;
    if(GetWindowLongPtrW(box,GWLP_USERDATA)==IDOK){
        int len=GetWindowTextLengthW(input)+1;
        value=(wchar_t*)calloc((size_t)len,sizeof(wchar_t));
        if(value)GetWindowTextW(input,value,len);
    }
    EnableWindow(panel,TRUE);DestroyWindow(box);DeleteObject(font);SetActiveWindow(panel);
    return value;
}
void dialog_request(const Request *r){
    if(inDialog)return;
    inDialog=true;actor_covered(true);
    wchar_t *title=wide(r->title),*text=wide(r->text);
    if(r->op==CHOOSE){
        HMENU menu=CreatePopupMenu();unsigned n=0;
        for(wchar_t *name=text;name&&*name;){
            wchar_t *end=wcschr(name,L'\n');if(end)*end=0;
            AppendMenuW(menu,MF_STRING,++n,name);name=end?end+1:nullptr;
        }
        POINT p;GetCursorPos(&p);
        int choice=TrackPopupMenu(menu,TPM_RETURNCMD|TPM_RIGHTBUTTON,p.x,p.y,0,panel,nullptr);
        DestroyMenu(menu);
        char response[32];snprintf(response,sizeof response,"%d",choice-1);
        a2c_reply(choice?response:nullptr);
    }else if(r->op==CONFIRM||r->op==ALERT){
        int result=MessageBoxW(panel,text,title,r->op==CONFIRM?MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2:MB_OK|MB_ICONWARNING);
        if(r->op==CONFIRM)a2c_reply(result==IDYES?"1":nullptr);
    }else{
        wchar_t *answer=r->op==PICK||r->op==SAVE?pick(r):prompt(title,text,r->op==TEXT_BLOCK);
        char *value=utf8(answer);a2c_reply(value);free(value);free(answer);
    }
    free(title);free(text);inDialog=false;reset_ticks();
}
