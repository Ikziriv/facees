/* facedetect_cli — standalone smoke test for the C++ half, no Blood needed.
 * Usage: facedetect_cli <model.onnx> <image> [max_faces] */
#include "facedetect.h"

#include <opencv2/imgcodecs.hpp>
#include <opencv2/imgproc.hpp>

#include <cstdio>
#include <vector>

int main(int argc, char **argv) {
  if (argc < 3) {
    std::fprintf(stderr, "usage: %s <model.onnx> <image> [max_faces]\n", argv[0]);
    return 2;
  }
  const int32_t max_faces = argc > 3 ? std::atoi(argv[3]) : 16;

  cv::Mat bgr = cv::imread(argv[2]);
  if (bgr.empty()) {
    std::fprintf(stderr, "cannot read image: %s\n", argv[2]);
    return 2;
  }

  fd_handle det = fd_create(argv[1], 0.7f);
  if (det == 0) {
    std::fprintf(stderr, "fd_create failed for model: %s\n", argv[1]);
    return 1;
  }

  cv::Mat rgb;
  cv::cvtColor(bgr, rgb, cv::COLOR_BGR2RGB);
  std::vector<FdBox> boxes(static_cast<size_t>(max_faces));
  int32_t n = fd_detect(det, rgb.data, rgb.cols, rgb.rows, boxes.data(), max_faces);
  fd_destroy(det);

  if (n < 0) {
    std::fprintf(stderr, "fd_detect failed\n");
    return 1;
  }

  std::printf("{\"width\":%d,\"height\":%d,\"faces\":[", rgb.cols, rgb.rows);
  for (int32_t i = 0; i < n; i++) {
    const FdBox &b = boxes[static_cast<size_t>(i)];
    std::printf("%s{\"x\":%.1f,\"y\":%.1f,\"w\":%.1f,\"h\":%.1f,\"score\":%.3f}",
                i ? "," : "", b.x, b.y, b.w, b.h, b.score);
  }
  std::printf("]}\n");
  return 0;
}
