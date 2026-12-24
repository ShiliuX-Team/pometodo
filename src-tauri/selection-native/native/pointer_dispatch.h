#pragma once
#include "selection_core.h"
#include "ownership_dispatch.h"
#include <vector>
enum LabCandidateDecision { LabCandidateAllowed, LabCandidateForeignRoot, LabCandidatePassword, LabCandidateUnknownRoot, LabCandidateStale, LabCandidatePasswordUnverified };
inline LabCandidateDecision lab_candidate_from_ownership(const LabOwnershipResult& ownership) {
    if (ownership.proof != LabOwnershipNone) return LabCandidateAllowed;
    if (ownership.reason == LabOwnerForeignRoot) return LabCandidateForeignRoot;
    if (ownership.reason == LabOwnerPassword) return LabCandidatePassword;
    if (ownership.reason == LabOwnerPasswordFailed) return LabCandidatePasswordUnverified;
    if (ownership.reason == LabOwnerStale) return LabCandidateStale;
    return LabCandidateUnknownRoot;
}
// Shared production dispatcher; Provider performs real hit testing and exact selection
// reads. Tests supply isolated providers, with no desktop/window/input access.
template<class Provider>
bool lab_dispatch_pointer_search(Provider& provider, LabSearchDiagnostics& d, bool exact_primary) {
    if (exact_primary) { d.result_source = 1; return true; }
    using Node = typename Provider::Node;
    std::vector<Node> seen;
    for (unsigned point = 0; point < 2; ++point) {
        if (!provider.valid()) { ++d.stale_rejected; return false; }
        ++d.point_requests;
        Node hit = provider.hit(point);
        if (!provider.present(hit)) continue;
        ++d.point_hit_successes;
        bool stop_point = false;
        for (unsigned view = 0; view < 2 && !stop_point; ++view) {
            Node node = hit;
            unsigned depth = 0;
            for (; depth < 12 && provider.present(node); ++depth) {
                if (d.candidates >= 32) { ++d.walk_limit_hits; return false; }
                if (!provider.valid()) { ++d.stale_rejected; return false; }
                ++d.candidates;
                const int decision = provider.inspect(node, point, view, depth);
                // Never climb from a password node to a parent document that could
                // expose unrelated text. Ownership is proved before any GetSelection.
                if (decision == LabCandidatePassword || decision == LabCandidatePasswordUnverified) { ++d.password_rejected; stop_point = true; break; }
                if (decision == LabCandidateForeignRoot) { ++d.native_root_rejected; stop_point = true; break; }
                if (decision == LabCandidateStale) { ++d.stale_rejected; return false; }
                if (decision == LabCandidateUnknownRoot) ++d.ancestry_unresolved;
                if (decision == LabCandidateAllowed) {
                    bool duplicate = false;
                    for (const auto& old : seen) if (provider.same(node, old)) { duplicate = true; break; }
                    if (duplicate) ++d.candidate_duplicates;
                    else {
                        seen.push_back(node);
                        ++d.selection_attempts;
                        if (provider.has_selection(node)) {
                            ++d.point_successes; d.result_source = 2 + static_cast<int32_t>(point);
                            return true;
                        }
                    }
                }
                node = provider.parent(node, view);
                if (provider.present(node)) {
                    if (view == 0) ++d.raw_ancestor_steps; else ++d.control_ancestor_steps;
                }
            }
            if (depth == 12 && provider.present(node)) ++d.walk_limit_hits;
        }
    }
    return false;
}
