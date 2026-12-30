#include "facedetect.h"

#include <opencv2/dnn.hpp>
#include <opencv2/imgproc.hpp>
#include <opencv2/objdetect.hpp>

namespace {

struct Detector {
  cv::Ptr<cv::FaceDetectorYN> net;
  float score_threshold;
};

} // namespace

fd_handle fd_create(const char *model_path, float score_threshold) {
  if (model_path == nullptr) return 0;
  try {
    auto net = cv::FaceDetectorYN::create(
        model_path, /*config=*/"", /*input_size=*/cv::Size(320, 320),
        score_threshold, /*nms_threshold=*/0.3f, /*top_k=*/5000);
    if (net.empty()) return 0;
    return reinterpret_cast<fd_handle>(new Detector{net, score_threshold});
  } catch (const cv::Exception &) {
    return 0;
  }
}

int32_t fd_detect(fd_handle handle, const uint8_t *rgb, int32_t width,
                  int32_t height, FdBox *out, int32_t max_boxes) {
  if (handle == 0 || rgb == nullptr || out == nullptr) return -1;
  if (width <= 0 || height <= 0 || max_boxes <= 0) return -1;
  auto *det = reinterpret_cast<Detector *>(handle);
  try {
    // RGB (what Blood hands us) -> BGR (what OpenCV/YuNet expects).
    cv::Mat rgb_img(height, width, CV_8UC3, const_cast<uint8_t *>(rgb));
    cv::Mat bgr;
    cv::cvtColor(rgb_img, bgr, cv::COLOR_RGB2BGR);

    det->net->setInputSize(bgr.size());
    cv::Mat faces;
    det->net->detect(bgr, faces);

    const int32_t count =
        std::min<int32_t>(faces.rows, max_boxes);
    for (int32_t i = 0; i < count; i++) {
      const float *row = faces.ptr<float>(i);
      out[i] = FdBox{row[0], row[1], row[2], row[3], row[14]};
    }
    return count;
  } catch (const cv::Exception &) {
    return -1;
  }
}

void fd_destroy(fd_handle handle) {
  delete reinterpret_cast<Detector *>(handle);
}
