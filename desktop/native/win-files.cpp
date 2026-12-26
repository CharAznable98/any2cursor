#define UNICODE
#include "win-files.h"
#include <bcrypt.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <commdlg.h>
#include <stdio.h>
#include <stdlib.h>
#include <wchar.h>

wchar_t dataRoot[PATH_CAPACITY];
static wchar_t works[PATH_CAPACITY];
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
static bool local(wchar_t *path,const char *file){
    wchar_t name[128];
    if(!MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,file,-1,name,128))return false;
    for(wchar_t *p=name;*p;p++)if(*p==L'/')*p=L'\\';
    return join_path(path,works,name);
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
enum Result read_local(const char *file,unsigned char **bytes,size_t *size,size_t limit){
    wchar_t path[PATH_CAPACITY];
    return local(path,file)?read_file(path,bytes,size,limit):FAILURE;
}

// Reject a partial upgrade or mismatched files before a local document
// receives the native bridge. This is separate from publisher signing.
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
static bool save(const wchar_t *path,const unsigned char *bytes,size_t size,bool exclusive){
    wchar_t temp[PATH_CAPACITY];
    GUID id;
    if(FAILED(CoCreateGuid(&id)))return false;
    wchar_t guid[40];
    if(!StringFromGUID2(id,guid,40))return false;
    int n=swprintf(temp,PATH_CAPACITY,L"%ls.%ls.tmp",path,guid);
    if(n<=0||n>=PATH_CAPACITY)return false;
    HANDLE fd=CreateFileW(temp,GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);
    if(fd==INVALID_HANDLE_VALUE)return false;
    DWORD written=0;
    bool ok=WriteFile(fd,bytes,(DWORD)size,&written,nullptr)&&written==size&&FlushFileBuffers(fd);
    CloseHandle(fd);
    if(ok)ok=MoveFileExW(temp,path,MOVEFILE_WRITE_THROUGH|(exclusive?0:MOVEFILE_REPLACE_EXISTING));
    if(!ok)DeleteFileW(temp);
    return ok;
}
enum Result write_local(const char *file,const unsigned char *bytes,size_t size,bool exclusive){
    wchar_t path[PATH_CAPACITY];
    return local(path,file)&&save(path,bytes,size,exclusive)?OK:FAILURE;
}
enum Result delete_local(const char *file){
    wchar_t path[PATH_CAPACITY];
    return local(path,file)&&(DeleteFileW(path)||GetLastError()==ERROR_FILE_NOT_FOUND)?OK:FAILURE;
}
static Result export_directory(const wchar_t *parent,const unsigned char *data,size_t size,size_t split){
    wchar_t dir[PATH_CAPACITY],name[48],model[PATH_CAPACITY],json[PATH_CAPACITY];
    for(unsigned n=1;n<=1000;n++){
        if(n==1)wcscpy(name,L"Any2Cursor");
        else swprintf(name,48,L"Any2Cursor-%u",n);
        if(!join_path(dir,parent,name)||!join_path(model,dir,L"model.glb")||!join_path(json,dir,L"manifest.json"))return FAILURE;
        if(!CreateDirectoryW(dir,nullptr)){
            if(GetLastError()==ERROR_ALREADY_EXISTS)continue;
            return FAILURE;
        }
        if(save(model,data+split,size-split,true)&&save(json,data,split,true))return OK;
        DeleteFileW(model);RemoveDirectoryW(dir);
        return FAILURE;
    }
    return FAILURE;
}
static Result folder(const unsigned char *bytes,size_t size,size_t split){
    IFileOpenDialog *dialog=nullptr;
    if(FAILED(CoCreateInstance(CLSID_FileOpenDialog,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&dialog))))return FAILURE;
    Result result=CANCEL;
    dialog->SetOptions(FOS_PICKFOLDERS|FOS_FORCEFILESYSTEM|FOS_PATHMUSTEXIST|FOS_DONTADDTORECENT);
    dialog->SetTitle(L"选择作品导出位置");
    if(SUCCEEDED(dialog->Show(panel))){
        IShellItem *item=nullptr;
        result=FAILURE;
        if(SUCCEEDED(dialog->GetResult(&item))){
            PWSTR path=nullptr;
            if(SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH,&path))){
                result=export_directory(path,bytes,size,split);
                CoTaskMemFree(path);
            }
            item->Release();
        }
    }
    dialog->Release();
    return result;
}
enum Result export_user(const char *kind,const unsigned char *bytes,size_t size,size_t split){
    if(inDialog)return FAILURE;
    inDialog=true;
    Result result=CANCEL;
    if(split)result=folder(bytes,size,split);
    else{
        bool zip=!strcmp(kind,"zip"),json=!strcmp(kind,"json");
        const wchar_t *ext=zip?L"zip":json?L"json":L"glb";
        wchar_t path[PATH_CAPACITY];
        wcscpy(path,zip?L"Any2Cursor.zip":json?L"manifest.json":L"model.glb");
        OPENFILENAMEW form={};
        form.lStructSize=sizeof form;form.hwndOwner=panel;
        form.lpstrFilter=zip?L"作品 ZIP\0*.zip\0":json?L"清单 JSON\0*.json\0":L"模型 GLB\0*.glb\0";
        form.lpstrFile=path;form.nMaxFile=PATH_CAPACITY;form.lpstrDefExt=ext;
        form.Flags=OFN_OVERWRITEPROMPT|OFN_NOCHANGEDIR|OFN_PATHMUSTEXIST|OFN_DONTADDTORECENT;
        if(GetSaveFileNameW(&form)){
            const wchar_t *dot=wcsrchr(path,L'.');
            result=dot&&!_wcsicmp(dot+1,ext)&&save(path,bytes,size,false)?OK:FAILURE;
        }else if(CommDlgExtendedError())result=FAILURE;
    }
    inDialog=false;
    return result;
}
