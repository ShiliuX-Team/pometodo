#pragma once
#include "selection_core.h"
void lab_uia_record_pattern(LabUiaDiagnostics&, int32_t hr, bool present);
void lab_uia_record_selection(LabUiaDiagnostics&, int32_t hr, bool present);
void lab_uia_record_range_access(LabUiaDiagnostics&, int32_t hr, bool available);
void lab_uia_record_text(LabUiaDiagnostics&, int32_t hr, bool nonempty);
void lab_uia_record_bounds(LabUiaDiagnostics&, int32_t hr, uint32_t values, uint32_t total, uint32_t accepted, int gap);
int lab_uia_gap_reason(const LabUiaDiagnostics&);
