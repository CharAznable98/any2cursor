// Zig's SDK-free Darwin target ships libSystem. Limit other imports to the
// system symbols declared in appkit-abi.h. No framework is redistributed.
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

const classes=names=>names.split(' ').map(name=>'_OBJC_CLASS_$_'+name);
const libraries={
  CoreGraphics:['_CGDisplayHideCursor','_CGDisplayShowCursor','_CGEventGetLocation','_CGMainDisplayID'],
  AppKit:[...classes('NSAlert NSApplication NSColor NSEvent NSImage NSImageView NSMenu NSMenuItem NSOpenPanel NSPanel NSSavePanel NSScreen NSStatusBar NSWindow NSWorkspace'),
    '_OBJC_METACLASS_$_NSPanel'],
  Foundation:['_NSHomeDirectory','_NSSelectorFromString',
    ...classes('NSBundle NSDistributedNotificationCenter NSFileManager NSJSONSerialization NSNumber NSString NSTimer NSURL')],
  CoreFoundation:['___CFConstantStringClassReference'],
  WebKit:classes('WKWebView WKWebViewConfiguration'),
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
