#include "recorder/settings.hpp"
#include "check.hpp"

int main() {
    VideoSettings settings;
    CHECK(settings.parse(L"1080", L"60", L"12"));
    CHECK(settings.width == 1920 && settings.height == 1080);
    CHECK(settings.fps == 60 && settings.mbps == 12);

    // Reject anything that is not an exact, supported option.
    CHECK(!VideoSettings{}.parse(L"1440", L"30", L"4"));
    CHECK(!VideoSettings{}.parse(L"720", L"24", L"4"));
    CHECK(!VideoSettings{}.parse(L"720", L"30", L"5"));
    CHECK(!VideoSettings{}.parse(L"720", L"30", L"4 -y"));
    CHECK(!VideoSettings{}.parse(L"", L"", L""));
    std::puts("Settings passed");
}
