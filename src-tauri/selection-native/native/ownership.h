#pragma once
#include "core/engine.h"
#include "ownership_dispatch.h"
#include <wrl/client.h>
#include <functional>
class LabOwnershipResolver {
    IUIAutomation* automation_;
    HWND target_;
    LabOwnershipDiagnostics& diagnostics_;
    std::function<bool()> valid_;
    Microsoft::WRL::ComPtr<IUIAutomationElement> trusted_target_;
public:
    LabOwnershipResolver(IUIAutomation*, HWND, LabOwnershipDiagnostics&, std::function<bool()>);
    LabOwnershipResult resolve(IUIAutomationElement*, int source);
};
