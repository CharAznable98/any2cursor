// Zig's SDK-free Darwin target ships libSystem. Limit other imports to the
// system symbols declared in appkit-abi.h. No framework is redistributed.
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

const classes=names=>names.split(' ').map(name=>'_OBJC_CLASS_$_'+name);
const libraries={
  CoreAudio:['_AudioObjectGetPropertyData'],
  CoreGraphics:['_CGEventSourceCounterForEventType','_CGDataProviderCreateWithCFData','_CGDataProviderRelease','_CGColorSpaceCreateDeviceRGB',
    '_CGColorSpaceRelease','_CGImageCreate','_CGImageRelease','_CGContextSaveGState','_CGContextRestoreGState',
    '_CGContextTranslateCTM','_CGContextScaleCTM','_CGContextDrawImage','_CGDisplayHideCursor','_CGDisplayShowCursor','_CGEventGetLocation','_CGMainDisplayID',
    '_CGEventSourceSecondsSinceLastEventType','_CGWindowListCopyWindowInfo','_kCGWindowOwnerPID','_kCGWindowLayer','_kCGWindowBounds'],
  Carbon:['_GetApplicationEventTarget','_GetEventParameter','_InstallEventHandler','_RemoveEventHandler',
    '_RegisterEventHotKey','_UnregisterEventHotKey'],
  AppKit:['_NSWorkspaceWillLaunchApplicationNotification','_NSWorkspaceDidLaunchApplicationNotification',...classes('NSAlert NSApplication NSColor NSCursor NSEvent NSImage NSImageView NSMenu NSMenuItem NSOpenPanel NSPanel NSSavePanel NSScreen NSStatusBar NSWindow NSWorkspace'),
    ...classes('NSView NSGraphicsContext NSBezierPath NSFont NSMutableParagraphStyle NSTextField NSScrollView NSTextView NSSound'),
    '_NSRectFill','_NSRectClip','_NSFontAttributeName','_NSForegroundColorAttributeName','_NSParagraphStyleAttributeName',
    '_NSPasteboardTypeFileURL','_NSFontWeightRegular','_NSFontWeightSemibold',
    '_OBJC_METACLASS_$_NSPanel','_OBJC_METACLASS_$_NSView'],
  Foundation:['_NSHomeDirectory','_NSSelectorFromString',
    ...classes('NSBundle NSDistributedNotificationCenter NSFileManager NSNumber NSString NSTimer NSURL NSArray NSDictionary NSData NSMutableArray')],
  CoreFoundation:['___CFConstantStringClassReference','_CFAbsoluteTimeGetCurrent'],
  ServiceManagement:classes('SMAppService'),
  Metal:['_MTLCreateSystemDefaultDevice',...classes('MTLRenderPipelineDescriptor MTLTextureDescriptor MTLDepthStencilDescriptor MTLSamplerDescriptor MTLRenderPassDescriptor')],
  QuartzCore:classes('CAMetalLayer'),
  objc:['_OBJC_CLASS_$_NSObject','_OBJC_METACLASS_$_NSObject','__objc_empty_cache','_objc_alloc','_objc_alloc_init',
    '_objc_autorelease','_objc_autoreleasePoolPop','_objc_autoreleasePoolPush','_objc_msgSend','_objc_msgSend_stret',
    '_objc_release','_objc_retain']
};
export function appleStubs(directory){
  mkdirSync(directory,{recursive:true});
  return Object.entries(libraries).map(([name,symbols])=>{
    const file=join(directory,'lib'+name+'.tbd');
    const version=['AppKit','Foundation'].includes(name)?'C':'A';
    const path=name==='objc'?'/usr/lib/libobjc.A.dylib':
      '/System/Library/Frameworks/'+name+'.framework/Versions/'+version+'/'+name;
    const targets='[ x86_64-macos, arm64-macos ]';
    writeFileSync(file,['--- !tapi-tbd','tbd-version: 4','targets: '+targets,"install-name: '"+path+"'",
      'exports:','  - targets: '+targets,"    symbols: [ '"+symbols.join("', '")+"' ]",'...',''].join('\n'));
    return file;
  });
}
