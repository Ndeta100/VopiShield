#pragma once
#include <string>

// Keep in step with src/shared/video-plan.ts.
struct VideoSettings {
    static constexpr unsigned smallest = 160, largest = 4096;
    unsigned width = 1280, height = 720, fps = 30, mbps = 4;

    // Digits only: no signs, spaces or trailing text.
    static bool number(const std::wstring &text, unsigned low, unsigned high, unsigned &out) {
        if (text.empty() || text.size() > 4)
            return false;
        unsigned value = 0;
        for (const wchar_t c : text) {
            if (c < L'0' || c > L'9')
                return false;
            value = value * 10 + unsigned(c - L'0');
        }
        out = value;
        return value >= low && value <= high;
    }
    // "1344x1440", "60" and "24". Encoders need even sizes.
    bool parse(const std::wstring &size, const std::wstring &rate, const std::wstring &target) {
        const auto cross = size.find(L'x');
        return cross != std::wstring::npos &&
               number(size.substr(0, cross), smallest, largest, width) &&
               number(size.substr(cross + 1), smallest, largest, height) && width % 2 == 0 &&
               height % 2 == 0 && number(rate, 30, 60, fps) && fps % 30 == 0 &&
               number(target, 1, 200, mbps);
    }
};
