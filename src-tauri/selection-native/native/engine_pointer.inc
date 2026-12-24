// The mature focus/ancestor pipeline has run. Keep an already accurate result;
// otherwise inspect only real hit-test candidates and their real selected ranges.
{
    const bool primary_found = result == TextRetrievalResult::TextFound;
    const bool primary_exact = primary_found && selectionInfo.posLevel == SelectionPositionLevel::Full;
    const bool recovered = lab_try_pointer_selection(automation_, hwnd, primary_found, primary_exact,
        [&](IUIAutomationElement* candidate_element) {
            TextSelectionInfo candidate;
            if (!TryGetTextViaTextPattern(candidate_element, candidate, false) ||
                candidate.posLevel != SelectionPositionLevel::Full || candidate.text.empty()) return false;
            candidate.programName = selectionInfo.programName;
            selectionInfo = std::move(candidate);
            return true;
        });
    if (recovered) result = TextRetrievalResult::TextFound;
}
