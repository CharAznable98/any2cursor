#pragma once
#include <TargetConditionals.h>

// AppKit preserves a different enum layout on Intel Macs. Use the target's
// ABI even when cross-compiling on Linux. The UI checks compile the assertions
// below against both slices of the Apple SDK.
enum {
    A2CLeft = 0,
    A2CCenter = TARGET_ABI_USES_IOS_VALUES ? 1 : 2,
    A2CRight = TARGET_ABI_USES_IOS_VALUES ? 2 : 1
};
#ifdef A2C_CROSS
enum { NSTextAlignmentLeft=A2CLeft, NSTextAlignmentCenter=A2CCenter, NSTextAlignmentRight=A2CRight };
#else
_Static_assert(A2CLeft == NSTextAlignmentLeft && A2CCenter == NSTextAlignmentCenter &&
               A2CRight == NSTextAlignmentRight, "AppKit text alignment ABI changed");
#endif
