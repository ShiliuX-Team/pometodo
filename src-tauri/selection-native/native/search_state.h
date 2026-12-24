#pragma once
#include "selection_core.h"
struct LabSearchState {
    LabSearchDiagnostics value{};
    uint32_t width_seen = 0, height_seen = 0;
    void reset(uint64_t request);
    void record_rect(const double* rect);
};
