#include "geometry.h"
#include <limits>
#include <iostream>
#define CHECK(x, msg) do { if (!(x)) { std::cerr << "FAIL: " << msg << '\n'; return 1; } } while (0)
int main() {
    const double nonfinite[]{0, 0, std::numeric_limits<double>::infinity(), 20};
    CHECK(lab_rect_rejection_mask(nonfinite) & LabRectNonfinite, "nonfinite condition must be identifiable");
    const double narrow[]{0, 0, 1, 20}, flat[]{0, 0, 20, 0}, tall[]{0, 0, 20, 100}, overflow[]{2147483640., 0, 20, 20};
    CHECK(lab_rect_rejection_mask(narrow) == LabRectWidth, "width<=1 condition");
    CHECK(lab_rect_rejection_mask(flat) == LabRectHeightNonpositive, "height<=0 condition");
    CHECK(lab_rect_rejection_mask(tall) == LabRectHeightTall, "height>=100 condition");
    CHECK(lab_rect_rejection_mask(overflow) == LabRectIntegerRange, "integer-range condition");
    const double overlap[]{0, 0, 0, 0};
    CHECK(lab_rect_rejection_mask(overlap) == (LabRectWidth | LabRectHeightNonpositive), "overlapping conditions must not hide one another");
    std::cout << "PASS: every unchanged geometry rejection condition and overlapping conditions are identifiable\n";
}
