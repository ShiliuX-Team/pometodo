#pragma once
#include "selection_core.h"
enum LabOwnershipProof { LabOwnershipNone = 0, LabOwnershipNativeRoot = 1, LabOwnershipTargetIdentity = 2 };
enum LabOwnershipReason {
    LabOwnerNotAttempted = 0, LabOwnerNativeMatch = 1, LabOwnerIdentityMatch = 2,
    LabOwnerForeignRoot = 3, LabOwnerNoNative = 4, LabOwnerInvalidNative = 5,
    LabOwnerNativeFailed = 6, LabOwnerTargetFailed = 7, LabOwnerCompareFailed = 8,
    LabOwnerRawWalkerFailed = 9, LabOwnerControlWalkerFailed = 10,
    LabOwnerRawParentFailed = 11, LabOwnerControlParentFailed = 12,
    LabOwnerReachedTop = 13, LabOwnerDepthLimit = 14, LabOwnerPassword = 15,
    LabOwnerPasswordFailed = 16, LabOwnerStale = 17, LabOwnerControlTypeFailed = 18
};
enum LabNativeKind { LabNativeAbsent = 0, LabNativeInvalid = 1, LabNativeSameRoot = 2, LabNativeForeignRoot = 3 };
struct LabNativeEvidence { int32_t hresult = 0; LabNativeKind kind = LabNativeAbsent; };
struct LabWalkerEvidence { int32_t hresult = 0; bool available = false; };
struct LabOwnershipResult { int32_t proof = 0, reason = 0, hresult = 0; };
template<class Provider>
LabOwnershipResult lab_resolve_ownership(Provider& provider, typename Provider::Node candidate,
    LabOwnershipDiagnostics& d, int source) {
    ++d.resolutions; d.last_candidate_source = source; d.last_control_type = 0;
    const auto finish = [&](int proof, int reason, int32_t hr) {
        d.last_proof = proof; d.last_reason = reason; d.last_hresult = hr;
        if (!proof) {
            ++d.unresolved; d.last_unresolved_source = source;
            d.last_unresolved_control_type = d.last_control_type;
            d.last_unresolved_reason = reason; d.last_unresolved_hresult = hr;
        }
        return LabOwnershipResult{proof, reason, hr};
    };
    const auto record_hr = [](int32_t& stored, int32_t hr) {
        // Retain a failure of this category even when later ancestors succeed.
        if (hr < 0 || stored >= 0) stored = hr;
    };
    if (!provider.valid()) { ++d.stale_rejections; return finish(0, LabOwnerStale, 0); }
    if (!provider.present(candidate)) return finish(0, LabOwnerNoNative, 0);
    int32_t type = 0;
    const int32_t type_hr = provider.control_type(candidate, &type);
    record_hr(d.last_control_type_hresult, type_hr);
    if (type_hr < 0) ++d.control_type_failures; else d.last_control_type = type;
    bool password = false;
    ++d.password_checks;
    const int32_t password_hr = provider.password(candidate, &password);
    record_hr(d.last_password_hresult, password_hr);
    if (password_hr < 0) {
        ++d.password_property_failures;
        return finish(0, LabOwnerPasswordFailed, password_hr);
    }
    if (password) { ++d.password_rejections; return finish(0, LabOwnerPassword, 0); }
    LabOwnershipResult gap{0, provider.has_target() ? LabOwnerNoNative : LabOwnerTargetFailed, d.last_target_hresult};
    const auto inspect = [&](const typename Provider::Node& current) {
        if (!provider.valid()) { ++d.stale_rejections; return LabOwnershipResult{0, LabOwnerStale, 0}; }
        ++d.native_property_calls;
        const auto native = provider.native(current);
        record_hr(d.last_native_hresult, native.hresult);
        if (native.hresult < 0) { ++d.native_property_failures; gap = {0, LabOwnerNativeFailed, native.hresult}; }
        else if (native.kind == LabNativeSameRoot) {
            ++d.native_same_root;
            return LabOwnershipResult{LabOwnershipNativeRoot, LabOwnerNativeMatch, 0};
        } else if (native.kind == LabNativeForeignRoot) {
            ++d.native_foreign_root;
            return LabOwnershipResult{0, LabOwnerForeignRoot, 0};
        } else if (native.kind == LabNativeInvalid) { ++d.native_invalid; gap = {0, LabOwnerInvalidNative, 0}; }
        else { ++d.native_absent; gap = {0, LabOwnerNoNative, 0}; }
        if (provider.has_target()) {
            ++d.compare_calls;
            bool same = false;
            const int32_t compare_hr = provider.compare(current, &same);
            record_hr(d.last_compare_hresult, compare_hr);
            if (compare_hr < 0) { ++d.compare_failures; gap = {0, LabOwnerCompareFailed, compare_hr}; }
            else if (same) {
                ++d.identity_matches;
                return LabOwnershipResult{LabOwnershipTargetIdentity, LabOwnerIdentityMatch, 0};
            }
        }
        return LabOwnershipResult{};
    };
    // Inspect the candidate exactly once. Its own positive evidence does not
    // depend on an ancestor walker being available.
    const auto direct = inspect(candidate);
    if (direct.proof || direct.reason == LabOwnerForeignRoot || direct.reason == LabOwnerStale)
        return finish(direct.proof, direct.reason, direct.hresult);
    for (unsigned view = 0; view < 2; ++view) {
        if (view == 0) ++d.raw_walker_calls; else ++d.control_walker_calls;
        const auto walker = provider.walker(view);
        const int32_t walker_hr = walker.hresult;
        record_hr(d.last_walker_hresult, walker_hr);
        if (walker_hr < 0 || !walker.available) {
            if (view == 0) ++d.raw_walker_failures; else ++d.control_walker_failures;
            gap = {0, view == 0 ? LabOwnerRawWalkerFailed : LabOwnerControlWalkerFailed, walker_hr};
            continue;
        }
        auto current = candidate;
        unsigned depth = 0;
        for (; depth < 32 && provider.present(current); ++depth) {
            if (!provider.valid()) { ++d.stale_rejections; return finish(0, LabOwnerStale, 0); }
            if (view == 0) ++d.raw_parent_calls; else ++d.control_parent_calls;
            int32_t parent_hr = 0;
            auto parent = provider.parent(current, view, &parent_hr);
            record_hr(d.last_parent_hresult, parent_hr);
            if (parent_hr < 0) {
                if (view == 0) ++d.raw_parent_failures; else ++d.control_parent_failures;
                gap = {0, view == 0 ? LabOwnerRawParentFailed : LabOwnerControlParentFailed, parent_hr};
                break;
            }
            if (!provider.present(parent)) { ++d.reached_top; gap = {0, LabOwnerReachedTop, 0}; break; }
            if (view == 0) ++d.raw_steps; else ++d.control_steps;
            current = parent;
            const auto ancestor = inspect(current);
            if (ancestor.proof || ancestor.reason == LabOwnerForeignRoot || ancestor.reason == LabOwnerStale)
                return finish(ancestor.proof, ancestor.reason, ancestor.hresult);
        }
        if (depth == 32 && provider.present(current)) { ++d.depth_limits; gap = {0, LabOwnerDepthLimit, 0}; }
    }
    if (!provider.has_target()) gap = {0, LabOwnerTargetFailed, d.last_target_hresult};
    return finish(0, gap.reason, gap.hresult);
}
