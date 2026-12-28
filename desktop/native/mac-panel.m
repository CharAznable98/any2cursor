#import "mac-panel.h"
#include <math.h>
#include <stdio.h>
#include <string.h>
#include <time.h>

static NSSound *sound;
static NSInteger choice;
static double scale=1.0;

double panel_time(void){
    struct timespec t;clock_gettime(CLOCK_MONOTONIC,&t);
    return t.tv_sec*1000.0+t.tv_nsec/1e6;
}
static NSString *str(const char *bytes){return bytes?[NSString stringWithUTF8String:bytes]:@"";}
static NSString *paths(NSArray *urls){
    if(![urls count]||[urls count]>2)return nil;
    NSMutableArray *out=[NSMutableArray array];
    for(NSUInteger i=0;i<[urls count];i++){
        NSURL *url=[urls objectAtIndex:i];
        if(![url isFileURL]||[[url path] containsString:@"\n"]||[[url path] containsString:@"\r"])return nil;
        [out addObject:[url path]];
    }
    return [out componentsJoinedByString:@"\n"];
}
void play_audio(const uint8_t *data,size_t size){
    [sound stop];[sound release];sound=nil;
    if(!data||!size)return;
    sound=[[NSSound alloc] initWithData:[NSData dataWithBytes:data length:size]];
    if(![sound play])a2c_message("silent");
}
static CGImageRef bitmap(unsigned w,unsigned h,const uint8_t *rgba){
    if(!w||!h||!rgba)return NULL;
    NSData *data=[NSData dataWithBytes:rgba length:(NSUInteger)w*h*4];
    CGDataProviderRef provider=CGDataProviderCreateWithCFData((CFDataRef)data);
    CGColorSpaceRef space=CGColorSpaceCreateDeviceRGB();
    CGImageRef image=CGImageCreate(w,h,8,32,w*4,space,kCGBitmapByteOrderDefault|kCGImageAlphaLast,
        provider,NULL,YES,kCGRenderingIntentDefault);
    CGColorSpaceRelease(space);CGDataProviderRelease(provider);
    return image;
}
void fallback_image(unsigned side,const unsigned char *rgba){
    static NSImageView *fallback;
    if(!fallback){
        fallback=[[NSImageView alloc] initWithFrame:[actorView bounds]];
        [actor setContentView:fallback];
    }
    CGImageRef image=bitmap(side,side,rgba);
    if(!image)return;
    NSImage *icon=[[NSImage alloc] initWithCGImage:image size:[fallback bounds].size];
    [fallback setImage:icon];[icon release];CGImageRelease(image);
}
void draw_item(void *ctx,uint32_t kind,const struct Box *b,uint32_t ink,int size,uint32_t style,
               const char *text,const uint8_t *data,uint32_t width,uint32_t height){
    (void)ctx;
    NSRect r=NSMakeRect(b->x,b->y,b->w,b->h);
    NSColor *color=[NSColor colorWithSRGBRed:((ink>>16)&255)/255. green:((ink>>8)&255)/255. blue:(ink&255)/255. alpha:1];
    switch(kind){
        case 0:{
            if(b->w<=0||b->h<=0)break;
            [color set];
            if(!size&&!style){NSRectFill(r);break;}
            NSBezierPath *path=size*2>=b->w&&size*2>=b->h?[NSBezierPath bezierPathWithOvalInRect:r]:
                [NSBezierPath bezierPathWithRoundedRect:r xRadius:size yRadius:size];
            if(style){[path setLineWidth:style];[path stroke];}else [path fill];
            break;
        }
        case 1:{
            NSString *title=str(text);if(![title length])break;
            NSFont *font=[NSFont systemFontOfSize:size weight:(style&4)?NSFontWeightSemibold:NSFontWeightRegular];
            NSMutableParagraphStyle *p=[[NSMutableParagraphStyle alloc] init];
            [p setAlignment:style&1?NSTextAlignmentCenter:style&2?NSTextAlignmentRight:NSTextAlignmentLeft];
            [p setLineBreakMode:NSLineBreakByTruncatingTail];
            NSDictionary *attributes=@{NSFontAttributeName:font,NSForegroundColorAttributeName:color,NSParagraphStyleAttributeName:p};
            double h=ceil([title sizeWithAttributes:attributes].height);
            r.origin.y+=floor((r.size.height-h)/2);r.size.height=h;
            [title drawInRect:r withAttributes:attributes];[p release];break;
        }
        case 2:{
            CGImageRef image=bitmap(width,height,data);
            if(image){
                CGContextRef cg=[[NSGraphicsContext currentContext] CGContext];
                CGContextSaveGState(cg);CGContextTranslateCTM(cg,b->x,b->y+b->h);CGContextScaleCTM(cg,1,-1);
                CGContextDrawImage(cg,NSMakeRect(0,0,b->w,b->h),image);CGContextRestoreGState(cg);
                CGImageRelease(image);
            }
            break;
        }
        case 3:[NSGraphicsContext saveGraphicsState];NSRectClip(r);break;
        case 4:[NSGraphicsContext restoreGraphicsState];break;
        case 5:{
            [color set];NSBezierPath *line=[NSBezierPath bezierPath];
            [line setLineWidth:size];[line moveToPoint:NSMakePoint(b->x,b->y)];[line lineToPoint:NSMakePoint(b->w,b->h)];
            [line stroke];break;
        }
    }
}
@interface Board:NSView @end
static Board *board;
@implementation Board
- (BOOL)isFlipped{return YES;}
- (BOOL)acceptsFirstResponder{return YES;}
- (BOOL)acceptsFirstMouse:(NSEvent *)event{(void)event;return YES;}
- (void)drawRect:(NSRect)dirty{
    CGContextRef cg=[[NSGraphicsContext currentContext] CGContext];
    CGContextSaveGState(cg);CGContextScaleCTM(cg,scale,scale);
    a2c_paint(NULL,(struct Box){(int)floor(dirty.origin.x/scale),(int)floor(dirty.origin.y/scale),
        (int)ceil(dirty.size.width/scale),(int)ceil(dirty.size.height/scale)});
    CGContextRestoreGState(cg);
}
- (void)mouse:(NSEvent *)event kind:(unsigned)kind{
    NSPoint p=[self convertPoint:[event locationInWindow] fromView:nil];
    double amount=kind==7?-[event scrollingDeltaY]/([event hasPreciseScrollingDeltas]?46.0:1.0):0;
    bool link=a2c_event(kind,p.x/scale,p.y/scale,amount,panel_time());
    [(link?[NSCursor pointingHandCursor]:[NSCursor arrowCursor])set];
    dispatch();if(kind)poll_panel();
}
- (void)mouseMoved:(NSEvent *)e{[self mouse:e kind:0];}
- (void)mouseDragged:(NSEvent *)e{[self mouse:e kind:0];}
- (void)rightMouseDragged:(NSEvent *)e{[self mouse:e kind:0];}
- (void)otherMouseDragged:(NSEvent *)e{[self mouse:e kind:0];}
- (void)mouseDown:(NSEvent *)e{[self mouse:e kind:1];}
- (void)mouseUp:(NSEvent *)e{[self mouse:e kind:2];}
- (void)rightMouseDown:(NSEvent *)e{[self mouse:e kind:3];}
- (void)rightMouseUp:(NSEvent *)e{[self mouse:e kind:4];}
- (void)otherMouseDown:(NSEvent *)e{if([e buttonNumber]==2)[self mouse:e kind:5];}
- (void)otherMouseUp:(NSEvent *)e{if([e buttonNumber]==2)[self mouse:e kind:6];}
- (void)scrollWheel:(NSEvent *)e{[self mouse:e kind:7];}
- (void)keyDown:(NSEvent *)e{
    NSString *s=[e charactersIgnoringModifiers];if(![s length])return;
    unichar c=[s characterAtIndex:0];int code=0;
    if(c==9||c==25)code=([e modifierFlags]&NSEventModifierFlagShift)?2:1;
    else if(c==' '||c==13)code=3;else if(c==27)code=4;
    else if(c==NSUpArrowFunctionKey||c==NSPageUpFunctionKey)code=5;
    else if(c==NSDownArrowFunctionKey||c==NSPageDownFunctionKey)code=6;
    else if(c==NSLeftArrowFunctionKey||c==NSRightArrowFunctionKey)code=c==NSLeftArrowFunctionKey?10:11;
    else if(c==NSHomeFunctionKey)code=12;
    else if([e modifierFlags]&NSEventModifierFlagCommand)code=c=='o'?7:c=='s'?8:c=='z'?9:0;
    if(code){a2c_event(9,0,0,code,panel_time());dispatch();poll_panel();}
}
- (void)undo:(id)sender{(void)sender;a2c_event(9,0,0,9,panel_time());poll_panel();}
- (void)selected:(NSMenuItem *)item{choice=[item tag];}
- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)sender{
    (void)sender;return NSDragOperationCopy;
}
- (BOOL)performDragOperation:(id<NSDraggingInfo>)sender{
    NSArray *items=[[sender draggingPasteboard]readObjectsForClasses:@[[NSURL class]] options:nil];
    NSString *files=paths(items);
    if(!files)return NO;
    a2c_drop([files UTF8String]);dispatch();return YES;
}
@end
void init_panel(void){
    board=[[Board alloc] initWithFrame:[[panel contentView] bounds]];
    [board registerForDraggedTypes:@[NSPasteboardTypeFileURL]];
    [panel setContentView:board];[panel setAcceptsMouseMovedEvents:YES];
    [panel makeFirstResponder:board];
}
void poll_panel(void){
    NSSize size=[board bounds].size;
    scale=fmin(1,fmin(size.width/812.,size.height/580.));
    if(scale<0.1)return;
    struct Box r=a2c_poll(panel_time(),(int)round(size.width/scale),(int)round(size.height/scale),
            [panel isVisible]&&![panel isMiniaturized]);
    if(r.w>0&&r.h>0){
        if(!r.x&&!r.y)[board setNeedsDisplay:YES];
        else [board setNeedsDisplayInRect:NSMakeRect(r.x*scale,r.y*scale,r.w*scale,r.h*scale)];
    }
    dispatch();
}

static NSString *ask(NSString *title,NSString *initial,BOOL multi){
    NSAlert *alert=[[[NSAlert alloc]init]autorelease];[alert setMessageText:title];
    [alert addButtonWithTitle:@"确定"];[alert addButtonWithTitle:@"取消"];
    NSTextField *field=nil;NSTextView *text=nil;
    if(multi){
        NSScrollView *scroll=[[[NSScrollView alloc]initWithFrame:NSMakeRect(0,0,580,335)]autorelease];
        [scroll setHasVerticalScroller:YES];
        text=[[[NSTextView alloc]initWithFrame:NSMakeRect(0,0,556,335)]autorelease];
        [text setRichText:NO];[text setAllowsUndo:YES];[text setAutomaticQuoteSubstitutionEnabled:NO];
        [text setAutomaticDashSubstitutionEnabled:NO];[text setString:initial];
        [scroll setDocumentView:text];[alert setAccessoryView:scroll];
    }else{
        field=[[[NSTextField alloc]initWithFrame:NSMakeRect(0,0,398,27)]autorelease];
        [field setStringValue:initial];[alert setAccessoryView:field];
    }
    [[alert window] setInitialFirstResponder:multi?(id)text:(id)field];
    if([alert runModal]!=NSAlertFirstButtonReturn)return nil;
    return multi?[text string]:[field stringValue];
}
static NSString *select_file(const struct Request *r){
    BOOL folder=!strcmp(r->text,"folder");
    BOOL json=!strcmp(r->text,"json"),zip=!strcmp(r->text,"zip");
    if(r->op==PICK||folder){
        NSOpenPanel *picker=[NSOpenPanel openPanel];
        [picker setCanChooseFiles:!folder];[picker setCanChooseDirectories:folder];
        [picker setAllowsMultipleSelection:!json&&!folder];
        if(!folder)[picker setAllowedFileTypes:json?@[@"json"]:@[@"zip",@"glb",@"json"]];
        if([picker runModal]!=NSModalResponseOK)return nil;
        return paths([picker URLs]);
    }
    NSSavePanel *picker=[NSSavePanel savePanel];
    [picker setNameFieldStringValue:json?@"manifest.json":zip?@"Any2Cursor.zip":@"model.glb"];
    [picker setAllowedFileTypes:@[json?@"json":zip?@"zip":@"glb"]];
    return [picker runModal]==NSModalResponseOK?[[picker URL] path]:nil;
}
void dialog_request(const struct Request *r){
    if(dialog)return;
    set_dialog(YES);
    NSString *title=str(r->title),*text=str(r->text),*result=nil;
    if(r->op==CHOOSE){
        NSMenu *menu=[[NSMenu alloc]initWithTitle:title];
        NSArray *values=[text componentsSeparatedByString:@"\n"];
        for(NSUInteger i=0;i<[values count];i++){
            NSMenuItem *item=[menu addItemWithTitle:[values objectAtIndex:i] action:@selector(selected:) keyEquivalent:@""];
            [item setTarget:board];[item setTag:(NSInteger)i];
        }
        choice=-1;[menu popUpMenuPositioningItem:nil atLocation:[NSEvent mouseLocation] inView:nil];
        [menu release];
        if(choice>=0)result=[NSString stringWithFormat:@"%ld",(long)choice];
    }else if(r->op==ALERT||r->op==CONFIRM){
        NSAlert *alert=[[NSAlert alloc] init];[alert setMessageText:title];[alert setInformativeText:text];
        if(r->op==CONFIRM)[alert addButtonWithTitle:@"取消"];
        [alert addButtonWithTitle:@"确定"];
        if([alert runModal]==NSAlertSecondButtonReturn)result=@"1";
        [alert release];
    }else if(r->op==PICK||r->op==SAVE)result=select_file(r);
    else result=ask(title,text,r->op==TEXT_BLOCK);
    if(r->op!=ALERT)a2c_reply([result UTF8String]);
    set_dialog(NO);reset_ticks();[panel makeFirstResponder:board];
}
