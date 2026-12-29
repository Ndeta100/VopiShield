#pragma once
#include <wrl/client.h>

// Takes over the reference a new object starts with. ComPtr::Attach would do,
// but MinGW's version adds a reference and leaks the object.
template <class T> Microsoft::WRL::ComPtr<T> adopt(T *object) {
    Microsoft::WRL::ComPtr<T> result;
    *result.GetAddressOf() = object;
    return result;
}
