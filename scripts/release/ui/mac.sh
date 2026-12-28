#!/bin/bash
set -euo pipefail
export LC_ALL=en_US.UTF-8
app="$PWD/Any2Cursor.app"
codesign --verify --deep --strict --verbose=2 "$app"
cat >window.m <<'OBJC'
#import <AppKit/AppKit.h>
int main(int argc, const char **argv) {
    @autoreleasepool {
        NSLog(@"SDK: left %ld, center %ld, right %ld", (long)NSTextAlignmentLeft, (long)NSTextAlignmentCenter, (long)NSTextAlignmentRight);
        pid_t pid = atoi(argv[1]);
        for (int attempt=0;attempt<70;attempt++) {
            NSArray *windows=CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly,kCGNullWindowID));
            for(NSDictionary *info in windows){
                if([info[(id)kCGWindowOwnerPID] intValue]!=pid)continue;
                CGRect r;
                if(!CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)info[(id)kCGWindowBounds], &r))continue;
                if(r.size.width < 500||[info[(id)kCGWindowLayer] intValue])continue;
                NSLog(@"Window %@", NSStringFromRect(r));
                printf("%u\n",[info[(id)kCGWindowNumber] unsignedIntValue]);
                return 0;
            }
            [NSThread sleepForTimeInterval:0.15];
        }
        return 1;
    }
}
OBJC
xcrun clang -framework AppKit -framework CoreGraphics -fobjc-arc window.m -o window
"$app/Contents/MacOS/Any2Cursor" &
app_pid=$!
trap 'kill "$app_pid" 2>/dev/null || true' EXIT
id=$(./window "$app_pid")
sleep 1
screencapture -x -o -l "$id" mac.png
sips -g pixelWidth -g pixelHeight mac.png
