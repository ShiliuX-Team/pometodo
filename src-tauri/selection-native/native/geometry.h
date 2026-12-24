#pragma once
#include <cstddef>
#include <cstdint>
struct LabBounds { int32_t left, top, right, bottom; };
bool lab_union_rectangles(const double* values, size_t count, LabBounds& out);
enum LabRectRejection : uint32_t { LabRectNonfinite = 1, LabRectWidth = 2, LabRectHeightNonpositive = 4, LabRectHeightTall = 8, LabRectIntegerRange = 16 };
uint32_t lab_rect_rejection_mask(const double* rect);
