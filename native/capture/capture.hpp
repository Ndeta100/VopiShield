#pragma once
#include "masks.hpp"
#include "frost.hpp"
#include "output.hpp"
#include "page.hpp"
#include "share.hpp"
#include "watch.hpp"
#include <array>
#include <optional>
#include <utility>

namespace wgc {
struct Slot {
    ComPtr<ID3D11Texture2D> texture;
    ComPtr<ID3D11RenderTargetView> target;
    HANDLE handle{};
    GUID name{};
    bool busy{};
    ~Slot() {
        if (handle)
            CloseHandle(handle);
    }
};

// How covered parts look. Black unless the user chooses otherwise.
struct CoverStyle {
    std::array<float, 4> color{0, 0, 0, 1};
    bool frosted{};
};

struct Capture {
    // Reported with every picture.
    enum class PageState : uint32_t { none, unprotected, found, missing };
    HWND window{};
    DWORD process{}, thread{};
    Size size{};
    ComPtr<ID3D11Device> device;
    ComPtr<ID3D11DeviceContext> context;
    ComPtr<ID3D11DeviceContext1> painter;
    ComPtr<ID3D11Query> fence;
    ComPtr<IInspectable> runtime;
    ComPtr<Item> item;
    ComPtr<Pool> pool;
    ComPtr<Session> session;
    // Separate pools prevent preview references from consuming output slots.
    static constexpr int poolSize = 4;
    std::array<Slot, 2 * poolSize> slots;
    OutputPass output;
    ComPtr<ID3D11Texture2D> masked;
    ComPtr<ID3D11RenderTargetView> maskedTarget;
    ComPtr<ID3D11ShaderResourceView> maskedView;
    // Never export this texture. It also lets a stationary window be remasked.
    ComPtr<ID3D11Texture2D> latest;
    std::vector<D3D11_BOX> visible;
    // Null while automatic hiding is off.
    std::unique_ptr<Watch> watch;
    std::vector<D3D11_RECT> found;
    uint32_t hidden{};
    CoverStyle style;
    std::unique_ptr<Frost> frost;
    // Set while the frame of a browser is hidden.
    std::unique_ptr<PageFinder> finder;
    PageArea pages;
    std::optional<Area> open;
    uint64_t answered{};
    // A checked picture that waits for its page measurement.
    struct {
        ComPtr<ID3D11Texture2D> picture;
        std::vector<D3D11_RECT> found;
        uint32_t hidden{};
        uint64_t ticket{};
        bool watched{};
    } incoming;
    bool browser{};
    uint32_t version{};
    bool dirty{}, previewDirty{}, watched{}, waiting{};

    void configure(uint32_t revision, const Mask *masks, size_t count) {
        if (!revision || revision != version + 1)
            throw E_INVALIDARG;
        visible = visibleAreas(size, masks, count);
        version = revision;
        dirty = true;
    }
    void paint(const CoverStyle &next) {
        style = next;
        dirty = latest != nullptr;
    }
    // Shows only the page of a browser, not its tabs, address or bookmarks.
    void hideFrame(bool on) {
        if (!browser || on == (finder != nullptr))
            return;
        finder = on ? std::make_unique<PageFinder>(window) : nullptr;
        pages = {};
        open.reset();
        dirty = latest != nullptr;
    }
    PageState pageState() const {
        if (!browser)
            return PageState::none;
        if (!finder)
            return PageState::unprotected;
        return open ? PageState::found : PageState::missing;
    }
    uint64_t measure() { return finder ? finder->request() : 0; }
    // Applies to the current picture as well, so a still window is checked too.
    void hide(detect::Rules rules) {
        if (!rules.emails && !rules.cards && !rules.keys && rules.words.empty()) {
            watch.reset();
            found.clear();
            hidden = 0;
            incoming.found.clear();
            incoming.hidden = 0;
            dirty = latest != nullptr;
        } else if (watch) {
            watch->detector.setRules(std::move(rules));
        } else {
            watch = std::make_unique<Watch>(device.Get(), size, std::move(rules));
            // The newest picture is the one to check.
            if (waiting) {
                latest = incoming.picture;
                watched = std::exchange(incoming.watched, true);
                waiting = false;
            }
            if (latest)
                watch->submit(context.Get(), latest.Get(), measure());
        }
    }
    ~Capture() {
        close(session.Get());
        close(pool.Get());
        close(runtime.Get());
    }

    void validate() const {
        DWORD pid{};
        if (!thread || GetWindowThreadProcessId(window, &pid) != thread || pid != process ||
            !IsWindowVisible(window) || IsIconic(window))
            throw E_HANDLE;
    }
    void start(HWND target, detect::Rules rules, bool pageOnly) {
        window = target;
        thread = GetWindowThreadProcessId(window, &process);
        validate();
        browser = isBrowser(process);
        auto interop = factory<Interop>(L"Windows.Graphics.Capture.GraphicsCaptureItem", interopId);
        check(interop->CreateForWindow(window, itemId,
                                       reinterpret_cast<void **>(item.GetAddressOf())));
        check(item->GetSize(&size));
        if (size.width <= 0 || size.height <= 0 || size.width > 8192 || size.height > 8192 ||
            size.width * size.height > 16777216)
            throw E_INVALIDARG;

        check(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr,
                                D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION,
                                device.GetAddressOf(), nullptr, context.GetAddressOf()));
        check(context.As(&painter));
        ComPtr<IDXGIDevice> dxgi;
        check(device.As(&dxgi));
        check(CreateDirect3D11DeviceFromDXGIDevice(dxgi.Get(), runtime.GetAddressOf()));
        D3D11_QUERY_DESC query{D3D11_QUERY_EVENT, 0};
        check(device->CreateQuery(&query, fence.GetAddressOf()));
        auto maker =
            factory<Factory>(L"Windows.Graphics.Capture.Direct3D11CaptureFramePool", factoryId);
        check(maker->CreateFreeThreaded(runtime.Get(), DXGI_FORMAT_B8G8R8A8_UNORM, 2, size,
                                        pool.GetAddressOf()));
        check(pool->CreateSession(item.Get(), session.GetAddressOf()));
        visible = visibleAreas(size, nullptr, 0);
        output.init(device.Get(), size);
        D3D11_TEXTURE2D_DESC desc{};
        desc.Width = size.width;
        desc.Height = size.height;
        desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
        desc.SampleDesc.Count = desc.MipLevels = desc.ArraySize = 1;
        desc.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
        check(device->CreateTexture2D(&desc, nullptr, masked.GetAddressOf()));
        check(device->CreateRenderTargetView(masked.Get(), nullptr, maskedTarget.GetAddressOf()));
        check(device->CreateShaderResourceView(masked.Get(), nullptr, maskedView.GetAddressOf()));
        // Before the first frame, so that nothing is ever shown unchecked.
        hideFrame(pageOnly);
        hide(std::move(rules));
        check(session->StartCapture());
    }
    void allocate(Slot &slot, UINT width, UINT height, bool program = false) {
        D3D11_TEXTURE2D_DESC desc{};
        desc.Width = width;
        desc.Height = height;
        desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
        desc.SampleDesc.Count = desc.MipLevels = desc.ArraySize = 1;
        desc.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
        desc.MiscFlags = D3D11_RESOURCE_MISC_SHARED_NTHANDLE | D3D11_RESOURCE_MISC_SHARED;
        check(device->CreateTexture2D(&desc, nullptr, slot.texture.GetAddressOf()));
        check(device->CreateRenderTargetView(slot.texture.Get(), nullptr,
                                             slot.target.GetAddressOf()));
        ComPtr<IDXGIResource1> resource;
        check(slot.texture.As(&resource));
        if (program)
            check(CoCreateGuid(&slot.name));
        const auto key = textureName(slot.name);
        DWORD access = DXGI_SHARED_RESOURCE_READ;
        if (!program)
            access |= DXGI_SHARED_RESOURCE_WRITE;
        check(resource->CreateSharedHandle(nullptr, access, program ? key.c_str() : nullptr,
                                           &slot.handle));
    }
    void refresh(Frame *frame) {
        Size actual{};
        check(frame->ContentSize(&actual));
        if (actual.width != size.width || actual.height != size.height)
            throw E_INVALIDARG;
        ComPtr<IInspectable> surface;
        check(frame->Surface(surface.GetAddressOf()));
        ComPtr<DxgiAccess> access;
        check(surface->QueryInterface(dxgiId, reinterpret_cast<void **>(access.GetAddressOf())));
        ComPtr<ID3D11Texture2D> texture;
        check(access->GetInterface(IID_PPV_ARGS(texture.GetAddressOf())));
        D3D11_TEXTURE2D_DESC desc{};
        texture->GetDesc(&desc);
        if (desc.Width != UINT(size.width) || desc.Height != UINT(size.height) ||
            desc.Format != DXGI_FORMAT_B8G8R8A8_UNORM)
            throw E_INVALIDARG;
        // From here on the page is measured, so never before the picture.
        const auto ticket = measure();
        if (watch) {
            watch->submit(context.Get(), texture.Get(), ticket);
            return;
        }
        // A picture that is shown or was watched may still be in use.
        if (!incoming.picture || incoming.watched) {
            desc.BindFlags = desc.MiscFlags = desc.CPUAccessFlags = 0;
            desc.Usage = D3D11_USAGE_DEFAULT;
            check(
                device->CreateTexture2D(&desc, nullptr, incoming.picture.ReleaseAndGetAddressOf()));
        }
        context->CopyResource(incoming.picture.Get(), texture.Get());
        incoming.watched = false;
        incoming.ticket = ticket;
        incoming.found.clear();
        incoming.hidden = 0;
        waiting = true;
    }
    struct HeldFrame {
        ComPtr<Frame> frame;
        ~HeldFrame() { close(frame.Get()); }
    };
    // Both calls execute serially on one worker. Output drives capture even
    // when the renderer has not returned its preview slots.
    void acquire(HeldFrame &held) {
        validate();
        // A frame that cannot be checked yet stays in the pool.
        if (!waiting && (!watch || watch->ready()))
            check(pool->Next(held.frame.GetAddressOf()));
        if (held.frame)
            refresh(held.frame.Get());
        if (watch && !waiting)
            if (auto seen = watch->poll(context.Get())) {
                incoming.picture = seen->picture;
                incoming.watched = waiting = true;
                incoming.hidden = seen->hidden;
                incoming.ticket = seen->ticket;
                incoming.found.clear();
                for (const auto &box : seen->boxes)
                    incoming.found.push_back({box.left, box.top, box.right, box.bottom});
            }
        // Only a picture whose text was checked, and whose page was measured
        // after it was taken, replaces the current one.
        const bool measured =
            !finder || finder->wait(waiting ? incoming.ticket : 0, std::chrono::milliseconds(4));
        if (finder && measured) {
            const auto now = pages.next(GetTickCount64(), finder->page(),
                                        MulDiv(48, int(GetDpiForWindow(window)), 96));
            dirty |= now != open;
            open = now;
            answered = GetTickCount64();
        } else if (finder && open && GetTickCount64() - answered > PageArea::patience) {
            // The browser does not answer.
            open.reset();
            pages = {};
            dirty = true;
        }
        if (waiting && measured) {
            std::swap(latest, incoming.picture);
            std::swap(watched, incoming.watched);
            found.swap(incoming.found);
            hidden = incoming.hidden;
            waiting = false;
            dirty = true;
        }
        if (!dirty || !latest)
            return;
        draw();
        dirty = false;
        previewDirty = true;
    }
    void draw() {
        constexpr float black[4]{0, 0, 0, 1};
        const float *cover = style.frosted ? black : style.color.data();
        // Clear even reused slots before copying exclusively permitted pixels.
        context->ClearRenderTargetView(maskedTarget.Get(), cover);
        std::vector<D3D11_RECT> shown;
        for (D3D11_BOX box : visible) {
            if (finder) {
                const auto part = open ? open->overlap({long(box.left), long(box.top),
                                                        long(box.right), long(box.bottom)})
                                       : Area{};
                if (part.empty())
                    continue;
                box = {UINT(part.left), UINT(part.top), 0, UINT(part.right), UINT(part.bottom), 1};
            }
            context->CopySubresourceRegion(masked.Get(), 0, box.left, box.top, 0, latest.Get(), 0,
                                           &box);
            shown.push_back({long(box.left), long(box.top), long(box.right), long(box.bottom)});
        }
        // Nothing reads this texture before the covers below are drawn.
        if (!found.empty())
            painter->ClearView(maskedTarget.Get(), cover, found.data(), UINT(found.size()));
        if (!style.frosted)
            return;
        if (!frost)
            frost = std::make_unique<Frost>(device.Get(), size);
        frost->draw(painter.Get(), maskedView.Get(), maskedTarget.Get(), shown, found);
    }
    int next() {
        int i = 0;
        while (i < poolSize && slots[i].busy)
            ++i;
        if (i == poolSize)
            return -1;
        HeldFrame held;
        acquire(held);
        if (!previewDirty)
            return -1;
        auto &slot = slots[i];
        if (!slot.texture)
            allocate(slot, size.width, size.height);
        context->CopyResource(slot.texture.Get(), masked.Get());
        finish();
        previewDirty = false;
        slot.busy = true;
        return i;
    }
    int protectedFrame(uint32_t revision) {
        // acquire() applies a pending mask change before anything is drawn.
        if (revision != version || !latest)
            return -1;
        // Outputs can have different sizes. Reuse a texture that fits before
        // replacing one that does not.
        for (const bool replace : {false, true}) {
            for (int i = poolSize; i < 2 * poolSize; ++i) {
                auto &slot = slots[i];
                if (slot.busy)
                    continue;
                // Only retire idle slots. Previous recordings may still own a lease.
                if (slot.texture) {
                    D3D11_TEXTURE2D_DESC desc{};
                    slot.texture->GetDesc(&desc);
                    if (desc.Width != output.width || desc.Height != output.height) {
                        if (!replace)
                            continue;
                        CloseHandle(slot.handle);
                        slot.handle = nullptr;
                        slot.target.Reset();
                        slot.texture.Reset();
                    }
                }
                if (!slot.texture)
                    allocate(slot, output.width, output.height, true);
                HeldFrame held;
                acquire(held);
                output.draw(context.Get(), maskedView.Get(), slot.target.Get());
                finish();
                slot.busy = true;
                return i;
            }
        }
        return -1;
    }
    void finish() {
        context->End(fence.Get());
        context->Flush();
        const auto start = GetTickCount64();
        for (;;) {
            auto result = context->GetData(fence.Get(), nullptr, 0, D3D11_ASYNC_GETDATA_DONOTFLUSH);
            check(result);
            if (result == S_OK)
                break;
            if (GetTickCount64() - start >= 150)
                throw E_ABORT;
            Sleep(1);
        }
        validate();
        check(device->GetDeviceRemovedReason());
    }
};
} // namespace wgc
