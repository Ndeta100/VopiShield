#pragma once
#include <algorithm>
#include <cstdint>
#include <optional>
#include <vector>

namespace wgc {
// A part of the captured window, in its own pixels. Right and bottom are
// outside.
struct Area {
    long left{}, top{}, right{}, bottom{};
    bool empty() const { return left >= right || top >= bottom; }
    bool operator==(const Area &) const = default;
    Area overlap(const Area &o) const {
        return {std::max(left, o.left), std::max(top, o.top), std::min(right, o.right),
                std::min(bottom, o.bottom)};
    }
};

// Decides which part of a browser may be shown. The page and the picture of it
// do not change at exactly the same moment, so a part is only shown once it
// has belonged to the page for a while. It is hidden again at once.
class PageArea {
    struct Seen {
        std::uint64_t at;
        Area area;
    };
    std::vector<Seen> seen;
    std::uint64_t lost = 0;

public:
    static constexpr std::uint64_t settle = 500;
    static constexpr long margin = 8;
    // While a page loads there can be no page for a moment.
    static constexpr std::uint64_t patience = 1500;

    // Times are in milliseconds. Without a page, `band` is the height of a
    // toolbar that may have appeared unnoticed.
    std::optional<Area> next(std::uint64_t now, std::optional<Area> page, long band) {
        if (page && !page->empty()) {
            lost = 0;
            if (seen.empty() || seen.back().area != *page) {
                // The previous area was still valid until now.
                if (!seen.empty())
                    seen.back().at = now;
                seen.push_back({now, *page});
            } else
                seen.back().at = now;
            std::erase_if(seen, [now](const Seen &one) { return now - one.at > settle; });
            return shown(0);
        }
        if (seen.empty())
            return {};
        if (!lost)
            lost = now;
        if (now - lost > patience) {
            seen.clear();
            return {};
        }
        return shown(band);
    }

private:
    std::optional<Area> shown(long band) const {
        Area area = seen.front().area;
        for (const Seen &one : seen)
            area = area.overlap(one.area);
        area.top += band;
        // A page that moves can leave a gap for a moment, where the browser
        // itself is visible.
        if (seen.size() > 1)
            area = {area.left + margin, area.top + margin, area.right - margin,
                    area.bottom - margin};
        if (area.empty())
            return {};
        return area;
    }
};
} // namespace wgc
