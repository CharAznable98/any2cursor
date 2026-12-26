// The overlay is a composition visual, with no interactive WebView child
// HWND. Pointer input for it is never forwarded to the composition controller.
#define UNICODE
#define NTDDI_VERSION 0x0A000007
#include "win-view.h"
#include <WebView2.h>
#include <dcomp.h>
#include <stdlib.h>
#include <wchar.h>

static ICoreWebView2Controller *controllers[2];
static ICoreWebView2 *pages[2];
static ICoreWebView2CompositionController *visualController;
static IDCompositionDesktopDevice *device;
static IDCompositionTarget *target;
static IDCompositionVisual2 *root;
static constexpr auto host=L"app.any2cursor.invalid";
static const wchar_t *documents[]={L"https://app.any2cursor.invalid/panel.html",L"https://app.any2cursor.invalid/overlay.html"};
static wchar_t ui[PATH_CAPACITY];
// All access is on the STA thread. Posted window messages are only wakeups,
// never external pointers or an assertion about which view sent a packet.
struct Pending { Pending *next; View from; size_t bytes; char text[1]; };
static Pending *head,*tail;
static size_t pendingBytes;
static bool loaded[2],closing;
static HMODULE loader;

static void fatal(){
    if(!closing)PostMessageW(panel,VIEW_ERROR,0,0);
}
void send_text(enum View to,const char *text){
    if(!pages[to]||closing)return;
    int n=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,text,-1,nullptr,0);
    if(n<=0)return;
    wchar_t *packet=(wchar_t*)malloc(sizeof(wchar_t)*n);
    if(!packet){fatal();return;}
    if(MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,text,-1,packet,n))
        pages[to]->PostWebMessageAsString(packet);
    free(packet);
}
void resize_view(enum View which){
    auto control=controllers[which];
    if(!control)return;
    HWND window=which==PANEL?panel:actor;
    RECT client;
    if(GetClientRect(window,&client))control->put_Bounds(client);
    control->NotifyParentWindowPositionChanged();
    if(which==ACTOR&&device)device->Commit();
}
void set_visible(enum View which,bool visible){
    if(controllers[which])controllers[which]->put_IsVisible(visible);
}
void focus_panel(void){
    if(controllers[PANEL])controllers[PANEL]->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
}
static void enqueue(View which,const wchar_t *text){
    int n=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,text,-1,nullptr,0,nullptr,nullptr);
    if(n<=0||n>MAX_PACKET+1)return;
    size_t bytes=sizeof(Pending)+n-1;
    if(pendingBytes+bytes>64*1024*1024){fatal();return;}
    Pending *item=(Pending*)malloc(bytes);
    if(!item){fatal();return;}
    item->from=which;item->next=nullptr;item->bytes=bytes;
    // Let the COM callback unwind before a native dialog starts a modal loop.
    if(!WideCharToMultiByte(CP_UTF8,0,text,-1,item->text,n,nullptr,nullptr)||
       !PostMessageW(panel,FROM_VIEW,0,0)){
        free(item);fatal();return;
    }
    pendingBytes+=bytes;
    if(tail)tail->next=item;else head=item;
    tail=item;
}
void receive_packet(void){
    if(!head)return;
    Pending *item=head;
    pendingBytes-=item->bytes;
    head=item->next;
    if(!head)tail=nullptr;
    if(!closing){
        static unsigned ready;
        if(!strcmp(item->text,"ready")){
            ready|=1u<<item->from;
            if(ready==3)KillTimer(panel,BOOT);
        }
        message(item->from,item->text);
    }
    free(item);
}
void close_views(void){
    closing=true;
    while(head)receive_packet();
    if(visualController){
        visualController->put_RootVisualTarget(nullptr);
        visualController->Release();
    }
    for(int i=0;i<2;i++){
        if(controllers[i]){controllers[i]->Close();controllers[i]->Release();controllers[i]=nullptr;}
        if(pages[i]){pages[i]->Release();pages[i]=nullptr;}
    }
    if(root)root->Release();
    if(target)target->Release();
    if(device)device->Release();
    if(loader)FreeLibrary(loader);
}

// Callback objects have static storage and stay alive past controller Close.
template<class Interface,const IID &iid>
struct Callback:Interface{
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID asked,void **value) override {
        if(!value)return E_POINTER;
        *value=nullptr;
        if(asked!=IID_IUnknown&&asked!=iid)return E_NOINTERFACE;
        *value=static_cast<Interface*>(this);AddRef();return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef() override {return 2;}
    ULONG STDMETHODCALLTYPE Release() override {return 1;}
};
#define HANDLER(name) Callback<ICoreWebView2##name##Handler,IID_ICoreWebView2##name##Handler>

static bool matching(enum View which,LPCWSTR uri){
    return uri&&wcscmp(uri,documents[which])==0;
}
static struct Navigate:HANDLER(NavigationStartingEvent){
    HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2 *sender,ICoreWebView2NavigationStartingEventArgs *args) override {
        LPWSTR url=nullptr;
        View which=sender==pages[PANEL]?PANEL:ACTOR;
        if(loaded[which]||FAILED(args->get_Uri(&url))||!matching(which,url))args->put_Cancel(TRUE);
        else loaded[which]=true;
        CoTaskMemFree(url);return S_OK;
    }
} navigate;
static struct Popup:HANDLER(NewWindowRequestedEvent){
    HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2*,ICoreWebView2NewWindowRequestedEventArgs *args) override {
        return args->put_Handled(TRUE);
    }
} popup;
static struct Permission:HANDLER(PermissionRequestedEvent){
    HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2*,ICoreWebView2PermissionRequestedEventArgs *args) override {
        return args->put_State(COREWEBVIEW2_PERMISSION_STATE_DENY);
    }
} permission;
static struct Crash:HANDLER(ProcessFailedEvent){
    HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2*,ICoreWebView2ProcessFailedEventArgs *args) override {
        COREWEBVIEW2_PROCESS_FAILED_KIND kind;
        if(SUCCEEDED(args->get_ProcessFailedKind(&kind))&&
            (kind==COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED||
             kind==COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED||
             kind==COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE))fatal();
        return S_OK;
    }
} crash;
static struct Packet:HANDLER(WebMessageReceivedEvent){
    HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2 *sender,ICoreWebView2WebMessageReceivedEventArgs *args) override {
        View which=sender==pages[PANEL]?PANEL:ACTOR;
        LPWSTR origin=nullptr,text=nullptr;
        if(SUCCEEDED(args->get_Source(&origin))&&matching(which,origin)&&
           SUCCEEDED(args->TryGetWebMessageAsString(&text))){
            if(!closing&&sender==pages[which])enqueue(which,text);
        }
        CoTaskMemFree(origin);CoTaskMemFree(text);
        return S_OK;
    }
} packet;

static bool configure(View which,ICoreWebView2Controller *controller){
    auto &web=pages[which];
    controllers[which]=controller;controller->AddRef();
    if(FAILED(controller->get_CoreWebView2(&web)))return false;
    ICoreWebView2Settings *settings=nullptr;
    if(FAILED(web->get_Settings(&settings)))return false;
    settings->put_AreDevToolsEnabled(FALSE);
    settings->put_AreDefaultContextMenusEnabled(FALSE);
    settings->put_AreHostObjectsAllowed(FALSE);
    settings->put_IsStatusBarEnabled(FALSE);
    settings->put_IsZoomControlEnabled(FALSE);
    settings->put_AreDefaultScriptDialogsEnabled(FALSE);
    ICoreWebView2Settings3 *shortcuts=nullptr;
    if(SUCCEEDED(settings->QueryInterface(IID_ICoreWebView2Settings3,(void**)&shortcuts))){
        shortcuts->put_AreBrowserAcceleratorKeysEnabled(FALSE);shortcuts->Release();
    }
    settings->Release();
    if(which==ACTOR){
        ICoreWebView2Controller2 *background=nullptr;
        if(FAILED(controller->QueryInterface(IID_ICoreWebView2Controller2,(void**)&background)))return false;
        HRESULT hr=background->put_DefaultBackgroundColor({0,0,0,0});
        background->Release();
        if(FAILED(hr))return false;
    }
    EventRegistrationToken token;
    if(FAILED(web->add_NavigationStarting(&navigate,&token))||
       FAILED(web->add_NewWindowRequested(&popup,&token))||
       FAILED(web->add_PermissionRequested(&permission,&token))||
       FAILED(web->add_WebMessageReceived(&packet,&token))||
       FAILED(web->add_ProcessFailed(&crash,&token)))return false;
    resize_view(which);
    controller->put_IsVisible(TRUE);
    // Use a local, secure origin even with file:// navigation disabled.
    // The reserved name is mapped by WebView2, never by a loopback server.
    ICoreWebView2_3 *mapping=nullptr;
    if(FAILED(web->QueryInterface(IID_ICoreWebView2_3,(void**)&mapping)))return false;
    HRESULT hr=mapping->SetVirtualHostNameToFolderMapping(host,ui,COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY);
    mapping->Release();
    return SUCCEEDED(hr)&&SUCCEEDED(web->Navigate(documents[which]));
}
static struct PanelReady:HANDLER(CreateCoreWebView2ControllerCompleted){
    HRESULT STDMETHODCALLTYPE Invoke(HRESULT hr,ICoreWebView2Controller *controller) override {
        if(FAILED(hr)||!controller||!configure(PANEL,controller))fatal();
        return S_OK;
    }
} panelReady;
static struct ActorReady:HANDLER(CreateCoreWebView2CompositionControllerCompleted){
    HRESULT STDMETHODCALLTYPE Invoke(HRESULT hr,ICoreWebView2CompositionController *controller) override {
        ICoreWebView2Controller *base=nullptr;
        if(FAILED(hr)||!controller||FAILED(controller->QueryInterface(IID_ICoreWebView2Controller,(void**)&base))){
            fatal();return S_OK;
        }
        visualController=controller;controller->AddRef();
        if(FAILED(controller->put_RootVisualTarget(root))||FAILED(device->Commit())||!configure(ACTOR,base))fatal();
        base->Release();return S_OK;
    }
} actorReady;
static struct EnvironmentReady:HANDLER(CreateCoreWebView2EnvironmentCompleted){
    HRESULT STDMETHODCALLTYPE Invoke(HRESULT hr,ICoreWebView2Environment *env) override {
        ICoreWebView2Environment3 *modern=nullptr;
        if(FAILED(hr)||!env||FAILED(env->QueryInterface(IID_ICoreWebView2Environment3,(void**)&modern))){
            fatal();return S_OK;
        }
        if(FAILED(env->CreateCoreWebView2Controller(panel,&panelReady))||
           FAILED(modern->CreateCoreWebView2CompositionController(actor,&actorReady)))fatal();
        modern->Release();return S_OK;
    }
} environmentReady;

bool start_views(void){
    wchar_t dll[PATH_CAPACITY],data[PATH_CAPACITY];
    if(!join_path(dll,folder,L"WebView2Loader.dll")||!join_path(data,dataRoot,L"WebView2")||
       !join_path(ui,folder,L"ui"))return false;
    loader=LoadLibraryExW(dll,nullptr,LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR|LOAD_LIBRARY_SEARCH_SYSTEM32);
    if(!loader)return false;
    using Start=decltype(&CreateCoreWebView2EnvironmentWithOptions);
    FARPROC entry=GetProcAddress(loader,"CreateCoreWebView2EnvironmentWithOptions");
    Start start=nullptr;
    static_assert(sizeof entry==sizeof start,"WebView2 loader ABI");
    memcpy(&start,&entry,sizeof start);
    if(!start||FAILED(DCompositionCreateDevice2(nullptr,__uuidof(IDCompositionDesktopDevice),(void**)&device))||
       FAILED(device->CreateTargetForHwnd(actor,TRUE,&target))||
       FAILED(device->CreateVisual(&root))||FAILED(target->SetRoot(root))||FAILED(device->Commit()))return false;
    return SUCCEEDED(start(nullptr,data,nullptr,&environmentReady));
}
