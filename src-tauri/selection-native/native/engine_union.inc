// Lab adaptation: retain every usable UIA line, producing a direction-independent union.
bool SelectionEngine::SetTextRangeCoordinates(IUIAutomationTextRange *range, TextSelectionInfo &selectionInfo)
{
    if (!range || IsStopping()) return false;
    SAFEARRAY* array = nullptr;
    const HRESULT bounds_hr = range->GetBoundingRectangles(&array);
    if (FAILED(bounds_hr) || !array) {
        lab_uia_bounds_result(bounds_hr, 0, 0, 0, FAILED(bounds_hr) ? 5 : 6);
        if (array) SafeArrayDestroy(array);
        return false;
    }
    double* values = nullptr;
    if (SafeArrayGetDim(array) != 1 || FAILED(SafeArrayAccessData(array, reinterpret_cast<void**>(&values)))) {
        lab_search_array_invalid();
        lab_uia_bounds_result(bounds_hr, 0, 0, 0, 9);
        SafeArrayDestroy(array); return false;
    }
    LONG lower = 0, upper = -1;
    const HRESULT lower_hr = SafeArrayGetLBound(array, 1, &lower);
    const HRESULT upper_hr = SafeArrayGetUBound(array, 1, &upper);
    if (FAILED(lower_hr) || FAILED(upper_hr)) {
        lab_search_array_invalid(); lab_uia_bounds_result(bounds_hr, 0, 0, 0, 9);
        SafeArrayUnaccessData(array); SafeArrayDestroy(array); return false;
    }
    if (!values && upper >= lower) {
        lab_search_array_invalid(); lab_uia_bounds_result(bounds_hr, 0, 0, 0, 9);
        SafeArrayUnaccessData(array); SafeArrayDestroy(array); return false;
    }
    LabBounds bounds{};
    const bool found = lab_union_rectangles(values, static_cast<size_t>(upper - lower + 1), bounds);
    const uint32_t count = upper >= lower ? static_cast<uint32_t>(upper - lower + 1) : 0;
    uint32_t accepted = 0;
    if (count % 4 != 0) lab_search_array_invalid();
    if (count % 4 == 0) {
        for (uint32_t i = 0; i < count; i += 4) {
            lab_search_geometry_rect(values + i);
            LabBounds single{};
            if (lab_union_rectangles(values + i, 4, single)) ++accepted;
        }
    }
    lab_uia_bounds_result(bounds_hr, count, count / 4, accepted, found ? 8 : (count == 0 ? 6 : (count % 4 ? 9 : 7)));
    SafeArrayUnaccessData(array); SafeArrayDestroy(array);
    if (found) {
        selectionInfo.startTop = {bounds.left, bounds.top};
        selectionInfo.startBottom = {bounds.left, bounds.bottom};
        selectionInfo.endTop = {bounds.right, bounds.top};
        selectionInfo.endBottom = {bounds.right, bounds.bottom};
        selectionInfo.posLevel = SelectionPositionLevel::Full;
    }
    return found;
}
