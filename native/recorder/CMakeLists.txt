add_executable(VopiRecorder main.cpp camera.cpp audio.hpp direct.hpp encoder.hpp
  live.hpp receiver.hpp samples.hpp settings.hpp
  camera.hpp frame_pipe.hpp sound.hpp)
target_include_directories(VopiRecorder SYSTEM PRIVATE ../third_party/amf)
target_link_libraries(VopiRecorder PRIVATE vopi_options d3d11 dxgi winmm ole32 advapi32 user32 gdi32 mfplat mfuuid)
if(MINGW)
  target_link_options(VopiRecorder PRIVATE -municode)
endif()
install(TARGETS VopiRecorder RUNTIME DESTINATION .)
