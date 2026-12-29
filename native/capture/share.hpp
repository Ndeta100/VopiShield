#pragma once
#include <string>
#include <windows.h>

// A random, session-local name is shared only over the private recorder pipes.
inline std::wstring textureName(const GUID& guid) {
    constexpr wchar_t hex[]=L"0123456789abcdef";
    std::wstring result=L"Local\\VopiShield-";
    const auto* bytes=reinterpret_cast<const unsigned char*>(&guid);
    for (size_t i=0;i<sizeof guid;++i) {
        result+=hex[bytes[i]>>4];
        result+=hex[bytes[i]&15];
    }
    return result;
}
