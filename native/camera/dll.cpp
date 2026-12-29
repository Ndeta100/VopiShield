#include "source.hpp"
#include <new>

using namespace vcam;

// Windows creates this object, sets attributes on it and asks it for the
// media source. Attribute calls go to a standard store.
class Activator final : public Counted, public IMFActivate {
    ComPtr<IMFAttributes> store;
    ComPtr<Source> source;
    std::mutex lock;

public:
    HRESULT initialize() { return MFCreateAttributes(store.GetAddressOf(), 4); }
    VCAM_REFERENCES
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id, void **out) override {
        if (!out)
            return E_POINTER;
        *out = nullptr;
        if (!IsEqualGUID(id, IID_IUnknown) && !IsEqualGUID(id, IID_IMFAttributes) &&
            !IsEqualGUID(id, IID_IMFActivate))
            return E_NOINTERFACE;
        *out = static_cast<IMFActivate *>(this);
        retain();
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE ActivateObject(REFIID id, void **out) override {
        if (!out)
            return E_POINTER;
        *out = nullptr;
        std::lock_guard hold(lock);
        if (!source) {
            ComPtr<Source> created;
            created = adopt(new (std::nothrow) Source());
            if (!created)
                return E_OUTOFMEMORY;
            VCAM_TRY(created->initialize(store.Get()));
            source = created;
        }
        return source->QueryInterface(id, out);
    }
    HRESULT STDMETHODCALLTYPE ShutdownObject() override {
        ComPtr<Source> ending;
        {
            std::lock_guard hold(lock);
            ending.Swap(source);
        }
        if (ending)
            ending->Shutdown();
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE DetachObject() override {
        std::lock_guard hold(lock);
        source.Reset();
        return S_OK;
    }

#define FORWARD(name, parameters, arguments)                                                       \
    HRESULT STDMETHODCALLTYPE name parameters override {                                           \
        return store->name arguments;                                                              \
    }
    FORWARD(GetItem, (REFGUID k, PROPVARIANT *v), (k, v))
    FORWARD(GetItemType, (REFGUID k, MF_ATTRIBUTE_TYPE *v), (k, v))
    FORWARD(CompareItem, (REFGUID k, REFPROPVARIANT v, BOOL *r), (k, v, r))
    FORWARD(Compare, (IMFAttributes * o, MF_ATTRIBUTES_MATCH_TYPE t, BOOL *r), (o, t, r))
    FORWARD(GetUINT32, (REFGUID k, UINT32 *v), (k, v))
    FORWARD(GetUINT64, (REFGUID k, UINT64 *v), (k, v))
    FORWARD(GetDouble, (REFGUID k, double *v), (k, v))
    FORWARD(GetGUID, (REFGUID k, GUID *v), (k, v))
    FORWARD(GetStringLength, (REFGUID k, UINT32 *n), (k, n))
    FORWARD(GetString, (REFGUID k, LPWSTR v, UINT32 n, UINT32 *l), (k, v, n, l))
    FORWARD(GetAllocatedString, (REFGUID k, LPWSTR *v, UINT32 *n), (k, v, n))
    FORWARD(GetBlobSize, (REFGUID k, UINT32 *n), (k, n))
    FORWARD(GetBlob, (REFGUID k, UINT8 *v, UINT32 n, UINT32 *l), (k, v, n, l))
    FORWARD(GetAllocatedBlob, (REFGUID k, UINT8 **v, UINT32 *n), (k, v, n))
    FORWARD(GetUnknown, (REFGUID k, REFIID i, LPVOID *v), (k, i, v))
    FORWARD(SetItem, (REFGUID k, REFPROPVARIANT v), (k, v))
    FORWARD(DeleteItem, (REFGUID k), (k))
    FORWARD(DeleteAllItems, (), ())
    FORWARD(SetUINT32, (REFGUID k, UINT32 v), (k, v))
    FORWARD(SetUINT64, (REFGUID k, UINT64 v), (k, v))
    FORWARD(SetDouble, (REFGUID k, double v), (k, v))
    FORWARD(SetGUID, (REFGUID k, REFGUID v), (k, v))
    FORWARD(SetString, (REFGUID k, LPCWSTR v), (k, v))
    FORWARD(SetBlob, (REFGUID k, const UINT8 *v, UINT32 n), (k, v, n))
    FORWARD(SetUnknown, (REFGUID k, IUnknown *v), (k, v))
    FORWARD(LockStore, (), ())
    FORWARD(UnlockStore, (), ())
    FORWARD(GetCount, (UINT32 * n), (n))
    FORWARD(GetItemByIndex, (UINT32 i, GUID *k, PROPVARIANT *v), (i, k, v))
    FORWARD(CopyAllItems, (IMFAttributes * o), (o))
#undef FORWARD
};

class Factory final : public Counted, public IClassFactory {
public:
    VCAM_REFERENCES
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id, void **out) override {
        if (!out)
            return E_POINTER;
        *out = nullptr;
        if (!IsEqualGUID(id, IID_IUnknown) && !IsEqualGUID(id, IID_IClassFactory))
            return E_NOINTERFACE;
        *out = static_cast<IClassFactory *>(this);
        retain();
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE CreateInstance(IUnknown *outer, REFIID id, void **out) override {
        if (!out)
            return E_POINTER;
        *out = nullptr;
        if (outer)
            return CLASS_E_NOAGGREGATION;
        ComPtr<Activator> created;
        created = adopt(new (std::nothrow) Activator());
        if (!created)
            return E_OUTOFMEMORY;
        VCAM_TRY(created->initialize());
        return created->QueryInterface(id, out);
    }
    HRESULT STDMETHODCALLTYPE LockServer(BOOL keep) override {
        objects += keep ? 1 : -1;
        return S_OK;
    }
};

STDAPI DllGetClassObject(REFCLSID wanted, REFIID id, LPVOID *out) {
    if (!out)
        return E_POINTER;
    *out = nullptr;
    if (!IsEqualGUID(wanted, classId))
        return CLASS_E_CLASSNOTAVAILABLE;
    ComPtr<Factory> factory;
    factory = adopt(new (std::nothrow) Factory());
    return factory ? factory->QueryInterface(id, out) : E_OUTOFMEMORY;
}
STDAPI DllCanUnloadNow() {
    return objects == 0 ? S_OK : S_FALSE;
}
