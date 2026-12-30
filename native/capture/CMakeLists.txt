# Loaded by a Node worker thread through the stable Node-API C ABI.
add_library(VopiCapture MODULE addon.cpp capture.hpp clear.hpp frost.hpp masks.hpp output.hpp
  page.hpp page_area.hpp watch.hpp)
target_include_directories(VopiCapture SYSTEM PRIVATE
  "${CMAKE_CURRENT_SOURCE_DIR}/../../node_modules/node-api-headers/include")
target_include_directories(VopiCapture PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/..")
target_link_libraries(VopiCapture PRIVATE vopi_options
  d3d11 d3dcompiler ole32 dxgi runtimeobject user32 oleaut32 dwmapi)
set_target_properties(VopiCapture PROPERTIES PREFIX "" SUFFIX ".node")
install(TARGETS VopiCapture LIBRARY DESTINATION . RUNTIME DESTINATION .)
