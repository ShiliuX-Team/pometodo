#include "ownership_dispatch.h"
#include "pointer_dispatch.h"
#include <iostream>
#define CHECK(x, msg) do { if (!(x)) { std::cerr << "FAIL: " << msg << '\n'; return 1; } } while (0)
struct FakeOwnerProvider {
    using Node = int;
    LabNativeKind native_kind = LabNativeAbsent;
    bool trusted = true, equal = true, password_value = false, active = true;
    int32_t compare_hr = 0, password_hr = 0;
    int32_t native_hr = 0, type_hr = 0, walker_hr[2]{}, parent_hr[2]{};
    int first_parent = 2, final_node = 2, foreign_node = 0;
    bool endless = false, walker_present = true;
    int native_calls = 0, compare_calls = 0;
    bool valid() { return active; }
    bool present(int node) { return node != 0; }
    bool has_target() { return trusted; }
    int32_t control_type(int, int32_t* type) { *type = 50020; return type_hr; }
    int32_t password(int, bool* value) { *value = password_value; return password_hr; }
    LabNativeEvidence native(int node) { ++native_calls; return {native_hr, node == foreign_node ? LabNativeForeignRoot : native_kind}; }
    int32_t compare(int node, bool* value) { ++compare_calls; *value = equal && node == 2; return compare_hr; }
    LabWalkerEvidence walker(unsigned view) { return {walker_hr[view], walker_present}; }
    int parent(int node, unsigned view, int32_t* hr) { *hr = parent_hr[view]; return endless ? node + 1 : (node == 1 ? first_parent : (node < final_node ? node + 1 : 0)); }
};
struct GatedSelectionProvider {
    using Node = int;
    FakeOwnerProvider owner;
    LabOwnershipDiagnostics ownership{};
    int reads = 0, parents = 0;
    bool valid() { return true; }
    bool present(int node) { return node != 0; }
    int hit(unsigned) { return 1; }
    int parent(int node, unsigned) { ++parents; return node < 3 ? node + 1 : 0; }
    bool same(int a, int b) { return a == b; }
    int inspect(int node, unsigned, unsigned, unsigned) { return lab_candidate_from_ownership(lab_resolve_ownership(owner, node, ownership, 2)); }
    bool has_selection(int) { ++reads; return true; }
};
int main() {
    FakeOwnerProvider p; LabOwnershipDiagnostics d{};
    auto result = lab_resolve_ownership(p, 1, d, 2);
    CHECK(result.proof == LabOwnershipTargetIdentity && d.identity_matches == 1, "no native HWND but trusted target ancestor identity must prove ownership");
    p = {}; d = {}; p.native_kind = LabNativeForeignRoot;
    result = lab_resolve_ownership(p, 1, d, 2);
    CHECK(result.proof == 0 && result.reason == LabOwnerForeignRoot && p.compare_calls == 0, "foreign native root must stop before target identity search");
    p = {}; d = {}; p.equal = false;
    result = lab_resolve_ownership(p, 1, d, 2);
    CHECK(result.proof == 0 && d.reached_top > 0 && d.unresolved == 1, "unknown ownership must remain rejected");
    p = {}; d = {}; p.compare_hr = static_cast<int32_t>(0x80004005u);
    result = lab_resolve_ownership(p, 1, d, 2);
    CHECK(result.proof == 0 && d.compare_failures > 0, "failed comparison returning equal must not prove ownership");
    p = {}; d = {}; p.password_value = true;
    result = lab_resolve_ownership(p, 1, d, 2);
    CHECK(result.proof == 0 && result.reason == LabOwnerPassword && p.native_calls == 0 && p.compare_calls == 0, "password must reject before further candidate inspection");
    p = {}; d = {}; p.native_kind = LabNativeSameRoot;
    result = lab_resolve_ownership(p, 1, d, 1);
    CHECK(result.proof == LabOwnershipNativeRoot, "existing native HWND proof remains accepted");
    p = {}; d = {}; p.native_kind = LabNativeSameRoot; p.walker_hr[0] = p.walker_hr[1] = static_cast<int32_t>(0x80004005u);
    result = lab_resolve_ownership(p, 1, d, 1);
    CHECK(result.proof == LabOwnershipNativeRoot && d.raw_walker_calls == 0 && d.control_walker_calls == 0, "candidate native HWND proof must not depend on unavailable walkers");
    p = {}; d = {}; p.equal = false; p.first_parent = p.final_node = 3; p.foreign_node = 3;
    result = lab_resolve_ownership(p, 1, d, 3);
    CHECK(result.proof == 0 && result.reason == LabOwnerForeignRoot && d.identity_matches == 0 && d.reached_top == 0, "common Desktop/other-window native ancestor must reject immediately, never prove target ownership");
    p = {}; d = {}; p.equal = false; p.first_parent = p.final_node = 3;
    result = lab_resolve_ownership(p, 1, d, 3);
    CHECK(result.proof == 0 && d.identity_matches == 0, "shared ancestor without exact target identity is not a proof");
    p = {}; d = {}; p.native_hr = static_cast<int32_t>(0x80004005u);
    result = lab_resolve_ownership(p, 1, d, 2);
    CHECK(result.proof == LabOwnershipTargetIdentity && d.native_property_failures > 0, "positive trusted identity can establish ownership when native property fails");
    p = {}; d = {}; p.equal = false; p.walker_hr[0] = static_cast<int32_t>(0x80004005u); p.walker_hr[1] = static_cast<int32_t>(0x80070005u);
    result = lab_resolve_ownership(p, 1, d, 5);
    CHECK(result.proof == 0 && d.raw_walker_failures == 1 && d.control_walker_failures == 1 && d.last_walker_hresult == p.walker_hr[1], "both view walker failures and raw HRESULT retained");
    p = {}; d = {}; p.equal = false; p.parent_hr[0] = static_cast<int32_t>(0x80004005u); p.parent_hr[1] = static_cast<int32_t>(0x80070005u);
    result = lab_resolve_ownership(p, 1, d, 6);
    CHECK(result.proof == 0 && d.raw_parent_failures == 1 && d.control_parent_failures == 1 && d.last_unresolved_source == 6 && d.last_unresolved_control_type == 50020, "parent failures and denied candidate metadata retained");
    p = {}; d = {}; p.equal = false; p.endless = true;
    result = lab_resolve_ownership(p, 1, d, 7);
    CHECK(result.proof == 0 && d.depth_limits == 2 && d.raw_steps == 32 && d.control_steps == 32, "both view walks stop at the fixed limit");
    p = {}; p.native_kind = LabNativeSameRoot;
    result = lab_resolve_ownership(p, 1, d, 2);
    CHECK(result.proof == LabOwnershipNativeRoot && d.last_unresolved_source == 7 && d.last_unresolved_reason == LabOwnerDepthLimit, "later success does not erase the previously unresolved candidate");
    p = {}; d = {}; p.type_hr = static_cast<int32_t>(0x80004005u); p.native_kind = LabNativeSameRoot;
    result = lab_resolve_ownership(p, 1, d, 1);
    CHECK(result.proof == LabOwnershipNativeRoot && d.control_type_failures == 1 && d.last_control_type == 0, "control type is diagnostic only, never an identity criterion");
    GatedSelectionProvider gated; LabSearchDiagnostics search{}; gated.owner.password_value = true;
    CHECK(!lab_dispatch_pointer_search(gated, search, false) && gated.reads == 0 && gated.parents == 0, "production resolver decision prevents password selection reads and parent traversal");
    gated = {}; search = {}; gated.owner.password_hr = static_cast<int32_t>(0x80004005u);
    CHECK(!lab_dispatch_pointer_search(gated, search, false) && gated.reads == 0 && gated.parents == 0, "unverified password also blocks selection reads through the production decision mapping");
    std::cout << "PASS: production ownership resolver trusted target identity, foreign/unknown/error rejection, password ordering, native root compatibility\n";
}
