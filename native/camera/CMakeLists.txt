enable_language(RC)
set(VOPI_CAMERA_DIR "${CMAKE_CURRENT_BINARY_DIR}/payload")
set(VOPI_CAMERA_DLL "${VOPI_CAMERA_DIR}/VopiCamera.dll")

# Windows loads this library into its camera service.
add_library(VopiCamera SHARED dll.cpp camera.def interfaces.hpp receiver.hpp source.hpp)
target_link_libraries(VopiCamera PRIVATE vopi_options mfplat mfuuid ole32 uuid)
set_target_properties(VopiCamera PROPERTIES
  PREFIX ""
  # The generator expression keeps Visual Studio from adding a Release folder.
  RUNTIME_OUTPUT_DIRECTORY "$<1:${VOPI_CAMERA_DIR}>"
  LIBRARY_OUTPUT_DIRECTORY "$<1:${VOPI_CAMERA_DIR}>")

# The same source must give the same file: setup compares contents, and a new
# timestamp would ask every user for administrator approval again.
if(MSVC)
  target_compile_options(VopiCamera PRIVATE /Brepro)
  target_link_options(VopiCamera PRIVATE /Brepro)
elseif(MINGW)
  target_link_options(VopiCamera PRIVATE -Wl,--no-insert-timestamp)
endif()

# The setup program embeds the library, so the administrator prompt covers
# exactly the bytes that get installed.
file(TO_CMAKE_PATH "${VOPI_CAMERA_DLL}" VOPI_CAMERA_RESOURCE)
configure_file(setup.rc.in setup.rc @ONLY)
set_source_files_properties("${CMAKE_CURRENT_BINARY_DIR}/setup.rc" PROPERTIES
  OBJECT_DEPENDS "${VOPI_CAMERA_DLL}")
add_custom_command(OUTPUT "${VOPI_CAMERA_DLL}.stamp"
  COMMAND ${CMAKE_COMMAND} -E touch "${VOPI_CAMERA_DLL}.stamp" DEPENDS VopiCamera)
add_executable(VopiCameraSetup setup.cpp "${CMAKE_CURRENT_BINARY_DIR}/setup.rc"
  "${VOPI_CAMERA_DLL}.stamp")
add_dependencies(VopiCameraSetup VopiCamera)
target_link_libraries(VopiCameraSetup PRIVATE vopi_options advapi32 shell32 ole32 uuid)
if(MINGW)
  target_link_options(VopiCameraSetup PRIVATE -municode)
endif()
install(TARGETS VopiCameraSetup RUNTIME DESTINATION .)
install(FILES "${VOPI_CAMERA_DLL}" DESTINATION .)
