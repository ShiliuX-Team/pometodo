#pragma once
#include "core/engine.h"
#include "selection_core.h"
#include "ownership_dispatch.h"
#include <functional>
using LabOwnerResolver = std::function<LabOwnershipResult(IUIAutomationElement*, int)>;
bool lab_run_pointer_search(IUIAutomation* automation, HWND target, const POINT* points,
    LabSearchDiagnostics& diagnostics, bool primary_exact, const LabOwnerResolver& resolver,
    const std::function<bool()>& valid, const std::function<bool(IUIAutomationElement*)>& selected);
bool lab_try_pointer_selection(IUIAutomation* automation, HWND target, bool primary_found,
    bool primary_exact, const std::function<bool(IUIAutomationElement*)>& selected);
void lab_search_geometry_rect(const double* rect);
void lab_search_array_invalid();
