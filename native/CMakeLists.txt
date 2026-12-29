cmake_minimum_required(VERSION 3.20)
project(VopiShieldNative LANGUAGES CXX)

if(NOT WIN32 OR NOT CMAKE_SIZEOF_VOID_P EQUAL 8)
  message(FATAL_ERROR "Build with a Windows x64 toolchain")
endif()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
# Ship self-contained binaries: no Visual C++ redistributable is required.
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

# Strict warnings and static runtimes shared by every first-party target.
add_library(vopi_options INTERFACE)
target_compile_definitions(vopi_options INTERFACE _WIN32_WINNT=0x0A00 NOMINMAX)
target_include_directories(vopi_options INTERFACE "${CMAKE_CURRENT_SOURCE_DIR}/common")
if(MSVC)
  target_compile_options(vopi_options INTERFACE /W4 /permissive- /EHsc /guard:cf)
  target_link_options(vopi_options INTERFACE /guard:cf)
elseif(MINGW)
  target_compile_options(vopi_options INTERFACE -Wall -Wextra -Werror)
  target_link_options(vopi_options INTERFACE -static)
endif()

add_subdirectory(guard)
add_subdirectory(capture)
add_subdirectory(recorder)
add_subdirectory(camera)

include(CTest)
if(BUILD_TESTING)
  add_subdirectory(tests)
endif()
