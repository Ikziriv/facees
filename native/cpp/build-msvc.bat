@echo off
rem Build facedetect.dll + facedetect_cli.exe against the prebuilt OpenCV
rem Windows pack — no cmake required. Run from native\cpp.
rem
rem   build-msvc.bat [opencv_dir] [build_dir]
rem
rem opencv_dir: root of the extracted pack (contains build\x64\vc16\lib).
rem             Defaults to %USERPROFILE%\opencv.

setlocal EnableDelayedExpansion
set "ROOT=%~dp0"
if "%~1"=="" (set "OCV=%USERPROFILE%\opencv\opencv") else (set "OCV=%~1")
if "%~2"=="" (set "OUT=%ROOT%build") else (set "OUT=%~2")

set "VCDIR=C:\Program Files (x86)\Microsoft Visual Studio\2019\BuildTools\VC\Tools\MSVC\14.29.30133"
set "KIT=C:\Program Files (x86)\Windows Kits\10"
set "SDKVER=10.0.19041.0"
set "BINDIR=%VCDIR%\bin\Hostx64\x64"

if not exist "%OCV%\build\include\opencv2" (
  echo error: OpenCV include dir not found at "%OCV%\build\include" 1>&2
  echo        pass the extracted pack root: build-msvc.bat C:\path\to\opencv 1>&2
  exit /b 2
)
for %%L in ("%OCV%\build\x64\vc16\lib" "%OCV%\build\x64\vc17\lib") do (
  if exist "%%~fL" set "OCVLIB=%%~fL"
)
for %%B in ("%OCV%\build\x64\vc16\bin" "%OCV%\build\x64\vc17\bin") do (
  if exist "%%~fB" set "OCVBIN=%%~fB"
)
if not defined OCVLIB (echo error: no OpenCV lib dir under "%OCV%\build\x64" 1>&2 & exit /b 2)
rem opencv_world????.lib = release import lib (the "d" debug suffix fails
rem the exact-4-char match, e.g. opencv_world4100.lib matches, 4100d does not)
for /f "delims=" %%F in ('dir /b "%OCVLIB%\opencv_world????.lib" 2^>nul') do set "WORLD=%%F"
if not defined WORLD (echo error: opencv_world release lib missing in "%OCVLIB%" 1>&2 & exit /b 2)

set "INCLUDE=%VCDIR%\include;%KIT%\Include\%SDKVER%\um;%KIT%\Include\%SDKVER%\ucrt;%KIT%\Include\%SDKVER%\shared;%KIT%\Include\%SDKVER%\winrt;%OCV%\build\include;%ROOT%include"
set "LIB=%VCDIR%\lib\x64;%KIT%\Lib\%SDKVER%\um\x64;%KIT%\Lib\%SDKVER%\ucrt\x64;%OCVLIB%"
set "PATH=%BINDIR%;%OCVBIN%;%PATH%"

if not exist "%OUT%" mkdir "%OUT%"

"%BINDIR%\cl.exe" /nologo /std:c++17 /EHsc /MD /O2 /DNDEBUG /DFACEDETECT_BUILD ^
  /Fo"%OUT%\\" /Fd"%OUT%\\" "%ROOT%src\facedetect.cpp" ^
  /link /DLL /IMPLIB:"%OUT%\facedetect.lib" /OUT:"%OUT%\facedetect.dll" "%WORLD%" || exit /b 1

"%BINDIR%\cl.exe" /nologo /std:c++17 /EHsc /MD /O2 /DNDEBUG ^
  /Fo"%OUT%\\" /Fd"%OUT%\\" "%ROOT%src\cli.cpp" ^
  /link /OUT:"%OUT%\facedetect_cli.exe" "%OUT%\facedetect.lib" "%WORLD%" || exit /b 1

rem Runtime: the Blood exe needs facedetect.dll and opencv_world*.dll on PATH
rem or beside it. facedetect.lib is the import lib the Blood linker picks up.
if not exist "%ROOT%..\blood\lib" mkdir "%ROOT%..\blood\lib"
copy /y "%OUT%\facedetect.lib" "%ROOT%..\blood\lib\facedetect.lib" >nul
copy /y "%OUT%\facedetect.dll" "%ROOT%..\blood\lib\facedetect.dll" >nul
for /f "delims=" %%D in ('dir /b "%OCVBIN%\opencv_world????.dll" 2^>nul') do copy /y "%OCVBIN%\%%D" "%ROOT%..\blood\lib\%%D" >nul
for %%D in ("%OCVBIN%\opencv_videoio_ffmpeg*.dll") do copy /y "%%~fD" "%ROOT%..\blood\lib\%%~nxD" >nul

echo built: %OUT%\facedetect.dll  %OUT%\facedetect_cli.exe
echo staged: %ROOT%..\blood\lib\facedetect.lib (+ runtime DLLs)
exit /b 0
