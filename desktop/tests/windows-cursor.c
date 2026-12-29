// Exercise cursor creation and inspection without changing any system slot.
// Use the same Win32 and GDI calls as the production helper.
#include "../native/windows.c"

int main(void) {
    static const char designs[] = {'A','X','U'};
    memset(custom,0xff,sizeof custom);custom[0]=7;custom[1]=25;
    if (hasHotspot(NULL,'A')) return 1;
    for (unsigned d = 0; d < sizeof designs; d++) {
        for (unsigned i = 0; i < ROLE_COUNT; i++) {
            HCURSOR original = makeCursor(designs[d], roles[i]);
            if (!original || !hasHotspot(original,designs[d])) return 2;
            ICONINFO icon = {0};
            if (!GetIconInfo(original, &icon)) return 3;
            icon.xHotspot = 0;
            icon.yHotspot = 0;
            HCURSOR corner = CreateIconIndirect(&icon);
            if (icon.hbmColor) DeleteObject(icon.hbmColor);
            if (icon.hbmMask) DeleteObject(icon.hbmMask);
            if (!corner || hasHotspot(corner,designs[d])) return 4;
            DestroyCursor(corner);
            DestroyCursor(original);
        }
    }
    puts("PASS three cursor designs, 14 roles, centered and off-center hotspots");
    return 0;
}
