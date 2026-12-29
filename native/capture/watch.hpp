#pragma once
#include "abi.hpp"
#include "output.hpp"
#include "detect/detector.hpp"
#include <array>

namespace wgc {
// Holds new pictures back until their text was checked. Only a small gray copy
// leaves the graphics card, and it never leaves this process.
class Watch {
    enum class State { free, copying, checking, shown };
    struct Stage {
        ComPtr<ID3D11Texture2D> picture, gray, staging;
        ComPtr<ID3D11ShaderResourceView> view;
        ComPtr<ID3D11RenderTargetView> target;
        std::uint64_t frame{}, ticket{};
        State state = State::free;
    };
    // One shown, one being checked, one waiting and the rest on their way.
    std::array<Stage, 7> stages;
    ComPtr<ID3D11VertexShader> vertex;
    ComPtr<ID3D11PixelShader> pixel;
    Size size;
    std::uint64_t next = 1, shown = 0;

    Stage *idle() {
        for (Stage &stage : stages)
            if (stage.state == State::free)
                return &stage;
        return nullptr;
    }

public:
    detect::Detector detector;
    struct Seen {
        ComPtr<ID3D11Texture2D> picture;
        std::vector<detect::Box> boxes;
        std::uint32_t hidden;
        // The page measurement that belongs to this picture.
        std::uint64_t ticket;
    };

    Watch(ID3D11Device *device, Size area, detect::Rules rules)
        : size(area), detector(area.width, area.height, std::move(rules)) {
        const auto vs = OutputPass::compile("vertexMain", "vs_4_0");
        const auto ps = OutputPass::compile("grayPixel", "ps_4_0");
        check(device->CreateVertexShader(vs->GetBufferPointer(), vs->GetBufferSize(), nullptr,
                                         vertex.GetAddressOf()));
        check(device->CreatePixelShader(ps->GetBufferPointer(), ps->GetBufferSize(), nullptr,
                                        pixel.GetAddressOf()));
        D3D11_TEXTURE2D_DESC desc{};
        desc.Width = size.width;
        desc.Height = size.height;
        desc.SampleDesc.Count = desc.MipLevels = desc.ArraySize = 1;
        for (Stage &stage : stages) {
            desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
            desc.Usage = D3D11_USAGE_DEFAULT;
            desc.CPUAccessFlags = 0;
            desc.BindFlags = D3D11_BIND_SHADER_RESOURCE;
            check(device->CreateTexture2D(&desc, nullptr, stage.picture.GetAddressOf()));
            check(device->CreateShaderResourceView(stage.picture.Get(), nullptr,
                                                   stage.view.GetAddressOf()));
            desc.Format = DXGI_FORMAT_R8_UNORM;
            desc.BindFlags = D3D11_BIND_RENDER_TARGET;
            check(device->CreateTexture2D(&desc, nullptr, stage.gray.GetAddressOf()));
            check(device->CreateRenderTargetView(stage.gray.Get(), nullptr,
                                                 stage.target.GetAddressOf()));
            desc.Usage = D3D11_USAGE_STAGING;
            desc.BindFlags = 0;
            desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
            check(device->CreateTexture2D(&desc, nullptr, stage.staging.GetAddressOf()));
        }
    }
    bool ready() { return idle() != nullptr; }

    void submit(ID3D11DeviceContext *context, ID3D11Texture2D *source, std::uint64_t ticket) {
        Stage *stage = idle();
        if (!stage)
            throw E_UNEXPECTED;
        context->CopyResource(stage->picture.Get(), source);
        const D3D11_VIEWPORT viewport{0, 0, float(size.width), float(size.height), 0, 1};
        context->OMSetRenderTargets(1, stage->target.GetAddressOf(), nullptr);
        context->RSSetViewports(1, &viewport);
        context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        context->VSSetShader(vertex.Get(), nullptr, 0);
        context->PSSetShader(pixel.Get(), nullptr, 0);
        context->PSSetShaderResources(0, 1, stage->view.GetAddressOf());
        context->Draw(3, 0);
        ID3D11ShaderResourceView *none = nullptr;
        context->PSSetShaderResources(0, 1, &none);
        context->OMSetRenderTargets(0, nullptr, nullptr);
        context->CopyResource(stage->staging.Get(), stage->gray.Get());
        context->Flush();
        stage->frame = next++;
        stage->ticket = ticket;
        stage->state = State::copying;
    }

    // Moves pictures along without waiting for the graphics card.
    std::optional<Seen> poll(ID3D11DeviceContext *context) {
        for (Stage &stage : stages) {
            if (stage.state != State::copying)
                continue;
            D3D11_MAPPED_SUBRESOURCE data{};
            const HRESULT result = context->Map(stage.staging.Get(), 0, D3D11_MAP_READ,
                                                D3D11_MAP_FLAG_DO_NOT_WAIT, &data);
            if (result == DXGI_ERROR_WAS_STILL_DRAWING)
                continue;
            check(result);
            stage.state = State::checking;
            // Never check an older picture after a newer one.
            if (stage.frame > submitted) {
                submitted = stage.frame;
                detector.submit(stage.frame, static_cast<const std::uint8_t *>(data.pData),
                                data.RowPitch);
            }
            context->Unmap(stage.staging.Get(), 0);
        }
        auto found = detector.take();
        std::optional<Seen> seen;
        if (found && found->frame >= shown) {
            shown = found->frame;
            for (Stage &stage : stages)
                if (stage.frame == shown && stage.state != State::free) {
                    stage.state = State::shown;
                    seen = Seen{stage.picture, std::move(found->boxes),
                                static_cast<std::uint32_t>(found->hidden), stage.ticket};
                }
        }
        // Skipped pictures can be used again.
        const auto checking = detector.current();
        for (Stage &stage : stages)
            if ((stage.state == State::shown && stage.frame != shown) ||
                (stage.state == State::checking && stage.frame < checking && stage.frame != shown))
                stage.state = State::free;
        return seen;
    }

private:
    std::uint64_t submitted = 0;
};
} // namespace wgc
