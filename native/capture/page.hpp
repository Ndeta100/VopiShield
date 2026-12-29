#pragma once
#include "page_area.hpp"
#include "uia.hpp"
#include <dwmapi.h>
#include <wrl/client.h>
#include <array>
#include <condition_variable>
#include <memory>
#include <mutex>
#include <string>
#include <string_view>
#include <thread>

namespace wgc {
// True for browsers whose tabs and address bar can be told from the page.
inline bool isBrowser(DWORD process) {
    const HANDLE handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, process);
    if (!handle)
        return false;
    std::array<wchar_t, 1024> path{};
    DWORD length = DWORD(path.size());
    const BOOL ok = QueryFullProcessImageNameW(handle, 0, path.data(), &length);
    CloseHandle(handle);
    if (!ok)
        return false;
    std::wstring_view name(path.data(), length);
    name.remove_prefix(name.find_last_of(L'\\') + 1);
    for (const wchar_t *known :
         {L"chrome.exe", L"msedge.exe", L"firefox.exe", L"brave.exe", L"opera.exe", L"vivaldi.exe",
          L"chromium.exe", L"librewolf.exe", L"waterfox.exe", L"zen.exe", L"arc.exe"})
        if (_wcsicmp(std::wstring(name).c_str(), known) == 0)
            return true;
    return false;
}

// Measures where a browser shows its page. A busy browser can answer late, so
// this runs on its own thread and is never waited for longer than a moment.
class PageFinder {
    template <class T> using ComPtr = Microsoft::WRL::ComPtr<T>;
    struct Shared {
        HWND window;
        std::mutex lock;
        std::condition_variable wake, ready;
        std::uint64_t wanted{}, measured{};
        std::optional<Area> page;
        bool stopped{};
    };
    std::shared_ptr<Shared> shared = std::make_shared<Shared>();

public:
    explicit PageFinder(HWND window) {
        shared->window = window;
        // The thread can outlive this object while a browser hangs. Keep the
        // code it runs in memory.
        HMODULE module{};
        GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_PIN,
                           reinterpret_cast<LPCWSTR>(&run), &module);
        std::thread(run, shared).detach();
    }
    ~PageFinder() {
        const std::lock_guard guard(shared->lock);
        shared->stopped = true;
        shared->wake.notify_all();
    }
    PageFinder(const PageFinder &) = delete;
    PageFinder &operator=(const PageFinder &) = delete;

    // Asks for a measurement that starts from now on.
    std::uint64_t request() {
        const std::lock_guard guard(shared->lock);
        shared->wake.notify_all();
        return ++shared->wanted;
    }
    // True once that measurement is finished.
    bool wait(std::uint64_t ticket, std::chrono::milliseconds patience) {
        std::unique_lock guard(shared->lock);
        return shared->ready.wait_for(guard, patience, [&] { return shared->measured >= ticket; });
    }
    std::optional<Area> page() {
        const std::lock_guard guard(shared->lock);
        return shared->page;
    }

private:
    struct Browser {
        HWND window;
        ComPtr<uia::Automation> automation;
        ComPtr<uia::Condition> any;
        ComPtr<uia::Element> root, page, address;
        // Firefox draws its address suggestions over the page.
        bool firefox{};
        ULONGLONG searched{};
    };

    static void run(std::shared_ptr<Shared> shared) {
        SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        const HRESULT com = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
        {
            Browser browser{};
            browser.window = shared->window;
            std::array<wchar_t, 40> name{};
            GetClassNameW(browser.window, name.data(), int(name.size()));
            browser.firefox = std::wstring_view(name.data()) == L"MozillaWindowClass";
            std::unique_lock guard(shared->lock);
            while (!shared->stopped) {
                const auto ticket = shared->wanted;
                guard.unlock();
                const auto page = measure(browser);
                guard.lock();
                shared->page = page;
                shared->measured = ticket;
                shared->ready.notify_all();
                // Also look without a new picture: the answer can come late.
                shared->wake.wait_for(guard, std::chrono::milliseconds(100), [&] {
                    return shared->stopped || shared->wanted > shared->measured;
                });
            }
        }
        if (SUCCEEDED(com))
            CoUninitialize();
    }

    static std::optional<Area> measure(Browser &browser) {
        RECT frame{};
        if (FAILED(DwmGetWindowAttribute(browser.window, DWMWA_EXTENDED_FRAME_BOUNDS, &frame,
                                         sizeof frame)))
            return {};
        const Area bounds{frame.left, frame.top, frame.right, frame.bottom};
        auto page = pageWindow(browser.window);
        if (!page)
            page = accessiblePage(browser, bounds);
        if (!page)
            return {};
        const Area inside = page->overlap(bounds);
        // Less on each side: borders can be shared, and Edge rounds corners.
        constexpr long inset = 3;
        return Area{inside.left - bounds.left + inset, inside.top - bounds.top + inset,
                    inside.right - bounds.left - inset, inside.bottom - bounds.top - inset};
    }

    static long long size(const Area &area) {
        return area.empty()
                   ? 0
                   : static_cast<long long>(area.right - area.left) * (area.bottom - area.top);
    }

    // Chrome and most of its relatives give each page a window of its own.
    // Side panels have one as well, so the largest is the page.
    static std::optional<Area> pageWindow(HWND browser) {
        Area largest{};
        EnumChildWindows(
            browser,
            [](HWND child, LPARAM result) {
                std::array<wchar_t, 40> name{};
                GetClassNameW(child, name.data(), int(name.size()));
                RECT rect{};
                if (std::wstring_view(name.data()) == L"Chrome_RenderWidgetHostHWND" &&
                    IsWindowVisible(child) && GetWindowRect(child, &rect)) {
                    auto &best = *reinterpret_cast<Area *>(result);
                    const Area area{rect.left, rect.top, rect.right, rect.bottom};
                    if (size(area) > size(best))
                        best = area;
                }
                return TRUE;
            },
            reinterpret_cast<LPARAM>(&largest));
        return largest.empty() ? std::nullopt : std::optional(largest);
    }

    struct Variant : VARIANT {
        Variant() { VariantInit(this); }
        ~Variant() { VariantClear(this); }
        Variant(const Variant &) = delete;
        Variant &operator=(const Variant &) = delete;
    };
    // Null for anything that is not on the screen.
    static std::optional<Area> areaOf(uia::Element *element) {
        Variant offscreen, value;
        if (!element ||
            FAILED(element->GetCurrentPropertyValue(uia::offscreenProperty, &offscreen)) ||
            (offscreen.vt == VT_BOOL && offscreen.boolVal) ||
            FAILED(element->GetCurrentPropertyValue(uia::rectangleProperty, &value)) ||
            value.vt != (VT_ARRAY | VT_R8))
            return {};
        std::array<double, 4> box{};
        for (LONG i = 0; i < 4; ++i)
            if (FAILED(SafeArrayGetElement(value.parray, &i, &box[size_t(i)])))
                return {};
        const Area area{long(box[0]), long(box[1]), long(box[0] + box[2]), long(box[1] + box[3])};
        return area.empty() ? std::nullopt : std::optional(area);
    }

    // Looks through the frame of the browser, but never into the page itself:
    // pages can have a hundred thousand elements.
    static void search(Browser &browser, uia::Element *parent, long long smallest, int depth,
                       long long &best) {
        ComPtr<uia::ElementArray> children;
        int count = 0;
        if (depth > 12 ||
            FAILED(parent->FindAll(uia::childrenScope, browser.any.Get(), &children)) ||
            !children || FAILED(children->Length(&count)))
            return;
        for (int i = 0; i < count; ++i) {
            ComPtr<uia::Element> child;
            if (FAILED(children->Get(i, &child)) || !child)
                continue;
            Variant type;
            child->GetCurrentPropertyValue(uia::typeProperty, &type);
            const auto area = areaOf(child.Get());
            if (type.vt == VT_I4 && type.lVal == uia::documentType) {
                if (area && size(*area) > best && size(*area) >= smallest) {
                    best = size(*area);
                    browser.page = child;
                }
            } else if (!area || size(*area) >= smallest)
                search(browser, child.Get(), smallest, depth + 1, best);
        }
    }

    static std::optional<Area> accessiblePage(Browser &browser, const Area &bounds) {
        if (!browser.root) {
            if (FAILED(CoCreateInstance(
                    uia::automationClass, nullptr, CLSCTX_INPROC_SERVER, uia::automationId,
                    reinterpret_cast<void **>(browser.automation.ReleaseAndGetAddressOf()))) ||
                FAILED(browser.automation->RawViewCondition(browser.any.ReleaseAndGetAddressOf())))
                return {};
            if (FAILED(browser.automation->ElementFromHandle(browser.window, &browser.root)))
                return {};
        }
        auto area = areaOf(browser.page.Get());
        const auto now = GetTickCount64();
        if (!area || now - browser.searched > 1000) {
            browser.searched = now;
            browser.page.Reset();
            long long best = 0;
            search(browser, browser.root.Get(), size(bounds) / 10, 0, best);
            area = areaOf(browser.page.Get());
        }
        if (area && browser.firefox)
            area->top = std::max(area->top, suggestionsEnd(browser));
        return area;
    }

    static long suggestionsEnd(Browser &browser) {
        if (!browser.address) {
            Variant id;
            id.vt = VT_BSTR;
            id.bstrVal = SysAllocString(L"urlbar");
            ComPtr<uia::Condition> named;
            if (FAILED(browser.automation->CreatePropertyCondition(uia::idProperty, id, &named)) ||
                FAILED(browser.root->FindFirst(uia::descendantsScope, named.Get(),
                                               &browser.address)) ||
                !browser.address)
                return 0;
        }
        ComPtr<uia::ElementArray> parts;
        int count = 0;
        if (FAILED(browser.address->FindAll(uia::childrenScope, browser.any.Get(), &parts)) ||
            !parts || FAILED(parts->Length(&count))) {
            // Firefox made a new one, for example after a change of its toolbar.
            browser.address.Reset();
            return 0;
        }
        constexpr long shadow = 12;
        long end = 0;
        for (int i = 0; i < count; ++i) {
            ComPtr<uia::Element> part;
            if (SUCCEEDED(parts->Get(i, &part)))
                if (const auto area = areaOf(part.Get()))
                    end = std::max(end, area->bottom + shadow);
        }
        return end;
    }
};
} // namespace wgc
