#include "ownership.h"
using Microsoft::WRL::ComPtr;
namespace {
struct Provider {
    using Node = ComPtr<IUIAutomationElement>;
    IUIAutomation* automation;
    HWND target;
    IUIAutomationElement* trusted_target;
    const std::function<bool()>& still_valid;
    ComPtr<IUIAutomationTreeWalker> walkers[2];
    bool valid() { return still_valid(); }
    bool present(const Node& node) { return node.Get() != nullptr; }
    bool has_target() { return trusted_target != nullptr; }
    int32_t control_type(const Node& node, int32_t* type) {
        CONTROLTYPEID value = 0;
        const HRESULT hr = node->get_CurrentControlType(&value);
        if (SUCCEEDED(hr)) *type = value;
        return hr;
    }
    int32_t password(const Node& node, bool* value) {
        BOOL password = FALSE;
        const HRESULT hr = node->get_CurrentIsPassword(&password);
        if (SUCCEEDED(hr)) *value = password != FALSE;
        return hr;
    }
    LabNativeEvidence native(const Node& node) {
        UIA_HWND raw = nullptr;
        const HRESULT hr = node->get_CurrentNativeWindowHandle(&raw);
        if (FAILED(hr)) return {hr, LabNativeAbsent};
        if (!raw) return {hr, LabNativeAbsent};
        const HWND native = static_cast<HWND>(raw);
        if (!IsWindow(native)) return {hr, LabNativeInvalid};
        const HWND native_root = GetAncestor(native, GA_ROOT);
        if (!native_root) return {hr, LabNativeInvalid};
        return {hr, native_root == GetAncestor(target, GA_ROOT) ? LabNativeSameRoot : LabNativeForeignRoot};
    }
    int32_t compare(const Node& node, bool* value) {
        BOOL same = FALSE;
        const HRESULT hr = automation->CompareElements(node.Get(), trusted_target, &same);
        if (SUCCEEDED(hr)) *value = same != FALSE;
        return hr;
    }
    LabWalkerEvidence walker(unsigned view) {
        const HRESULT hr = view == 0 ? automation->get_RawViewWalker(walkers[view].GetAddressOf()) : automation->get_ControlViewWalker(walkers[view].GetAddressOf());
        if (FAILED(hr)) walkers[view].Reset();
        return {hr, walkers[view].Get() != nullptr};
    }
    Node parent(const Node& node, unsigned view, int32_t* result) {
        Node parent;
        const HRESULT hr = walkers[view]->GetParentElement(node.Get(), parent.GetAddressOf());
        *result = hr;
        if (FAILED(hr)) return {};
        return parent;
    }
};
}
LabOwnershipResolver::LabOwnershipResolver(IUIAutomation* automation, HWND target,
    LabOwnershipDiagnostics& diagnostics, std::function<bool()> valid)
    : automation_(automation), target_(target), diagnostics_(diagnostics), valid_(std::move(valid)) {
    ++diagnostics_.target_element_calls;
    diagnostics_.last_target_hresult = automation_->ElementFromHandle(target_, trusted_target_.GetAddressOf());
    if (FAILED(diagnostics_.last_target_hresult) || !trusted_target_) {
        ++diagnostics_.target_element_failures;
        trusted_target_.Reset();
    }
}
LabOwnershipResult LabOwnershipResolver::resolve(IUIAutomationElement* element, int source) {
    Provider provider{automation_, target_, trusted_target_.Get(), valid_, {}};
    ComPtr<IUIAutomationElement> candidate = element;
    return lab_resolve_ownership(provider, candidate, diagnostics_, source);
}
