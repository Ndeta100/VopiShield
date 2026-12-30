#pragma once
#include <algorithm>
#include <d3d11_1.h>
#include <vector>

namespace wgc {
// Fills areas with one color, a few at a time. The AMD driver copies the list
// to a buffer of fixed size and ends the whole program when it is too long.
inline void clearAreas(ID3D11DeviceContext1 *context, ID3D11View *view, const float *color,
                       const std::vector<D3D11_RECT> &areas) {
    constexpr std::size_t most = 16;
    for (std::size_t i = 0; i < areas.size(); i += most)
        context->ClearView(view, color, areas.data() + i,
                           static_cast<UINT>(std::min(most, areas.size() - i)));
}
} // namespace wgc
