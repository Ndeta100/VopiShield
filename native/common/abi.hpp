#pragma once
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <roapi.h>
#include <winstring.h>
#include <d3d11.h>
#include <dxgi1_2.h>
#include <wrl/client.h>
#include <cstdint>

extern "C" HRESULT WINAPI CreateDirect3D11DeviceFromDXGIDevice(IDXGIDevice *, IInspectable **);

// Windows.Graphics.Capture metadata, x64 ABI. Declare only the vtable prefix
// used by this module so the same source works with MinGW and the Windows SDK.
namespace wgc {
using Microsoft::WRL::ComPtr;
struct Size {
    INT32 width, height;
};
struct Item : IInspectable {
    virtual HRESULT STDMETHODCALLTYPE DisplayName(HSTRING *) = 0;
    virtual HRESULT STDMETHODCALLTYPE GetSize(Size *) = 0;
};
struct Interop : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE CreateForWindow(HWND, REFIID, void **) = 0;
};
struct Session : IInspectable {
    virtual HRESULT STDMETHODCALLTYPE StartCapture() = 0;
};
struct Frame : IInspectable {
    virtual HRESULT STDMETHODCALLTYPE Surface(IInspectable **) = 0;
    virtual HRESULT STDMETHODCALLTYPE Timestamp(INT64 *) = 0;
    virtual HRESULT STDMETHODCALLTYPE ContentSize(Size *) = 0;
};
struct Pool : IInspectable {
    virtual HRESULT STDMETHODCALLTYPE Recreate(IInspectable *, INT32, INT32, Size) = 0;
    virtual HRESULT STDMETHODCALLTYPE Next(Frame **) = 0;
    virtual HRESULT STDMETHODCALLTYPE AddArrived(IUnknown *, INT64 *) = 0;
    virtual HRESULT STDMETHODCALLTYPE RemoveArrived(INT64) = 0;
    virtual HRESULT STDMETHODCALLTYPE CreateSession(Item *, Session **) = 0;
};
struct Factory : IInspectable {
    virtual HRESULT STDMETHODCALLTYPE CreateFreeThreaded(IInspectable *, INT32, INT32, Size,
                                                         Pool **) = 0;
};
struct DxgiAccess : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE GetInterface(REFIID, void **) = 0;
};
struct Closable : IInspectable {
    virtual HRESULT STDMETHODCALLTYPE Close() = 0;
};
constexpr GUID interopId{
    0x3628e81b, 0x3cac, 0x4c60, {0xb7, 0xf4, 0x23, 0xce, 0x0e, 0x0c, 0x33, 0x56}};
constexpr GUID itemId{0x79c3f95b, 0x31f7, 0x4ec2, {0xa4, 0x64, 0x63, 0x2e, 0xf5, 0xd3, 0x07, 0x60}};
constexpr GUID factoryId{
    0x589b103f, 0x6bbc, 0x5df5, {0xa9, 0x91, 0x02, 0xe2, 0x8b, 0x3b, 0x66, 0xd5}};
constexpr GUID dxgiId{0xa9b3d012, 0x3df2, 0x4ee3, {0xb8, 0xd1, 0x86, 0x95, 0xf4, 0x57, 0xd3, 0xc1}};
constexpr GUID closeId{
    0x30d5a829, 0x7fa4, 0x4026, {0x83, 0xbb, 0xd7, 0x5b, 0xae, 0x4e, 0xa9, 0x9e}};

inline void check(HRESULT hr) {
    if (FAILED(hr))
        throw hr;
}
template <class T> ComPtr<T> factory(const wchar_t *name, REFIID iid) {
    HSTRING text{};
    check(WindowsCreateString(name, static_cast<UINT32>(wcslen(name)), &text));
    ComPtr<T> result;
    HRESULT hr =
        RoGetActivationFactory(text, iid, reinterpret_cast<void **>(result.GetAddressOf()));
    WindowsDeleteString(text);
    check(hr);
    return result;
}
inline void close(IUnknown *obj) {
    ComPtr<Closable> closer;
    if (obj &&
        SUCCEEDED(obj->QueryInterface(closeId, reinterpret_cast<void **>(closer.GetAddressOf()))))
        closer->Close();
}
} // namespace wgc
