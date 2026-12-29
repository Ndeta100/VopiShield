#pragma once
#include "nv12.hpp"
#include <cstdint>

// Shared by the recorder, which sends frames, and the camera source, which
// Windows loads into its camera service.
namespace camera {
// Changing this ID would leave stale registrations behind on users' machines.
inline constexpr wchar_t classText[] = L"{6F1B2C0E-93D4-4B5A-8E57-2A7D0C4F9B31}";
inline constexpr wchar_t friendlyName[] = L"VopiShield Camera";
inline constexpr wchar_t pipeName[] = L"\\\\.\\pipe\\VopiShieldCamera-v1";

inline constexpr std::uint32_t magic = 0x31435356; // "VSC1"
struct Header {
    std::uint32_t magic, width, height, covered;
};
static_assert(sizeof(Header) == 16);

// A frame older than this is replaced by the source's own cover.
inline constexpr std::uint64_t timeout = 250;

// The service must never trust sizes from the pipe.
constexpr bool valid(const Header &header) {
    return header.magic == magic && header.covered <= 1 &&
           ((header.width == 1280 && header.height == 720) ||
            (header.width == 1920 && header.height == 1080));
}
// A cover carries no pixels at all.
constexpr std::size_t payload(const Header &header) {
    return header.covered ? 0 : nv12::bytes(header.width, header.height);
}
} // namespace camera
