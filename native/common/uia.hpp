#pragma once
#include <windows.h>
#include <oleauto.h>

// The few UI Automation calls that VopiShield needs. MinGW ships no
// declarations for them. The order of the functions is the published ABI.
namespace uia {
constexpr GUID automationClass{
    0xff48dba4, 0x60ef, 0x4201, {0xaa, 0x87, 0x54, 0x10, 0x3e, 0xef, 0x59, 0x4e}};
constexpr GUID automationId{
    0x30cbe57d, 0xd9d0, 0x452a, {0xab, 0x13, 0x7a, 0xc5, 0xac, 0x48, 0x25, 0xee}};

enum : int { childrenScope = 2, descendantsScope = 4 };
enum : int { rectangleProperty = 30001, typeProperty = 30003, idProperty = 30011 };
enum : int { offscreenProperty = 30022 };
enum : int { documentType = 50030 };

struct Condition : IUnknown {};
struct Element;
struct ElementArray : IUnknown {
    virtual HRESULT __stdcall Length(int *) = 0;
    virtual HRESULT __stdcall Get(int, Element **) = 0;
};
struct Element : IUnknown {
    virtual HRESULT __stdcall SetFocus() = 0;
    virtual HRESULT __stdcall GetRuntimeId(SAFEARRAY **) = 0;
    virtual HRESULT __stdcall FindFirst(int, Condition *, Element **) = 0;
    virtual HRESULT __stdcall FindAll(int, Condition *, ElementArray **) = 0;
    virtual HRESULT __stdcall FindFirstBuildCache() = 0;
    virtual HRESULT __stdcall FindAllBuildCache() = 0;
    virtual HRESULT __stdcall BuildUpdatedCache() = 0;
    virtual HRESULT __stdcall GetCurrentPropertyValue(int, VARIANT *) = 0;
};
struct Automation : IUnknown {
    virtual HRESULT __stdcall CompareElements() = 0;
    virtual HRESULT __stdcall CompareRuntimeIds() = 0;
    virtual HRESULT __stdcall GetRootElement() = 0;
    virtual HRESULT __stdcall ElementFromHandle(HWND, Element **) = 0;
    virtual HRESULT __stdcall ElementFromPoint() = 0;
    virtual HRESULT __stdcall GetFocusedElement() = 0;
    virtual HRESULT __stdcall GetRootElementBuildCache() = 0;
    virtual HRESULT __stdcall ElementFromHandleBuildCache() = 0;
    virtual HRESULT __stdcall ElementFromPointBuildCache() = 0;
    virtual HRESULT __stdcall GetFocusedElementBuildCache() = 0;
    virtual HRESULT __stdcall CreateTreeWalker() = 0;
    virtual HRESULT __stdcall ControlViewWalker() = 0;
    virtual HRESULT __stdcall ContentViewWalker() = 0;
    virtual HRESULT __stdcall RawViewWalker() = 0;
    virtual HRESULT __stdcall RawViewCondition(Condition **) = 0;
    virtual HRESULT __stdcall ControlViewCondition() = 0;
    virtual HRESULT __stdcall ContentViewCondition() = 0;
    virtual HRESULT __stdcall CreateCacheRequest() = 0;
    virtual HRESULT __stdcall CreateTrueCondition() = 0;
    virtual HRESULT __stdcall CreateFalseCondition() = 0;
    virtual HRESULT __stdcall CreatePropertyCondition(int, VARIANT, Condition **) = 0;
};
} // namespace uia
