# Windows selection capture native bridge

Source: the author-tested PomeTodo selection lab r6, integrated 2026-10-18.
Upstream: 0xfullex/selection-hook v2.1.1, MIT; original files and SHA-256 manifest
are retained under vendor/selection-hook. Adaptations are generated in target by
scripts/build-native.ps1; production never reads the experimental workspace.

Production differences: /MT static CRT; reject failed IsPassword property reads;
thread-safe generation cancellation; cross-process copy mutex scoped only to the
clipboard fallback and restoration, so a stalled UIA call cannot hold that mutex.
This DLL is loaded dynamically only by the isolated selection worker. It is not
an import dependency of the main application. No Doubao code is included.

Build and native fixture tests: powershell -NoProfile -File scripts/build-native.ps1

Automatic-copy safety (2026-10-22): the worker's additive gesture ABI v1 passes
real down/up cursor kinds from the same window/generation. UIA/MSAA selection
reads keep priority. Only the later automatic clipboard fallback requires both
I-beam snapshots and ownership/password-verified direct Text/Edit hits at both
physical points; Image, Document-container, unknown and failed point evidence
cannot authorize copy. The old automatic `lab_capture_at` has no cursor proof
and permits only accessibility reads. Explicit `lab_capture` and the separate
Rust F8 capture retain their explicit compatibility fallback.

Some legacy apps without verifiable text-hit/cursor evidence will no longer
trigger automatic copy; users can invoke explicit selection capture instead.
There are no app-name exceptions or delayed retries. `automatic_copy_tests.cpp`
runs the real bridge config and generated engine dispatcher/copy transaction,
with fake UIA/MSAA/point and OS input/clipboard boundaries; it never controls the
desktop or reads the real clipboard. Source-preserving upstream adaptations stay
in build-native.ps1 and MIT vendor originals remain unmodified.
