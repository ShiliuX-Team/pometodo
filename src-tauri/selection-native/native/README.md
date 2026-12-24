# 原生桥接契约

构建：`powershell -NoProfile -File scripts/build-native.ps1`，只编译本实验 DLL 和测试。MSVC 2022 BuildTools x64；不安装依赖、不触碰正式源码/数据。每次写入新的 `target/native-时间戳`，不覆盖旧 DLL；最新成功目录见 `target/native-latest.txt`。

## ABI

`selection_core.h` 为唯一 C 布局契约，x64 `sizeof(LabResult)=32808`、`offsetof(text)=36`。UTF-16 缓冲最多16384码元加终止符；`text_length` 不含终止符。超长文字保留前16384码元且不拆开代理对。屏幕矩形为物理像素，允许负数。

专用线程依次调用 `lab_initialize()` → 多次 `lab_capture(hwnd,request_id,&out)` → `lab_shutdown()`。DLL自行进入MTA，不可从STA调用。函数均是同步，UIA COM对象不跨线程。

- capture返回：1有文字、0无选文、-1参数/未初始化线程、-2目标无效或已非前景/焦点进程不符、-3密码、-4异常。
- `method` 保留上游值：1 UIA、3 MSAA、99剪贴板。
- `pos_level` 是实验契约：0无可靠位置、1预留近似、2 UIA全部有效行union；仅2能满足严格上方左齐。
- 文本只返回内存，不落日志、不联网；先检查前景、焦点进程、UIA密码和Win32密码样式。

### 独立诊断 API（ABI v1）

原 `LabResult` 不变。`lab_get_diagnostics(LabDiagnostics*)` 在同一取词线程读取最近诊断，成功1、空指针-1。线程局部存储；其他线程读不到本次capture诊断。结构64字节：

| 字段 | 类型 | 偏移 |
| --- | --- | --- |
| request_id | u64 | 0 |
| version / struct_size | u32 / u32 | 8 / 12 |
| stage / reason / capture_status | i32 / i32 / i32 | 16 / 20 / 24 |
| method / pos_level | i32 / i32 | 28 / 32 |
| target_pid / foreground_pid / focused_pid | u32 / u32 / u32 | 36 / 40 / 44 |
| retrieval_stage / last_retrieval_stage | i32 / i32 | 48 / 52 |
| attempted_mask / hresult | u32 / i32 | 56 / 60 |

`stage`：0无、1初始化、2目标验证、3Win32密码检查、4UIA焦点验证、5取词引擎、6结果、7关闭。

`reason`：0无、1初始化成功、2当前线程未初始化、3参数无效、4目标句柄无效、5目标已非前景、6焦点PID不符、7密码阻止、8无选中文字、9取到文字但没有准确边界、10文字与准确边界成功、11异常、12初始化失败、13关闭。

引擎 `retrieval_stage`：0空闲、1程序识别、2UIA、3MSAA、4剪贴板、5复制轮询、6完成。`last_retrieval_stage` 保留最后一个1～5阶段，避免结束标记覆盖诊断；`attempted_mask` 记录 `1 << retrieval_stage`，仅含1～5。`hresult`保留初始化或焦点接口失败码，0表示未记录失败，不表示取词必成功。

诊断没有正文、窗口标题或路径。PID仅供宿主定位来源软件；来源名称由宿主处理。

### UIA 明细诊断（新增独立 ABI v1）

`lab_get_uia_diagnostics(LabUiaDiagnostics*)` 成功1，空指针-1；同capture线程立即读取。每次capture（包括未初始化、目标误拦）先重置并关联request_id。结构88字节，旧两种结构不变：

| 字段 | 类型 | 偏移 |
| --- | --- | --- |
| request_id | u64 | 0 |
| version / struct_size | u32 / u32 | 8 / 12 |
| pattern_attempts / pattern_successes | u32 / u32 | 16 / 20 |
| selection_calls / selection_successes | u32 / u32 | 24 / 28 |
| range_count / nonempty_ranges | u32 / u32 | 32 / 36 |
| bounding_calls / bounding_last_hresult | u32 / i32 | 40 / 44 |
| array_values / rect_total / rect_accepted / rect_rejected | u32各 | 48 / 52 / 56 / 60 |
| gap_reason / focus_root_proof | i32 / i32 | 64 / 68 |
| focus_ancestor_steps | u32 | 72 |
| last_selection_hresult / last_pattern_hresult / last_text_hresult | i32各 | 76 / 80 / 84 |

gap_reason：0未尝试；1无TextPattern；2GetSelection失败／无返回对象；3无范围；4没有读到非空选区文字（结合last_text_hresult区分接口失败）；5Bounding调用失败；6矩形数组空；7矩形全被原过滤规则排除；8有可用矩形；9矩形数组格式／访问失败；10范围数组长度／元素访问失败（last_selection_hresult保留该失败）。按累计最深入阶段归因，后续无Pattern祖先不会覆盖已发生的Bounding缺口。

pattern与selection成功计数同时要求HRESULT成功且对象存在；S_OK+null不算成功。矩形数量只做诊断，仍使用原几何过滤规则，无正文、坐标、标题或路径。`array_values`为累计原始double数量，`rect_total`为四元组数，accepted/rejected为过滤后数量。

focus_root_proof：0未检查、1同PID原行为、2跨PID且最近原生祖先同窗口根、3跨PID不同根、4未找到可核实原生祖先。跨PID复用自有PomeType的同窗口根主干：Raw/Control walker最多32层寻找最近有效native HWND，其GA_ROOT必须等于目标根；不按父子进程关系直接放行。仍保留前景与密码检查；同一请求第一次失效原因锁定，后续检查不覆盖或复活过期请求。

r3构建检查点：当时没有启动GUI、操作键鼠或读取真实应用选文，nearest_native_root尚未对企业微信重新实测。该函数在下述r5中由集中resolver替代；此处保留诊断ABI说明，不代表当前实现仍使用旧函数。

### r4 按点查找与过滤明细（独立新增 ABI v1）

新增 `lab_capture_at(hwnd, request_id, down_x, down_y, up_x, up_y, &result)`；起止点为真实鼠标手势的物理像素。旧 `lab_capture` 保留，并显式关闭/清除按点上下文；交替调用不沿用旧点。所有诊断在每次capture开始重置，原有三个结构均未改变。

原成熟焦点／祖先路径没有准确Full选区时（包括Legacy只读到文字），`engine_pointer.inc` 按点命中控件，再查Raw／Control祖先，继续复用既有私有 `TryGetTextViaTextPattern(..., false)`。每条候选须核实最近原生祖先与目标同窗口根，并确认非密码；密码或密码属性查询失败均终止该point整条父链，保留HRESULT。异根终止该point；归属未知只允许继续验证父节点，不读取该候选。失败HRESULT返回的非空COM对象也不接受。候选使用局部TextSelectionInfo，只有实际GetSelection文字及其实际range几何均成功才提交，失败不污染原结果。

最多两个起止点、每view父链12层、全请求32个候选访问；重复候选不重复取词。已有Full直接返回，不做按点查询。没有读DocumentRange、控件外框或用鼠标位置代替文字边界；没有新增手势相交或坐标容差规则。

`lab_get_search_diagnostics(LabSearchDiagnostics*)` 同线程读取，1成功、-1空指针；结构144字节，只有统计和尺寸，没有绝对坐标或正文：

| 字段 | 类型 | 偏移 |
| --- | --- | --- |
| request_id | u64 | 0 |
| version / struct_size | u32各 | 8 / 12 |
| point_requests / point_hit_successes / candidates | u32各 | 16 / 20 / 24 |
| native_root_rejected / password_rejected / ancestry_unresolved | u32各 | 28 / 32 / 36 |
| selection_attempts / point_successes | u32各 | 40 / 44 |
| result_source / last_point_hresult | i32各 | 48 / 52 |
| raw_ancestor_steps / control_ancestor_steps | u32各 | 56 / 60 |
| rect_nonfinite / rect_width_le_one / rect_height_nonpositive | u32各 | 64 / 68 / 72 |
| rect_height_ge_100 / rect_int_range / array_invalid | u32各 | 76 / 80 / 84 |
| min_width / max_width / min_height / max_height | f64各 | 88 / 96 / 104 / 112 |
| geometry_rects_seen / point_calls_skipped / stale_rejected | u32各 | 120 / 124 / 128 |
| last_candidate_hresult | i32 | 132 |
| candidate_duplicates / walk_limit_hits | u32各 | 136 / 140 |

result_source：0无UIA结果、1原焦点／祖先、2down点、3up点。password_rejected包含明确密码及无法核实密码属性两种安全拒绝；后者结合last_candidate_hresult判断。过滤条件使用同一生产掩码独立累计，一个矩形可能同时计入多种原因，不要求原因总数等于旧rect_rejected；尺寸范围只累计有限值，未见有限值为0，geometry_rects_seen辅助判断。array_invalid包括维度、访问、界限或非四元组异常。

本轮未改变原几何阈值。旧企业微信两矩形被过滤的具体条件无法从旧日志还原，须看新请求；微信是否能命中真实选区也待实测。第三方UIA调用仍无硬超时；同窗口Document祖先有可能返回该窗口别处遗留选区，本轮没有真机验证正文一致性。不得据单元测试宣称微信／企业微信已修复或达到覆盖率目标。

### r5 集中归属证明（独立新增 ABI v1）

跨PID focus和point候选统一调用 `ownership_dispatch.h` 的生产resolver；同PID focus维持原行为。每请求用 `ElementFromHandle(target)` 缓存可信目标元素，不读取名称或内容。候选先检查密码，然后只接受两类肯定证据：最近有效native HWND与目标同根，或候选自身／Raw或Control祖先经 `CompareElements` 明确等于可信目标元素。候选自身的证明先于walker申请且只检查一次，因此walker不可用不妨碍自身native／身份的直接证明。祖先每view最多32层。

有效native异根立即拒绝，不能继续走到Desktop或其他共同祖先“证明”；CompareElements失败、同PID、父子进程、控件类型或模糊矩形均不构成该resolver的身份凭据。密码和密码属性失败在选区读取前拒绝；控件类型失败只作诊断，不改变证据标准。`ElementFromHandle`失败不影响已有native同根证明，但不能提供身份回退。

新增 `lab_get_ownership_diagnostics(LabOwnershipDiagnostics*)`：同线程读取，1成功／-1空指针，200字节，version=1；每capture重置request_id，旧ABI全部不变。字段以头文件为准：

| 字段组 | 类型／偏移 |
| --- | --- |
| request_id；version／struct_size／resolutions | u64@0；u32@8／12／16 |
| last_candidate_source／last_control_type／last_proof／last_reason／last_hresult | i32@20／24／28／32／36 |
| native_property_calls／native_property_failures／native_absent／native_invalid／native_same_root／native_foreign_root | u32@40／44／48／52／56／60 |
| target_element_calls／target_element_failures／compare_calls／compare_failures／identity_matches | u32@64／68／72／76／80 |
| raw_walker_calls／raw_walker_failures／control_walker_calls／control_walker_failures | u32@84／88／92／96 |
| raw_parent_calls／raw_parent_failures／control_parent_calls／control_parent_failures | u32@100／104／108／112 |
| reached_top／depth_limits／unresolved | u32@116／120／124 |
| last_native_hresult／last_compare_hresult／last_walker_hresult／last_parent_hresult | i32@128／132／136／140 |
| raw_steps／control_steps／password_checks／password_rejections／password_property_failures | u32@144／148／152／156／160 |
| last_password_hresult；stale_rejections／control_type_failures | i32@164；u32@168／172 |
| last_control_type_hresult／last_unresolved_source／last_unresolved_control_type／last_unresolved_reason／last_unresolved_hresult／last_target_hresult | i32@176／180／184／188／192／196 |

proof：0无、1native同根、2可信目标身份相等。source：0未指定、1跨PID focus、2down命中、3down Raw祖先、4down Control祖先、5up命中、6up Raw祖先、7up Control祖先。

reason：0未尝试、1native同根、2身份相等、3有效native异根、4无native、5native失效、6native属性失败、7可信目标读取失败／空、8Compare失败、9Raw walker失败、10Control walker失败、11Raw parent失败、12Control parent失败、13祖先到顶、14层数上限、15密码、16密码属性失败、17过期、18控件类型失败。

各类计数独立累计，属于访问次数而非不同控件数量。`last_reason/last_hresult`为最近resolver结果；各类别 `last_*_hresult`一旦出现失败，保留本请求该类别最近失败，避免被后续成功祖先抹去。S_OK+空walker通过失败计数辨识，HRESULT仍保留原0，不伪造错误码。`last_unresolved_*`绑定最近未证明候选的来源、数字类型、结果与HRESULT，后面成功不清除；metadata不用于身份证明。没有新增正文、Name、标题、路径、坐标或原始HWND日志。

旧r4曾与旧版并行监听，该轮不能作为隔离A/B或断言微信全局不提供接口。r5本轮只完成源代码与隔离测试：没有读取真实微信UIA，也没有启动／替换／退出任何旧版。单实例由宿主负责。第三方COM仍无硬超时；真实兼容性与正文一致性仍待隔离验证。

## 开发侧验证

- `geometry_tests`：先观察占位实现失败，再实现并通过多行左/右边界、负坐标、向外取整和无效矩形。
- `clipboard_policy_tests`：先观察占位实现失败，再通过文本/图像派生格式、私有格式拒绝、不完整备份拒绝。
- `contract_tests`：真实加载本次DLL，确认两个ABI大小/偏移、未初始化、无效句柄与自有隐藏窗口非前景的不同原因和PID、不同线程拒绝、已有STA时初始化失败的HRESULT；诊断getter先占位失败后实现通过。
- `focus_policy_tests`：测试capture实际调用的共享策略，相同原生窗口根通过、不同根与未知根拒绝、同PID保持原行为；先红后绿。该测试不等于真实UIA walker或企业微信复测。
- `uia_state_tests`：生产回调共享计数／归因模块的回归；Bounding失败后祖先无Pattern仍保留失败、矩形全过滤、S_OK+null不计成功、GetText及范围访问失败的HRESULT保留；先红后绿。
- `pointer_dispatch_tests`：生产按点调度与隔离fake provider，焦点无Pattern后的真实选区路径、up点恢复、同根前置验证、异根／未知／过期拒绝、密码与密码未知停止整条父链、Full短路、去重与全局预算。没有模拟SendInput或读取桌面应用。
- `geometry_rejection_tests` / `search_state_tests`：五种既有几何条件、同矩形多因计数、跨矩形累积、有限尺寸范围和请求重置。新模块先观察失败后实现通过。
- `ownership_dispatch_tests`：共享生产resolver先红后绿，覆盖无HWND的可信目标祖先身份证明、有效异根／公共Desktop拒绝、Compare错误不当相同、unknown与walker／parent失败、层数限制、密码与密码未知通过生产point映射阻断选区读取、失败候选诊断保留。另先观察“自身native证明依赖失败walker”回归失败，再改为自身直接证明优先。`contract_tests`补200字节偏移、getter与请求号重置。

以上不是微信/浏览器/邮箱/Codex的实际兼容验收，也没有触碰真实剪贴板做破坏性试验。
