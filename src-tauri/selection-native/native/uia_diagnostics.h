#pragma once
#include <cstdint>
void lab_uia_pattern_result(int32_t hr, bool has_pattern);
void lab_uia_selection_result(int32_t hr, bool has_ranges);
void lab_uia_range_count(int count);
void lab_uia_range_access(int32_t hr, bool available);
void lab_uia_text_result(int32_t hr, bool nonempty);
void lab_uia_bounds_result(int32_t hr, uint32_t values, uint32_t total, uint32_t accepted, int gap);
