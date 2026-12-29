#pragma once
#include <windows.h>
#include <mfapi.h>
#include <mferror.h>
#include <mfidl.h>
#include <wrl/client.h>

// Camera interfaces missing from MinGW headers. Method order and IDs follow
// Microsoft's published Win32 metadata.
namespace vcam {
using Microsoft::WRL::ComPtr;
constexpr HRESULT shutDown = static_cast<HRESULT>(0xC00D3E85);      // MF_E_SHUTDOWN
constexpr HRESULT badTransition = static_cast<HRESULT>(0xC00D3E82); // MF_E_INVALID_STATE_TRANSITION
struct MediaSourceEx : IMFMediaSource {
    virtual HRESULT STDMETHODCALLTYPE GetSourceAttributes(IMFAttributes **) = 0;
    virtual HRESULT STDMETHODCALLTYPE GetStreamAttributes(DWORD, IMFAttributes **) = 0;
    virtual HRESULT STDMETHODCALLTYPE SetD3DManager(IUnknown *) = 0;
};
struct MediaStream : IMFMediaEventGenerator {
    virtual HRESULT STDMETHODCALLTYPE GetMediaSource(IMFMediaSource **) = 0;
    virtual HRESULT STDMETHODCALLTYPE GetStreamDescriptor(IMFStreamDescriptor **) = 0;
    virtual HRESULT STDMETHODCALLTYPE RequestSample(IUnknown *) = 0;
};
struct MediaStream2 : MediaStream {
    virtual HRESULT STDMETHODCALLTYPE SetStreamState(int) = 0;
    virtual HRESULT STDMETHODCALLTYPE GetStreamState(int *) = 0;
};
struct ServiceProvider : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE GetService(REFGUID, REFIID, void **) = 0;
};
struct KsControl : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE KsProperty(void *, ULONG, void *, ULONG, ULONG *) = 0;
    virtual HRESULT STDMETHODCALLTYPE KsMethod(void *, ULONG, void *, ULONG, ULONG *) = 0;
    virtual HRESULT STDMETHODCALLTYPE KsEvent(void *, ULONG, void *, ULONG, ULONG *) = 0;
};
struct AllocatorControl : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE SetDefaultAllocator(DWORD, IUnknown *) = 0;
    virtual HRESULT STDMETHODCALLTYPE GetAllocatorUsage(DWORD, DWORD *, int *) = 0;
};
struct VirtualCamera : IMFAttributes {
    virtual HRESULT STDMETHODCALLTYPE AddDeviceSourceInfo(LPCWSTR) = 0;
    virtual HRESULT STDMETHODCALLTYPE AddProperty(const void *, ULONG, const BYTE *, ULONG) = 0;
    virtual HRESULT STDMETHODCALLTYPE AddRegistryEntry(LPCWSTR, LPCWSTR, DWORD, const BYTE *,
                                                       ULONG) = 0;
    virtual HRESULT STDMETHODCALLTYPE Start(IMFAsyncCallback *) = 0;
    virtual HRESULT STDMETHODCALLTYPE Stop() = 0;
    virtual HRESULT STDMETHODCALLTYPE Remove() = 0;
    virtual HRESULT STDMETHODCALLTYPE GetMediaSource(IMFMediaSource **) = 0;
    virtual HRESULT STDMETHODCALLTYPE SendCameraProperty(REFGUID, ULONG, ULONG, void *, ULONG,
                                                         void *, ULONG, ULONG *) = 0;
    virtual HRESULT STDMETHODCALLTYPE CreateSyncEvent(REFGUID, ULONG, ULONG, HANDLE,
                                                      IUnknown **) = 0;
    virtual HRESULT STDMETHODCALLTYPE CreateSyncSemaphore(REFGUID, ULONG, ULONG, HANDLE, LONG,
                                                          IUnknown **) = 0;
    virtual HRESULT STDMETHODCALLTYPE Shutdown() = 0;
};
using CreateVirtualCamera = HRESULT(WINAPI *)(int type, int lifetime, int access, LPCWSTR name,
                                              LPCWSTR source, const GUID *categories, ULONG count,
                                              VirtualCamera **);

constexpr GUID classId{
    0x6f1b2c0e, 0x93d4, 0x4b5a, {0x8e, 0x57, 0x2a, 0x7d, 0x0c, 0x4f, 0x9b, 0x31}};
constexpr GUID sourceExId{
    0x3c9b2eb9, 0x86d5, 0x4514, {0xa3, 0x94, 0xf5, 0x66, 0x64, 0xf9, 0xf0, 0xd8}};
constexpr GUID streamInterfaceId{
    0xd182108f, 0x4ec6, 0x443f, {0xaa, 0x42, 0xa7, 0x11, 0x06, 0xec, 0x82, 0x5f}};
constexpr GUID stream2Id{
    0xc5bc37d6, 0x75c7, 0x46a1, {0xa1, 0x32, 0x81, 0xb5, 0xf7, 0x23, 0xc2, 0x0f}};
constexpr GUID serviceId{
    0xfa993888, 0x4383, 0x415a, {0xa9, 0x30, 0xdd, 0x47, 0x2a, 0x8c, 0xf6, 0xf7}};
constexpr GUID ksControlId{
    0x28f54685, 0x06fd, 0x11d2, {0xb2, 0x7a, 0x00, 0xa0, 0xc9, 0x22, 0x31, 0x96}};
constexpr GUID allocatorId{
    0xda62b958, 0x3a38, 0x4a97, {0xbd, 0x27, 0x14, 0x9c, 0x64, 0x0c, 0x07, 0x71}};

constexpr GUID streamCategory{
    0x2939e7b8, 0xa62e, 0x4579, {0xb6, 0x74, 0xd4, 0x07, 0x3d, 0xfa, 0xbb, 0xba}};
constexpr GUID streamId{
    0x11bd5120, 0xd124, 0x446b, {0x88, 0xe6, 0x17, 0x06, 0x02, 0x57, 0xff, 0xf9}};
constexpr GUID streamShared{
    0x1cb378e9, 0xb279, 0x41d4, {0xaf, 0x97, 0x34, 0xa2, 0x43, 0xe6, 0x83, 0x20}};
constexpr GUID streamSourceTypes{
    0x17145fd1, 0x1b2b, 0x423c, {0x80, 0x01, 0x2b, 0x68, 0x33, 0xed, 0x35, 0x88}};
constexpr GUID videoCapture{
    0xfb6c4281, 0x0353, 0x11d1, {0x90, 0x5f, 0x00, 0x00, 0xc0, 0xcc, 0x16, 0xba}};
constexpr GUID sampleToken{
    0x8294da66, 0xf328, 0x4805, {0xb5, 0x51, 0x00, 0xde, 0xb4, 0xc5, 0x7a, 0x61}};
} // namespace vcam
