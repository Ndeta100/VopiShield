#include "recorder/settings.hpp"
#include "check.hpp"

int main() {
    VideoSettings settings;
    CHECK(settings.parse(L"1344x1440", L"60", L"24"));
    CHECK(settings.width == 1344 && settings.height == 1440);
    CHECK(settings.fps == 60 && settings.mbps == 24);
    CHECK(VideoSettings{}.parse(L"4096x160", L"30", L"200"));

    for (const wchar_t *size :
         {L"", L"x", L"720", L"1280x", L"x720", L"1281x720", L"1280x721", L"4098x720", L"158x720",
          L"-1280x720", L"1280x720x2", L" 1280x720", L"1280X720", L"99999999991280x720"})
        CHECK(!VideoSettings{}.parse(size, L"30", L"4"));
    CHECK(!VideoSettings{}.parse(L"1280x720", L"24", L"4"));
    CHECK(!VideoSettings{}.parse(L"1280x720", L"30", L"0"));
    CHECK(!VideoSettings{}.parse(L"1280x720", L"30", L"201"));
    CHECK(!VideoSettings{}.parse(L"1280x720", L"30", L"4 -y"));
    std::puts("Settings passed");
}
