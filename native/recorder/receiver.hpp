#pragma once
#include "abi.hpp"
#include "share.hpp"
#include <d3d11_1.h>
#include "settings.hpp"
#include <vector>
#include <cstring>
#include <string>

// Where approved frames stay until the clock needs them.
enum class FrameStore { cpu, gpu, videoEncoder };

struct Receiver {
    using Pixel = uint32_t;
    const VideoSettings config;
    const UINT width, height;
    std::vector<Pixel> picture;
    std::vector<Pixel> cover;
    wgc::ComPtr<ID3D11Device1> device;
    wgc::ComPtr<ID3D11DeviceContext> context;
    wgc::ComPtr<ID3D11Texture2D> staging;
    wgc::ComPtr<ID3D11Texture2D> snapshot, shield;
    wgc::ComPtr<ID3D11Query> fence;
    Receiver(FrameStore store, VideoSettings settings)
        : config(settings), width(settings.width), height(settings.height) {
        wgc::ComPtr<ID3D11Device> base;
        wgc::check(D3D11CreateDevice(
            nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr,
            D3D11_CREATE_DEVICE_BGRA_SUPPORT |
                (store == FrameStore::videoEncoder ? D3D11_CREATE_DEVICE_VIDEO_SUPPORT : 0),
            nullptr, 0, D3D11_SDK_VERSION, base.GetAddressOf(), nullptr, context.GetAddressOf()));
        wgc::check(base.As(&device));
        D3D11_TEXTURE2D_DESC desc{};
        desc.Width = width;
        desc.Height = height;
        desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
        desc.SampleDesc.Count = desc.MipLevels = desc.ArraySize = 1;
        if (store != FrameStore::cpu) {
            desc.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
            wgc::check(device->CreateTexture2D(&desc, nullptr, snapshot.GetAddressOf()));
            wgc::check(device->CreateTexture2D(&desc, nullptr, shield.GetAddressOf()));
            wgc::ComPtr<ID3D11RenderTargetView> view;
            wgc::check(device->CreateRenderTargetView(shield.Get(), nullptr, view.GetAddressOf()));
            constexpr float dark[] = {17.f / 255, 24.f / 255, 39.f / 255, 1};
            context->ClearRenderTargetView(view.Get(), dark);
            D3D11_QUERY_DESC query{D3D11_QUERY_EVENT, 0};
            wgc::check(device->CreateQuery(&query, fence.GetAddressOf()));
            return;
        }
        picture.resize(width * height);
        cover.assign(width * height, 0xff111827);
        desc.Usage = D3D11_USAGE_STAGING;
        desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
        wgc::check(device->CreateTexture2D(&desc, nullptr, staging.GetAddressOf()));
    }
    void read(const std::string &token) {
        if (token.size() != 32 || token.find_first_not_of("0123456789abcdef") != std::string::npos)
            throw E_INVALIDARG;
        std::wstring name = texturePrefix;
        name.append(token.begin(), token.end());
        wgc::ComPtr<ID3D11Texture2D> texture;
        wgc::check(device->OpenSharedResourceByName(name.c_str(), DXGI_SHARED_RESOURCE_READ,
                                                    IID_PPV_ARGS(texture.GetAddressOf())));
        D3D11_TEXTURE2D_DESC desc{};
        texture->GetDesc(&desc);
        if (desc.Width != width || desc.Height != height ||
            desc.Format != DXGI_FORMAT_B8G8R8A8_UNORM || desc.MipLevels != 1 ||
            desc.ArraySize != 1 || desc.SampleDesc.Count != 1)
            throw E_INVALIDARG;
        if (snapshot) {
            // Preserve a private frame for repeats and fence before returning the producer lease.
            context->CopyResource(snapshot.Get(), texture.Get());
            context->End(fence.Get());
            context->Flush();
            const auto start = GetTickCount64();
            for (;;) {
                HRESULT hr =
                    context->GetData(fence.Get(), nullptr, 0, D3D11_ASYNC_GETDATA_DONOTFLUSH);
                wgc::check(hr);
                if (hr == S_OK)
                    break;
                if (GetTickCount64() - start >= 100)
                    throw E_ABORT;
                Sleep(1);
            }
            wgc::check(device->GetDeviceRemovedReason());
            return;
        }
        context->CopyResource(staging.Get(), texture.Get());
        D3D11_MAPPED_SUBRESOURCE map{};
        context->Flush();
        const auto start = GetTickCount64();
        for (;;) {
            auto result =
                context->Map(staging.Get(), 0, D3D11_MAP_READ, D3D11_MAP_FLAG_DO_NOT_WAIT, &map);
            if (result != DXGI_ERROR_WAS_STILL_DRAWING) {
                wgc::check(result);
                break;
            }
            if (GetTickCount64() - start >= 100)
                throw E_ABORT;
            Sleep(1);
        }
        for (UINT row = 0; row < height; ++row)
            std::memcpy(&picture[row * width],
                        static_cast<const char *>(map.pData) + row * map.RowPitch, width * 4);
        context->Unmap(staging.Get(), 0);
        wgc::check(device->GetDeviceRemovedReason());
    }
};
