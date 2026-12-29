#pragma once
#include "handle.hpp"
#include "receiver.hpp"
#include <algorithm>
#include <atomic>
#include <stdexcept>

// A plain window that other apps can share. It only ever shows the private,
// already-masked snapshot or the cover, and closes with this process.
//
// The window lives on its own thread. Dragging a window blocks its message
// loop, which must never block the watchdog that decides when to cover.
class LiveOutput {
    Receiver &gpu;
    wgc::ComPtr<IDXGISwapChain1> chain;
    Handle ready, thread;
    HWND window{};
    std::atomic<bool> gone{};

    static LRESULT CALLBACK procedure(HWND hwnd, UINT message, WPARAM w, LPARAM l) {
        if (message == WM_NCCREATE)
            SetWindowLongPtrW(
                hwnd, GWLP_USERDATA,
                reinterpret_cast<LONG_PTR>(reinterpret_cast<CREATESTRUCTW *>(l)->lpCreateParams));
        auto *self = reinterpret_cast<LiveOutput *>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
        switch (message) {
        case WM_SYSCOMMAND:
            // A minimized window stops updating in the apps that share it.
            if ((w & 0xfff0) == SC_MINIMIZE)
                return 0;
            break;
        case WM_CLOSE:
            // The clock thread owns the swap chain, so it ends the output.
            if (self)
                self->gone = true;
            ShowWindow(hwnd, SW_HIDE);
            return 0;
        case WM_APP:
            DestroyWindow(hwnd);
            return 0;
        case WM_DESTROY:
            PostQuitMessage(0);
            return 0;
        }
        return DefWindowProcW(hwnd, message, w, l);
    }
    void create() {
        WNDCLASSW type{};
        type.lpfnWndProc = procedure;
        type.hInstance = GetModuleHandleW(nullptr);
        type.hCursor = LoadCursorW(nullptr, reinterpret_cast<LPCWSTR>(IDC_ARROW));
        type.hbrBackground = static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH));
        type.lpszClassName = L"VopiShieldLiveOutput";
        RegisterClassW(&type);
        constexpr DWORD style = WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU;
        RECT area{0, 0, 1280, 720};
        SystemParametersInfoW(SPI_GETWORKAREA, 0, &area, 0);
        // Use one window pixel per video pixel when the screen has room.
        RECT frame{};
        AdjustWindowRect(&frame, style, FALSE);
        const LONG roomX = area.right - area.left - (frame.right - frame.left);
        const LONG roomY = area.bottom - area.top - (frame.bottom - frame.top);
        const double scale = std::min({1.0, double(roomX) / gpu.width, double(roomY) / gpu.height});
        RECT bounds{0, 0, LONG(gpu.width * scale), LONG(gpu.height * scale)};
        AdjustWindowRect(&bounds, style, FALSE);
        window = CreateWindowExW(0, type.lpszClassName, L"VopiShield Live Output", style, area.left,
                                 area.top, bounds.right - bounds.left, bounds.bottom - bounds.top,
                                 nullptr, nullptr, type.hInstance, this);
    }
    static DWORD WINAPI pump(void *data) {
        auto *self = static_cast<LiveOutput *>(data);
        self->create();
        const bool created = self->window != nullptr;
        SetEvent(self->ready.value);
        MSG message{};
        while (created && GetMessageW(&message, nullptr, 0, 0) > 0) {
            TranslateMessage(&message);
            DispatchMessageW(&message);
        }
        return 0;
    }

public:
    explicit LiveOutput(Receiver &receiver) : gpu(receiver) {}
    LiveOutput(const LiveOutput &) = delete;
    LiveOutput &operator=(const LiveOutput &) = delete;
    ~LiveOutput() {
        chain.Reset();
        if (window)
            PostMessageW(window, WM_APP, 0, 0);
        if (thread.value)
            WaitForSingleObject(thread.value, 2000);
    }
    void start() {
        SetProcessDPIAware();
        ready.value = CreateEventW(nullptr, TRUE, FALSE, nullptr);
        thread.value = CreateThread(nullptr, 0, pump, this, 0, nullptr);
        if (!ready.value || !thread.value ||
            WaitForSingleObject(ready.value, 5000) != WAIT_OBJECT_0 || !window)
            throw std::runtime_error("window");
        wgc::ComPtr<IDXGIDevice> device;
        wgc::ComPtr<IDXGIAdapter> adapter;
        wgc::ComPtr<IDXGIFactory2> factory;
        wgc::check(gpu.device.As(&device));
        wgc::check(device->GetAdapter(adapter.GetAddressOf()));
        wgc::check(adapter->GetParent(IID_PPV_ARGS(factory.GetAddressOf())));
        DXGI_SWAP_CHAIN_DESC1 desc{};
        desc.Width = gpu.width;
        desc.Height = gpu.height;
        desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
        desc.SampleDesc.Count = 1;
        desc.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
        desc.BufferCount = 2;
        desc.Scaling = DXGI_SCALING_STRETCH;
        desc.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD;
        wgc::check(factory->CreateSwapChainForHwnd(gpu.device.Get(), window, &desc, nullptr,
                                                   nullptr, chain.GetAddressOf()));
        factory->MakeWindowAssociation(window, DXGI_MWA_NO_ALT_ENTER);
        // Draw the cover before the window can be seen.
        write(false);
        ShowWindowAsync(window, SW_SHOWNOACTIVATE);
    }
    bool closed() const { return gone; }
    void write(bool valid) {
        wgc::ComPtr<ID3D11Texture2D> target;
        wgc::check(chain->GetBuffer(0, IID_PPV_ARGS(target.GetAddressOf())));
        gpu.context->CopyResource(target.Get(), valid ? gpu.snapshot.Get() : gpu.shield.Get());
        wgc::check(chain->Present(0, 0));
    }
};
