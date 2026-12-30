/* facedetect.h — C ABI boundary between Blood and the C++ (OpenCV) detector.
 * Pure C interface: no OpenCV types cross this header. */
#ifndef FACEES_FACEDETECT_H
#define FACEES_FACEDETECT_H

#include <stdint.h>

#if defined(_WIN32) && !defined(FACEDETECT_STATIC)
#  ifdef FACEDETECT_BUILD
#    define FD_API __declspec(dllexport)
#  else
#    define FD_API __declspec(dllimport)
#  endif
#else
#  define FD_API
#endif

#ifdef __cplusplus
extern "C" {
#endif

/* Matches @repr(C) struct FdBox on the Blood side: 5 * f32 = 20 bytes. */
typedef struct FdBox {
  float x, y, w, h, score;
} FdBox;

typedef uintptr_t fd_handle;

/* Returns a non-zero handle on success, 0 on failure (model not found, etc.). */
FD_API fd_handle fd_create(const char *model_path, float score_threshold);

/* rgb: packed RGB pixels, width*height*3 bytes.
 * out: caller buffer for at most max_boxes results.
 * Returns face count (>= 0), or -1 on error. */
FD_API int32_t fd_detect(fd_handle handle, const uint8_t *rgb, int32_t width,
                         int32_t height, FdBox *out, int32_t max_boxes);

FD_API void fd_destroy(fd_handle handle);

#ifdef __cplusplus
}
#endif

#endif
