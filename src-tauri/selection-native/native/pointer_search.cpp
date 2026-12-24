#include "pointer_search.h"
#include "pointer_dispatch.h"
#include <wrl/client.h>
using Microsoft::WRL::ComPtr;
namespace {
struct PointerProvider {
    using Node = ComPtr<IUIAutomationElement>;
    IUIAutomation* automation;
    HWND target;
    const POINT* points;
    LabSearchDiagnostics& diagnostics;
    const LabOwnerResolver& resolver;
    const std::function<bool()>& still_valid;
    const std::function<bool(IUIAutomationElement*)>& selected;
    bool valid() { return still_valid(); }
    bool present(const Node& node) { return node.Get() != nullptr; }
    Node hit(unsigned point) {
        Node node;
        const HRESULT hr = automation->ElementFromPoint(points[point], node.GetAddressOf());
        diagnostics.last_point_hresult = hr;
        if (FAILED(hr)) return {};
        return node;
    }
    Node parent(const Node& node, unsigned view) {
        ComPtr<IUIAutomationTreeWalker> walker;
        HRESULT hr = view == 0 ? automation->get_RawViewWalker(walker.GetAddressOf()) : automation->get_ControlViewWalker(walker.GetAddressOf());
        if (FAILED(hr) || !walker) { diagnostics.last_candidate_hresult = hr; return {}; }
        Node parent;
        hr = walker->GetParentElement(node.Get(), parent.GetAddressOf());
        diagnostics.last_candidate_hresult = hr;
        if (FAILED(hr)) return {};
        return parent;
    }
    bool same(const Node& a, const Node& b) {
        BOOL equal = FALSE;
        return SUCCEEDED(automation->CompareElements(a.Get(), b.Get(), &equal)) && equal;
    }
    int inspect(const Node& node, unsigned point, unsigned view, unsigned depth) {
        if (!valid()) return LabCandidateStale;
        const int source = point == 0 ? (depth == 0 ? 2 : (view == 0 ? 3 : 4)) : (depth == 0 ? 5 : (view == 0 ? 6 : 7));
        const auto ownership = resolver(node.Get(), source);
        diagnostics.last_candidate_hresult = ownership.hresult;
        return lab_candidate_from_ownership(ownership);
    }
    bool has_selection(const Node& node) { return selected(node.Get()); }
};
}
bool lab_run_pointer_search(IUIAutomation* automation, HWND target, const POINT* points,
    LabSearchDiagnostics& diagnostics, bool primary_exact, const LabOwnerResolver& resolver,
    const std::function<bool()>& valid, const std::function<bool(IUIAutomationElement*)>& selected) {
    PointerProvider provider{automation, target, points, diagnostics, resolver, valid, selected};
    return lab_dispatch_pointer_search(provider, diagnostics, primary_exact);
}
