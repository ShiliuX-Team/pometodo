#include "search_state.h"
#include "geometry.h"
#include <algorithm>
#include <cmath>
void LabSearchState::reset(uint64_t request) {
    value = {}; value.version = 1; value.struct_size = sizeof(value); value.request_id = request;
    width_seen = height_seen = 0;
}
void LabSearchState::record_rect(const double* rect) {
    ++value.geometry_rects_seen;
    const uint32_t mask = lab_rect_rejection_mask(rect);
    if (mask & LabRectNonfinite) ++value.rect_nonfinite;
    if (mask & LabRectWidth) ++value.rect_width_le_one;
    if (mask & LabRectHeightNonpositive) ++value.rect_height_nonpositive;
    if (mask & LabRectHeightTall) ++value.rect_height_ge_100;
    if (mask & LabRectIntegerRange) ++value.rect_int_range;
    if (std::isfinite(rect[2])) {
        if (width_seen++ == 0) value.min_width = value.max_width = rect[2];
        else { value.min_width = std::min(value.min_width, rect[2]); value.max_width = std::max(value.max_width, rect[2]); }
    }
    if (std::isfinite(rect[3])) {
        if (height_seen++ == 0) value.min_height = value.max_height = rect[3];
        else { value.min_height = std::min(value.min_height, rect[3]); value.max_height = std::max(value.max_height, rect[3]); }
    }
}
