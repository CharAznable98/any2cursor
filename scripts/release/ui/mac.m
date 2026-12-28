// Identify only the app we launched. Never capture the desktop or other windows.
#import <AppKit/AppKit.h>
#include "../../../desktop/native/appkit-text.h"
int main(int argc, const char **argv) {
    @autoreleasepool {
        if(argc!=2)return 1;
        pid_t pid=atoi(argv[1]);
        for(int attempt=0;attempt<80;attempt++){
            NSArray *windows=CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly,kCGNullWindowID));
            for(NSDictionary *info in windows){
                if([info[(id)kCGWindowOwnerPID] intValue]!=pid||[info[(id)kCGWindowLayer] intValue])continue;
                CGRect r;
                if(!CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)info[(id)kCGWindowBounds], &r))continue;
                if(r.size.width<500)continue;
                NSLog(@"Panel %@, center %ld, right %ld", NSStringFromRect(r),(long)NSTextAlignmentCenter,(long)NSTextAlignmentRight);
                printf("%u\n",[info[(id)kCGWindowNumber] unsignedIntValue]);
                return 0;
            }
            [NSThread sleepForTimeInterval:0.15];
        }
    }
    return 1;
}
