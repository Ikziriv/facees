cmake_minimum_required(VERSION 3.20)
project(facedetect CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# Windows: vcpkg install opencv4 then
#   cmake -B build -DCMAKE_TOOLCHAIN_FILE=%VCPKG_ROOT%/scripts/buildsystems/vcpkg.cmake
#   or build directly against the prebuilt OpenCV pack with ./build-msvc.bat
# Linux:   sudo apt install libopencv-dev
find_package(OpenCV REQUIRED COMPONENTS core imgproc dnn imgcodecs objdetect)

# SHARED so OpenCV stays inside this boundary: Blood links only `facedetect`.
option(FACEDETECT_STATIC "Build facedetect as a static library" OFF)
if(FACEDETECT_STATIC)
  add_library(facedetect STATIC src/facedetect.cpp)
  target_compile_definitions(facedetect PUBLIC FACEDETECT_STATIC)
else()
  add_library(facedetect SHARED src/facedetect.cpp)
  target_compile_definitions(facedetect PRIVATE FACEDETECT_BUILD)
endif()
target_include_directories(facedetect PUBLIC include)
target_link_libraries(facedetect PUBLIC ${OpenCV_LIBS})

# Small native smoke test: facedetect_cli <model.onnx> <image.{png,jpg,...}>
add_executable(facedetect_cli src/cli.cpp)
target_link_libraries(facedetect_cli PRIVATE facedetect ${OpenCV_LIBS})
