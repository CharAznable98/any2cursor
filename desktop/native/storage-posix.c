#include "storage-posix.h"
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

static char home[PATH_MAX];

static bool path_at(char *out,const char *parent,const char *file){
    if(!*parent)return false;
    int n=snprintf(out,PATH_MAX,"%s/%s",parent,file);
    return n>0&&n<PATH_MAX;
}
static bool make_dir(const char *path){
    struct stat st;
    return !mkdir(path,0700)||(errno==EEXIST&&!lstat(path,&st)&&S_ISDIR(st.st_mode));
}
void set_library(const char *directory){
    home[0]=0;
    if(!directory||strlen(directory)>=sizeof home||!make_dir(directory))return;
    char dir[PATH_MAX];
    if(!path_at(dir,directory,"models")||!make_dir(dir)||
       !path_at(dir,directory,"manifests")||!make_dir(dir))return;
    strcpy(home,directory);
}
enum Result read_local(const char *name,unsigned char **data,size_t *size,size_t limit){
    char path[PATH_MAX];
    if(!path_at(path,home,name))return FAILURE;
    int fd=open(path,O_RDONLY|O_NOFOLLOW|O_NONBLOCK);
    if(fd<0)return errno==ENOENT?MISSING:FAILURE;
    struct stat st;
    enum Result result=FAILURE;
    if(!fstat(fd,&st)&&S_ISREG(st.st_mode)&&st.st_size>0&&(size_t)st.st_size<=limit){
        *size=(size_t)st.st_size;
        *data=malloc(*size);
        if(*data){
            size_t n=0;
            while(n<*size){
                ssize_t r=read(fd,*data+n,*size-n);
                if(r<0&&errno==EINTR)continue;
                if(r<=0)break;
                n+=(size_t)r;
            }
            if(n==*size)result=OK;
        }
    }
    close(fd);
    return result;
}
bool save_bytes(const char *path,const unsigned char *data,size_t size,bool exclusive){
    char tmp[PATH_MAX];
    int n=snprintf(tmp,sizeof tmp,"%s.XXXXXX",path);
    if(n<=0||n>=(int)sizeof tmp)return false;
    int fd=mkstemp(tmp);
    if(fd<0)return false;
    size_t done=0;
    while(done<size){
        ssize_t r=write(fd,data+done,size-done);
        if(r<0&&errno==EINTR)continue;
        if(r<=0)break;
        done+=(size_t)r;
    }
    bool saved=done==size&&fsync(fd)==0;
    if(close(fd)!=0)saved=false;
    if(saved)saved=exclusive?link(tmp,path)==0:rename(tmp,path)==0;
    if(!saved||exclusive)unlink(tmp);
    return saved;
}
enum Result write_local(const char *name,const unsigned char *data,size_t size,bool exclusive){
    char path[PATH_MAX];
    return path_at(path,home,name)&&save_bytes(path,data,size,exclusive)?OK:FAILURE;
}
enum Result delete_local(const char *name){
    char path[PATH_MAX];
    return path_at(path,home,name)&&(!unlink(path)||errno==ENOENT)?OK:FAILURE;
}
bool save_folder(const char *parent,const unsigned char *data,size_t size,size_t split){
    char dir[PATH_MAX],path[PATH_MAX],leaf[48];
    for(unsigned i=1;i<=1000;i++){
        if(i==1)strcpy(leaf,"Any2Cursor");
        else snprintf(leaf,sizeof leaf,"Any2Cursor-%u",i);
        if(!path_at(dir,parent,leaf))return false;
        if(mkdir(dir,0700)){if(errno==EEXIST)continue;return false;}
        if(path_at(path,dir,"model.glb")&&save_bytes(path,data+split,size-split,false)&&
           path_at(path,dir,"manifest.json")&&save_bytes(path,data,split,false))return true;
        if(path_at(path,dir,"model.glb"))unlink(path);
        rmdir(dir);
        return false;
    }
    return false;
}
