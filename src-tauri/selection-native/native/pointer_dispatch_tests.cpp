#include "pointer_dispatch.h"
#include <vector>
#include <iostream>
#define CHECK(x, msg) do { if (!(x)) { std::cerr << "FAIL: " << msg << '\n'; return 1; } } while (0)
struct FakeProvider {
    using Node = int;
    int selection_node = 2, decision = LabCandidateAllowed, reads = 0, hits = 0, parents = 0, up_hit = 1;
    bool active = true, endless = false;
    bool valid() { return active; }
    int hit(unsigned point) { ++hits; return point ? up_hit : 1; }
    int parent(int node, unsigned) { ++parents; return endless || node < 3 ? node + 1 : 0; }
    bool present(int node) { return node != 0; }
    bool same(int a, int b) { return a == b; }
    int inspect(int, unsigned, unsigned, unsigned) { return decision; }
    bool has_selection(int node) { ++reads; return node == selection_node; }
};
int main() {
    LabSearchDiagnostics d{}; FakeProvider p;
    CHECK(lab_dispatch_pointer_search(p, d, false), "focus without Pattern must reach a real point ancestor selection");
    CHECK(d.result_source == 2 && d.point_successes == 1 && p.reads == 2, "point success source and exact selection read counts");
    d = {}; p = {}; p.decision = LabCandidateForeignRoot;
    CHECK(!lab_dispatch_pointer_search(p, d, false) && p.reads == 0 && d.native_root_rejected > 0, "foreign window candidates must be rejected before selection reads");
    d = {}; p = {}; p.decision = LabCandidatePassword;
    CHECK(!lab_dispatch_pointer_search(p, d, false) && p.reads == 0 && d.password_rejected == 2 && d.candidates == 2, "password must stop that point chain, not climb to its parent");
    d = {}; p = {}; p.decision = LabCandidatePasswordUnverified;
    CHECK(!lab_dispatch_pointer_search(p, d, false) && p.reads == 0 && p.parents == 0 && d.password_rejected == 2, "unknown password property must stop the point chain before parent traversal");
    d = {}; p = {};
    CHECK(lab_dispatch_pointer_search(p, d, true) && p.hits == 0 && p.reads == 0, "accurate primary result must bypass point search");
    d = {}; p = {}; p.up_hit = p.selection_node = 4;
    CHECK(lab_dispatch_pointer_search(p, d, false) && d.result_source == 3 && d.point_requests == 2, "up point can recover selection when down point chain has none");
    d = {}; p = {}; p.selection_node = -1;
    CHECK(!lab_dispatch_pointer_search(p, d, false) && p.reads == 3 && d.candidate_duplicates > 0, "shared ancestors are not read repeatedly across views/points");
    d = {}; p = {}; p.decision = LabCandidateUnknownRoot;
    CHECK(!lab_dispatch_pointer_search(p, d, false) && p.reads == 0 && d.ancestry_unresolved > 0, "unknown native ownership must never read a selection");
    d = {}; p = {}; p.active = false;
    CHECK(!lab_dispatch_pointer_search(p, d, false) && p.reads == 0 && p.hits == 0 && d.stale_rejected == 1, "stale requests must stop before hit testing");
    d = {}; p = {}; p.endless = true; p.decision = LabCandidateUnknownRoot;
    CHECK(!lab_dispatch_pointer_search(p, d, false) && d.candidates == 32 && d.walk_limit_hits > 0 && p.reads == 0, "point traversal has a strict shared visit budget");
    std::cout << "PASS: production pointer dispatcher fallback, true selection reads, foreign/password rejection, primary short circuit\n";
}
