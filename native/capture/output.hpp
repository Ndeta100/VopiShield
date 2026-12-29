#pragma once
#include "abi.hpp"
#include <d3dcompiler.h>
#include <algorithm>
#include <cmath>
#include <cstdio>

namespace wgc {
// The output pass can sample only the private, already-redacted texture.
// The original capture surface is never bound to the pixel shader.
struct OutputPass {
    UINT width = 1280, height = 720;
    ComPtr<ID3D11VertexShader> vertex;
    ComPtr<ID3D11PixelShader> pixel;
    ComPtr<ID3D11SamplerState> sampler;
    ComPtr<ID3D11Buffer> footprint;
    struct Footprint {
        float texelX, texelY, shrink, unused;
    } values{};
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
            cbuffer Footprint : register(b0) { float2 texel; float shrink; float unused; };
            Texture2D masked : register(t0);
            SamplerState linearClamp : register(s0);
            float4 outputPixel(V v) : SV_TARGET {
                if (shrink <= 1.01)
                    return float4(masked.SampleLevel(linearClamp, v.uv, 0).rgb, 1);
                // Average everything one output pixel covers. A single sample
                // would skip rows and break up small text.
                float3 sum = 0;
                for (int y = 0; y < 4; ++y)
                    for (int x = 0; x < 4; ++x)
                        sum += masked.SampleLevel(
                            linearClamp, v.uv + (float2(x, y) - 1.5) / 4 * shrink * texel, 0).rgb;
                return float4(sum / 16, 1);
            }
            Texture2D coverage : register(t1);
            // Alpha says how much of a pixel may be seen, so that covered ones
            // do not count when levels are averaged.
            float4 keepPixel(V v) : SV_TARGET {
                float seen = coverage.Load(int3(v.pos.xy, 0)).r > 0.5 ? 1 : 0;
                return float4(masked.Load(int3(v.pos.xy, 0)).rgb * seen, seen);
            }
            float random(float2 p) { return frac(sin(dot(p, float2(127.1, 311.7))) * 43758.5453); }
            float cloud(float2 p) {
                float2 i = floor(p), f = frac(p);
                f = f * f * (3 - 2 * f);
                return lerp(lerp(random(i), random(i + float2(1, 0)), f.x),
                            lerp(random(i + float2(0, 1)), random(i + float2(1, 1)), f.x), f.y);
            }
            float4 frostPixel(V v) : SV_TARGET {
                if (coverage.Load(int3(v.pos.xy, 0)).r > 0.5)
                    return float4(masked.Load(int3(v.pos.xy, 0)).rgb, 1);
                // The nearest visible colors first, then ever wider averages.
                float4 sum = 0;
                [unroll] for (int level = 3; level < 13; ++level)
                    sum += (1 - sum.a) * masked.SampleLevel(linearClamp, v.uv, level);
                float3 color = sum.a > 0.001 ? sum.rgb / sum.a : 0.5;
                // Made-up clouds give it the look of frosted glass.
                float light = dot(color, float3(0.299, 0.587, 0.114));
                float mist = cloud(v.pos.xy / 26) * 0.6 + cloud(v.pos.xy / 11 + 40) * 0.4;
                float strength = 0.08 + 0.16 * mist;
                return float4(lerp(color, light > 0.45 ? 0.25 : 0.85, strength), 1);
            }
            // Brightness only: enough to read text.
            float4 grayPixel(V v) : SV_TARGET {
                return dot(masked.Load(int3(v.pos.xy, 0)).rgb, float3(0.299, 0.587, 0.114));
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
        D3D11_BUFFER_DESC constants{};
        constants.ByteWidth = sizeof(Footprint);
        constants.Usage = D3D11_USAGE_DEFAULT;
        constants.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
        check(device->CreateBuffer(&constants, nullptr, footprint.GetAddressOf()));
        resize(source, width, height);
    }
    void resize(Size source, UINT toWidth, UINT toHeight) {
        if (toWidth < 160 || toHeight < 160 || toWidth > 4096 || toHeight > 4096 || toWidth % 2 ||
            toHeight % 2)
            throw E_INVALIDARG;
        width = toWidth;
        height = toHeight;
        float scale = std::min(float(width) / source.width, float(height) / source.height);
        // Odd window sizes are padded to even ones. Keep pixels exact there.
        if (scale > 1 && scale <= 1.01f)
            scale = 1;
        const float w = source.width * scale, h = source.height * scale;
        // Whole offsets, so that an unscaled window stays pixel for pixel.
        viewport = {std::floor((width - w) / 2), std::floor((height - h) / 2), w, h, 0, 1};
        values = {1.f / source.width, 1.f / source.height, 1 / scale, 0};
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
        ctx->UpdateSubresource(footprint.Get(), 0, nullptr, &values, 0, 0);
        ctx->PSSetConstantBuffers(0, 1, footprint.GetAddressOf());
        ctx->PSSetSamplers(0, 1, sampler.GetAddressOf());
        ctx->PSSetShaderResources(0, 1, &masked);
        ctx->Draw(3, 0);
        ID3D11ShaderResourceView *none = nullptr;
        ctx->PSSetShaderResources(0, 1, &none);
        ctx->OMSetRenderTargets(0, nullptr, nullptr);
    }
};
} // namespace wgc
