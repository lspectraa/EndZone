// Scorebug text for macOS. Gray is 8-bit, one byte per pixel, row 0 at the top.
// ez_ocr_gray returns the number of words written, or -1 when the image cannot be read.
// Zero words is a successful read that found nothing. Boxes are pixels of this image
// with the origin at the top left. text is NUL-terminated UTF-8, at most 95 bytes.
// Keep EzOcrWord in step with the struct in ocr.rs.

#import <CoreGraphics/CoreGraphics.h>
#import <CoreText/CoreText.h>
#import <Foundation/Foundation.h>
#import <Vision/Vision.h>
#import <string.h>

typedef struct {
    float x;
    float y;
    float w;
    float h;
    char text[96];
} EzOcrWord;

static CGImageRef image_from_gray(const uint8_t *gray, size_t width, size_t height, void **pixels) {
    size_t stride = (width * 4 + 15u) & ~15u;
    uint8_t *px = calloc(stride, height);
    if (px == NULL) {
        return NULL;
    }
    for (size_t y = 0; y < height; y++) {
        for (size_t x = 0; x < width; x++) {
            uint8_t g = gray[y * width + x];
            uint8_t *p = px + y * stride + x * 4;
            p[0] = g;
            p[1] = g;
            p[2] = g;
            p[3] = 255;
        }
    }
    CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
    CGBitmapInfo info = (CGBitmapInfo)(kCGBitmapByteOrder32Big | kCGImageAlphaPremultipliedLast);
    CGContextRef ctx = CGBitmapContextCreate(px, width, height, 8, stride, space, info);
    CGColorSpaceRelease(space);
    if (ctx == NULL) {
        free(px);
        return NULL;
    }
    CGImageRef image = CGBitmapContextCreateImage(ctx);
    CGContextRelease(ctx);
    if (image == NULL) {
        free(px);
        return NULL;
    }
    *pixels = px;
    return image;
}

int ez_ocr_gray(const uint8_t *gray, int width, int height, EzOcrWord *out, int cap) {
    if (gray == NULL || out == NULL || width <= 0 || height <= 0 || cap <= 0) {
        return -1;
    }
    if (width > 4096 || height > 4096) {
        return -1;
    }
    @autoreleasepool {
        void *pixels = NULL;
        CGImageRef image = image_from_gray(gray, (size_t)width, (size_t)height, &pixels);
        if (image == NULL) {
            return -1;
        }
        VNRecognizeTextRequest *request = [[VNRecognizeTextRequest alloc] init];
        request.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
        request.usesLanguageCorrection = NO;
        NSError *error = nil;
        VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCGImage:image
                                                                                 options:@{}];
        BOOL ok = [handler performRequests:@[ request ] error:&error];
        CGImageRelease(image);
        free(pixels);
        if (!ok) {
            return -1;
        }
        int n = 0;
        for (id item in request.results) {
            if (n >= cap) {
                break;
            }
            if (![item isKindOfClass:[VNRecognizedTextObservation class]]) {
                continue;
            }
            VNRecognizedTextObservation *obs = item;
            VNRecognizedText *best = [[obs topCandidates:1] firstObject];
            if (best == nil) {
                continue;
            }
            NSString *trimmed = [best.string
                stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
            const char *utf = trimmed.UTF8String;
            if (utf == NULL || utf[0] == '\0') {
                continue;
            }
            CGRect box = obs.boundingBox;
            EzOcrWord *word = &out[n];
            memset(word, 0, sizeof(*word));
            word->x = (float)(box.origin.x * (double)width);
            word->y = (float)((1.0 - box.origin.y - box.size.height) * (double)height);
            word->w = (float)(box.size.width * (double)width);
            word->h = (float)(box.size.height * (double)height);
            strncpy(word->text, utf, sizeof(word->text) - 1);
            n++;
        }
        return n;
    }
}

// Draws "1ST 8:52" in the top half of a top-down gray buffer. Used by the unit test.
int ez_ocr_draw_clock(uint8_t *out, int width, int height) {
    if (out == NULL || width < 32 || height < 32 || width > 4096 || height > 4096) {
        return -1;
    }
    size_t stride = (size_t)width * 4;
    uint8_t *px = calloc(stride, (size_t)height);
    if (px == NULL) {
        return -1;
    }
    CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
    CGBitmapInfo info = (CGBitmapInfo)(kCGBitmapByteOrder32Big | kCGImageAlphaPremultipliedLast);
    CGContextRef ctx = CGBitmapContextCreate(px, (size_t)width, (size_t)height, 8, stride, space, info);
    CGColorSpaceRelease(space);
    if (ctx == NULL) {
        free(px);
        return -1;
    }
    CGContextSetRGBFillColor(ctx, 1, 1, 1, 1);
    CGContextFillRect(ctx, CGRectMake(0, 0, width, height));

    CTFontRef font = CTFontCreateWithName(CFSTR("Helvetica-Bold"), 56.0, NULL);
    if (font == NULL) {
        CGContextRelease(ctx);
        free(px);
        return -1;
    }
    CGFloat ascent = CTFontGetAscent(font);
    CGColorRef black = CGColorCreateGenericRGB(0, 0, 0, 1);
    CFStringRef keys[] = {kCTFontAttributeName, kCTForegroundColorAttributeName};
    CFTypeRef vals[] = {font, black};
    CFDictionaryRef attrs = CFDictionaryCreate(NULL, (const void **)keys, (const void **)vals, 2,
                                               &kCFTypeDictionaryKeyCallBacks,
                                               &kCFTypeDictionaryValueCallBacks);
    CFAttributedStringRef str = CFAttributedStringCreate(NULL, CFSTR("1ST 8:52"), attrs);
    CTLineRef line = CTLineCreateWithAttributedString(str);
    // Bitmap contexts draw from the lower left, so a high baseline sits near the top row.
    CGContextSetTextPosition(ctx, 24, (CGFloat)height - ascent - 20);
    CTLineDraw(line, ctx);
    CFRelease(line);
    CFRelease(str);
    CFRelease(attrs);
    CGColorRelease(black);
    CFRelease(font);

    for (int y = 0; y < height; y++) {
        for (int x = 0; x < width; x++) {
            out[y * width + x] = px[(y * (int)stride) + x * 4];
        }
    }
    CGContextRelease(ctx);
    free(px);
    return 0;
}
