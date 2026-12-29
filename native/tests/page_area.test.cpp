#include "capture/page_area.hpp"
#include "check.hpp"

using wgc::Area;
using wgc::PageArea;

int main() {
    const Area page{1, 87, 800, 600}, lower{1, 120, 800, 600};
    // Smaller on every side while the page moves.
    const Area moving{1 + 8, 120 + 8, 800 - 8, 600 - 8};
    {
        PageArea area;
        CHECK(!area.next(0, {}, 48));
        CHECK(area.next(10, page, 48) == page);
        // A bookmarks bar appears: hidden at once.
        CHECK(area.next(5000, lower, 48) == moving);
        // It goes away: shown again only after a while.
        CHECK(area.next(5100, page, 48) == moving);
        CHECK(area.next(5599, page, 48) == moving);
        CHECK(area.next(5601, page, 48) == page);
    }
    {
        // The page is gone while another one loads.
        PageArea area;
        area.next(0, page, 48);
        const Area lowered{1, 87 + 48, 800, 600};
        CHECK(area.next(100, {}, 48) == lowered);
        CHECK(area.next(1600, {}, 48) == lowered);
        CHECK(!area.next(1601, {}, 48));
        CHECK(!area.next(9000, Area{5, 5, 5, 9}, 48));
        CHECK(area.next(9001, page, 48) == page);
    }
    {
        // Two places that share nothing show nothing.
        PageArea area;
        area.next(0, Area{0, 0, 10, 10}, 0);
        CHECK(!area.next(1, Area{20, 20, 30, 30}, 0));
        CHECK(area.next(600, Area{20, 20, 30, 30}, 0) == (Area{20, 20, 30, 30}));
    }
    std::puts("Page area passed: changes, loading pages and lost pages");
}
