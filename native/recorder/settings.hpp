#pragma once
#include <string>

struct VideoSettings {
    unsigned width = 1280, height = 720, fps = 30, mbps = 4;

    bool parse(const std::wstring &size, const std::wstring &rate, const std::wstring &target) {
        if (size == L"1080") {
            width = 1920;
            height = 1080;
        } else if (size != L"720")
            return false;
        if (rate == L"60")
            fps = 60;
        else if (rate != L"30")
            return false;
        for (unsigned option : {4u, 6u, 8u, 12u, 16u, 20u}) {
            if (target == std::to_wstring(option)) {
                mbps = option;
                return true;
            }
        }
        return false;
    }
};
