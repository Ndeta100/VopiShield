#pragma once
#include "abi.hpp"
#include "output.hpp"

namespace wgc {
// Fills covered parts with the blurred colors around them. It reads a picture
// whose covered parts are already gone, so there is nothing to recover: a real
// blur of the text itself could be undone.
class Frost {
    ComPtr<ID3D11Texture2D> levels, coverage;
    ComPtr<ID3D11RenderTargetView> base, shown;
    ComPtr<ID3D11ShaderResourceView> levelsView, coverageView;
    ComPtr<ID3D11VertexShader> vertex;
    ComPtr<ID3D11PixelShader> keep, fill;
    ComPtr<ID3D11SamplerState> sampler;
    D3D11_VIEWPORT viewport{};

public:
    Frost(ID3D11Device *device, Size size) {
        viewport = {0, 0, float(size.width), float(size.height), 0, 1};
        D3D11_TEXTURE2D_DESC desc{};
        desc.Width = size.width;
        desc.Height = size.height;
        desc.ArraySize = desc.SampleDesc.Count = 1;
        desc.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
        desc.Format = DXGI_FORMAT_R8_UNORM;
        desc.MipLevels = 1;
        check(device->CreateTexture2D(&desc, nullptr, coverage.GetAddressOf()));
        check(device->CreateRenderTargetView(coverage.Get(), nullptr, shown.GetAddressOf()));
        check(
            device->CreateShaderResourceView(coverage.Get(), nullptr, coverageView.GetAddressOf()));
        desc.Format = DXGI_FORMAT_R16G16B16A16_FLOAT;
        desc.MipLevels = 0;
        desc.MiscFlags = D3D11_RESOURCE_MISC_GENERATE_MIPS;
        check(device->CreateTexture2D(&desc, nullptr, levels.GetAddressOf()));
        check(device->CreateRenderTargetView(levels.Get(), nullptr, base.GetAddressOf()));
        check(device->CreateShaderResourceView(levels.Get(), nullptr, levelsView.GetAddressOf()));
        const auto vs = OutputPass::compile("vertexMain", "vs_4_0");
        const auto first = OutputPass::compile("keepPixel", "ps_4_0");
        const auto second = OutputPass::compile("frostPixel", "ps_4_0");
        check(device->CreateVertexShader(vs->GetBufferPointer(), vs->GetBufferSize(), nullptr,
                                         vertex.GetAddressOf()));
        check(device->CreatePixelShader(first->GetBufferPointer(), first->GetBufferSize(), nullptr,
                                        keep.GetAddressOf()));
        check(device->CreatePixelShader(second->GetBufferPointer(), second->GetBufferSize(),
                                        nullptr, fill.GetAddressOf()));
        D3D11_SAMPLER_DESC sampling{};
        sampling.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR;
        sampling.AddressU = sampling.AddressV = sampling.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
        sampling.ComparisonFunc = D3D11_COMPARISON_NEVER;
        sampling.MaxAnisotropy = 1;
        sampling.MaxLOD = D3D11_FLOAT32_MAX;
        check(device->CreateSamplerState(&sampling, sampler.GetAddressOf()));
    }

    // `picture` holds only what may be seen. `areas` were copied into it, and
    // `covers` were removed from it again.
    void draw(ID3D11DeviceContext1 *context, ID3D11ShaderResourceView *picture,
              ID3D11RenderTargetView *target, const std::vector<D3D11_RECT> &areas,
              const std::vector<D3D11_RECT> &covers) {
        constexpr float none[4]{}, all[4]{1, 1, 1, 1};
        context->ClearRenderTargetView(shown.Get(), none);
        if (!areas.empty())
            context->ClearView(shown.Get(), all, areas.data(), UINT(areas.size()));
        if (!covers.empty())
            context->ClearView(shown.Get(), none, covers.data(), UINT(covers.size()));
        context->RSSetViewports(1, &viewport);
        context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        context->VSSetShader(vertex.Get(), nullptr, 0);
        context->PSSetSamplers(0, 1, sampler.GetAddressOf());
        pass(context, keep.Get(), picture, base.Get());
        context->GenerateMips(levelsView.Get());
        pass(context, fill.Get(), levelsView.Get(), target);
    }

private:
    void pass(ID3D11DeviceContext *context, ID3D11PixelShader *shader,
              ID3D11ShaderResourceView *source, ID3D11RenderTargetView *target) {
        context->OMSetRenderTargets(1, &target, nullptr);
        context->PSSetShader(shader, nullptr, 0);
        ID3D11ShaderResourceView *views[]{source, coverageView.Get()};
        context->PSSetShaderResources(0, 2, views);
        context->Draw(3, 0);
        ID3D11ShaderResourceView *empty[2]{};
        context->PSSetShaderResources(0, 2, empty);
        context->OMSetRenderTargets(0, nullptr, nullptr);
    }
};
} // namespace wgc
