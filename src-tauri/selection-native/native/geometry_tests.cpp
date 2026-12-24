#include <cassert>
#include <iostream>
#include "geometry.h"

int main() {
    LabBounds b{};
    // The second line extends left of the first and the middle line extends right.
    const double multiline[] = {150.8, 200.5, 50.1, 20, 100.2, 225, 400.7, 20, 140, 250, 80, 20};
    assert(lab_union_rectangles(multiline, 12, b));
    assert(b.left == 100 && b.top == 200 && b.right == 501 && b.bottom == 270);
    const double negative[] = {-500.2, -80.3, 100, 20};
    assert(lab_union_rectangles(negative, 4, b));
    assert(b.left == -501 && b.top == -81 && b.right == -400 && b.bottom == -60);
    const double artifacts[] = {0, 0, 0, 20, 4, 5, 20, 0};
    assert(!lab_union_rectangles(artifacts, 8, b));
    std::cout << "PASS: all-line union, outward rounding, negative monitor, empty rectangles\n";
}
