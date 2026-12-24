#include "geometry.h"
#include <algorithm>
#include <cmath>
#include <limits>
uint32_t lab_rect_rejection_mask(const double* rect) {
    const double x = rect[0], y = rect[1], w = rect[2], h = rect[3];
    uint32_t mask = 0;
    const bool finite = std::isfinite(x) && std::isfinite(y) && std::isfinite(w) && std::isfinite(h);
    if (!finite) mask |= LabRectNonfinite;
    if (std::isfinite(w) && w <= 1) mask |= LabRectWidth;
    if (std::isfinite(h) && h <= 0) mask |= LabRectHeightNonpositive;
    if (std::isfinite(h) && h >= 100) mask |= LabRectHeightTall;
    if (finite && (x < INT32_MIN || y < INT32_MIN || x + w > INT32_MAX || y + h > INT32_MAX)) mask |= LabRectIntegerRange;
    return mask;
}
bool lab_union_rectangles(const double* values, size_t count, LabBounds& out) {
    if (!values || count % 4) return false;
    double left = std::numeric_limits<double>::infinity(), top = left;
    double right = -left, bottom = -left;
    for (size_t i = 0; i < count; i += 4) {
        const double x = values[i], y = values[i + 1], w = values[i + 2], h = values[i + 3];
        if (lab_rect_rejection_mask(values + i)) continue;
        left = std::min(left, x); top = std::min(top, y);
        right = std::max(right, x + w); bottom = std::max(bottom, y + h);
    }
    if (!std::isfinite(left)) return false;
    out = {static_cast<int32_t>(std::floor(left)), static_cast<int32_t>(std::floor(top)), static_cast<int32_t>(std::ceil(right)), static_cast<int32_t>(std::ceil(bottom))};
    return true;
}
