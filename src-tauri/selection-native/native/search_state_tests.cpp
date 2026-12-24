#include "search_state.h"
#include <limits>
#include <cmath>
#include <iostream>
#define CHECK(x, msg) do { if (!(x)) { std::cerr << "FAIL: " << msg << '\n'; return 1; } } while (0)
int main() {
    LabSearchState s; s.reset(77);
    const double overlap[]{std::numeric_limits<double>::infinity(), 0, 0, 0};
    const double tall[]{0, 0, 10, 120};
    s.record_rect(overlap); s.record_rect(tall);
    CHECK(s.value.rect_nonfinite == 1 && s.value.rect_width_le_one == 1 && s.value.rect_height_nonpositive == 1 && s.value.rect_height_ge_100 == 1 && s.value.geometry_rects_seen == 2, "all independent filter counters must accumulate without hiding overlapping conditions");
    CHECK(s.value.min_width == 0 && s.value.max_width == 10 && s.value.min_height == 0 && s.value.max_height == 120, "finite size ranges");
    s.reset(78);
    const double nanwidth[]{0, 0, std::numeric_limits<double>::quiet_NaN(), 20};
    const double finitewidth[]{0, 0, 30, 15};
    s.record_rect(nanwidth); s.record_rect(finitewidth);
    CHECK(s.value.min_width == 30 && s.value.max_width == 30 && std::isfinite(s.value.min_width), "nonfinite widths never enter diagnostics or JSON");
    CHECK(s.value.request_id == 78 && s.value.geometry_rects_seen == 2, "request reset clears prior counters");
    std::cout << "PASS: production search counters accumulate independently, retain only finite size ranges, and reset per request\n";
}
