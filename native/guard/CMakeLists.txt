add_executable(VopiShieldGuard main.cpp gate.hpp)
target_link_libraries(VopiShieldGuard PRIVATE vopi_options user32)
install(TARGETS VopiShieldGuard RUNTIME DESTINATION .)
