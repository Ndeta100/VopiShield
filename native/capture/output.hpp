#pragma once
#include "abi.hpp"
#include <d3dcompiler.h>
#include <algorithm>
#include <cstdio>

namespace wgc {
// The output pass can sample only the private, already-redacted texture.
// The original capture surface is never bound to the pixel shader.
struct OutputPass {
    UINT width = 1280, height = 720;
    ComPtr<ID3D11VertexShader> vertex;
    ComPtr<ID3D11PixelShader> pixel;
    ComPtr<ID3D11SamplerState> sampler;
    D3D11_VIEWPORT viewport{};

    static ComPtr<ID3DBlob> compile(const char *entry, const char *profile) {
        static constexpr char shader[] = R"(
            struct V { float4 pos : SV_POSITION; float2 uv : TEXCOORD0; };
            V vertexMain(uint id : SV_VertexID) {
                V v;
                v.uv = float2((id << 1) & 2, id & 2);
                v.pos = float4(v.uv * float2(2,-2) + float2(-1,1), 0, 1);
                return v;
            }
            Texture2D masked : register(t0);
            SamplerState linearClamp : register(s0);
            float4 outputPixel(V v) : SV_TARGET {
                return float4(masked.Sample(linearClamp, v.uv).rgb, 1);
            }
        )";
        ComPtr<ID3DBlob> code;
        ComPtr<ID3DBlob> errors;
        const HRESULT result =
            D3DCompile(shader, sizeof(shader) - 1, nullptr, nullptr, nullptr, entry, profile,
                       D3DCOMPILE_ENABLE_STRICTNESS, 0, code.GetAddressOf(), errors.GetAddressOf());
        if (FAILED(result) && errors)
            std::fprintf(stderr, "Output shader: %s\n",
                         static_cast<const char *>(errors->GetBufferPointer()));
        check(result);
        return code;
    }

    void init(ID3D11Device *device, Size source) {
        auto vs = compile("vertexMain", "vs_4_0");
        auto ps = compile("outputPixel", "ps_4_0");
        check(device->CreateVertexShader(vs->GetBufferPointer(), vs->GetBufferSize(), nullptr,
                                         vertex.GetAddressOf()));
        check(device->CreatePixelShader(ps->GetBufferPointer(), ps->GetBufferSize(), nullptr,
                                        pixel.GetAddressOf()));
        D3D11_SAMPLER_DESC desc{};
        desc.Filter = D3D11_FILTER_MIN_MAG_LINEAR_MIP_POINT;
        desc.AddressU = desc.AddressV = desc.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
        desc.ComparisonFunc = D3D11_COMPARISON_NEVER;
        desc.MaxAnisotropy = 1;
        check(device->CreateSamplerState(&desc, sampler.GetAddressOf()));
        resize(source, height);
    }
    void resize(Size source, UINT resolution) {
        if (resolution != 720 && resolution != 1080)
            throw E_INVALIDARG;
        height = resolution;
        width = height * 16 / 9;
        const float scale = std::min(float(width) / source.width, float(height) / source.height);
        const float w = source.width * scale, h = source.height * scale;
        viewport = {(width - w) / 2, (height - h) / 2, w, h, 0, 1};
    }

    void draw(ID3D11DeviceContext *ctx, ID3D11ShaderResourceView *masked,
              ID3D11RenderTargetView *target) {
        constexpr float black[]{0, 0, 0, 1};
        ctx->ClearRenderTargetView(target, black);
        ctx->OMSetRenderTargets(1, &target, nullptr);
        ctx->RSSetViewports(1, &viewport);
        ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        ctx->VSSetShader(vertex.Get(), nullptr, 0);
        ctx->PSSetShader(pixel.Get(), nullptr, 0);
        ctx->PSSetSamplers(0, 1, sampler.GetAddressOf());
        ctx->PSSetShaderResources(0, 1, &masked);
        ctx->Draw(3, 0);
        ID3D11ShaderResourceView *none = nullptr;
        ctx->PSSetShaderResources(0, 1, &none);
        ctx->OMSetRenderTargets(0, nullptr, nullptr);
    }
};
} // namespace wgc
