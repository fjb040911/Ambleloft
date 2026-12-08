// The desktop host owns ScreenCaptureKit requests for the lifetime of the app.
// Only the selected window is captured. No desktop or other-window fallback.
#import <AppKit/AppKit.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#include <node_api.h>

struct Request {
    napi_async_work work;
    napi_deferred result;
    uint32_t window, owner;
    bool detail;
    NSString *title;
    NSData *png;
    CGRect bounds;
    NSString *failure;
};

static void capture(napi_env, void *data) {
    Request *r=(Request *)data;
    @autoreleasepool {
        if (@available(macOS 14.0,*)) {
            if (!CGPreflightScreenCaptureAccess()) {r->failure=@"屏幕录制预检未通过"; return;}
            dispatch_semaphore_t done=dispatch_semaphore_create(0);
            __block NSData *png=nil;
            __block NSError *failure=nil;
            __block CGRect bounds=CGRectZero;
            // Blocks may outlive the timeout. Capture values, never the Request pointer.
            uint32_t wid=r->window, pid=r->owner;
            NSString *title=r->title;
            bool detail=r->detail;
            [SCShareableContent getShareableContentExcludingDesktopWindows:YES onScreenWindowsOnly:YES
                completionHandler:^(SCShareableContent *content, NSError *error){
                SCWindow *window=nil;
                for (SCWindow *w in content.windows)
                    if (w.windowID==wid && w.owningApplication.processID==(pid_t)pid && [w.title isEqualToString:title]) {window=w;break;}
                if (!window || error || CGRectIsEmpty(window.frame)) {failure=error;dispatch_semaphore_signal(done);return;}
                bounds=window.frame;
                CGFloat edge=MAX(bounds.size.width,bounds.size.height);
                CGFloat scale=detail ? MIN(2.,3000./edge) : MIN(1.,1000./edge);
                SCStreamConfiguration *config=[SCStreamConfiguration new];
                config.width=MAX(1,(NSInteger)(bounds.size.width*scale));
                config.height=MAX(1,(NSInteger)(bounds.size.height*scale));
                config.showsCursor=NO;
                config.ignoreShadowsSingleWindow=YES;
                SCContentFilter *filter=[[SCContentFilter alloc] initWithDesktopIndependentWindow:window];
                [SCScreenshotManager captureImageWithFilter:filter configuration:config completionHandler:^(CGImageRef image,NSError *err){
                    failure=err;
                    if (image && !err) png=[[[NSBitmapImageRep alloc] initWithCGImage:image] representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
                    dispatch_semaphore_signal(done);
                }];
            }];
            if (dispatch_semaphore_wait(done,dispatch_time(DISPATCH_TIME_NOW,8*NSEC_PER_SEC))) {r->failure=@"单窗口截图超时";return;}
            if (!png) {r->failure=failure ? [NSString stringWithFormat:@"单窗口截图失败（%@ %ld）",failure.domain,(long)failure.code] : @"截图目标窗口已改变";return;}
            r->png=png;r->bounds=bounds;
        } else {r->failure=@"单窗口截图需要 macOS 14 或更高版本";}
    }
}
static void complete(napi_env env,napi_status status,void *data) {
    Request *r=(Request *)data;
    napi_value v;
    if (status!=napi_ok || !r->png) {
        napi_value error;
        napi_create_string_utf8(env,(r->failure ?: @"截图取消").UTF8String,NAPI_AUTO_LENGTH,&v);
        napi_create_error(env,nullptr,v,&error);
        napi_reject_deferred(env,r->result,error);
    } else {
        napi_value object;
        napi_create_object(env,&object);
        napi_create_buffer_copy(env,r->png.length,r->png.bytes,nullptr,&v);
        napi_set_named_property(env,object,"png",v);
        CGRect b=r->bounds;
        const char *keys[]={"x","y","width","height"};
        double values[]={b.origin.x,b.origin.y,b.size.width,b.size.height};
        for(int i=0;i<4;i++){napi_create_double(env,values[i],&v);napi_set_named_property(env,object,keys[i],v);}
        napi_resolve_deferred(env,r->result,object);
    }
    napi_delete_async_work(env,r->work);delete r;
}
static napi_value request(napi_env env,napi_callback_info info) {
    size_t count=4,length=0;
    napi_value args[4],promise,name;
    char title[8192];
    Request *r=new Request{};
    napi_get_cb_info(env,info,&count,args,nullptr,nullptr);
    if(count!=4 || napi_get_value_uint32(env,args[0],&r->window)!=napi_ok ||
       napi_get_value_uint32(env,args[1],&r->owner)!=napi_ok || napi_get_value_bool(env,args[3],&r->detail)!=napi_ok ||
       napi_get_value_string_utf8(env,args[2],title,sizeof(title),&length)!=napi_ok || length==0 || length>=sizeof(title)-1){
        delete r;napi_throw_type_error(env,nullptr,"Invalid window");return nullptr;
    }
    r->title=[[NSString alloc] initWithBytes:title length:length encoding:NSUTF8StringEncoding];
    napi_create_string_utf8(env,"captureWindow",NAPI_AUTO_LENGTH,&name);
    napi_create_promise(env,&r->result,&promise);
    if(napi_create_async_work(env,nullptr,name,capture,complete,r,&r->work)!=napi_ok || napi_queue_async_work(env,r->work)!=napi_ok){
        if(r->work)napi_delete_async_work(env,r->work);
        delete r;napi_throw_error(env,nullptr,"Could not queue capture");return nullptr;
    }
    return promise;
}
NAPI_MODULE_INIT(){
    napi_value fn;napi_create_function(env,"capture",NAPI_AUTO_LENGTH,request,nullptr,&fn);
    napi_set_named_property(env,exports,"capture",fn);return exports;
}
