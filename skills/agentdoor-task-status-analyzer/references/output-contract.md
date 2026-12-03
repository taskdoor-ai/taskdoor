# 任务状态分析：输出契约

使用共享包络，`schemaVersion=agentdoor.task-status-analysis.v0.1`。以下字段均属于 `result`，实际 ID、状态和版本必须回显本次输入。

| 字段 | 类型与规则 |
| --- | --- |
| taskId / taskVersion / formalStatus | 当前分析任务 ID、输入版本和正式状态，不能由分析改写 |
| currentSituation.summary | 一句当前情况 |
| currentSituation.confirmedResults / unmetResults / pendingChecks / recentChanges | 数组，每项为 `{text, evidenceRefs}`；分别表示已核对、未满足、待核对与近期变化 |
| currentSituation.evidenceRefs | 支撑摘要的来源 ID 数组 |
| nextActions | 数组，每项含 action、actorId、diagnosisType、reason、evidenceRefs；无有据行动时为空 |
| nextActions[].actorId | 有依据的成员 ID，否则 null |
| nextActions[].diagnosisType | `execution_blockage`、`decision_conflict`，或无诊断关联时 null |
| progress.state | `current`、`unknown`、`stale`；当前部分可计算仍可为 current，缺口单独说明 |
| progress.ewdResultRef / inputVersions | 输入中已有 EWD 结果的引用及其版本；本次直接计算没有已存引用时为 null，reason 说明来源 |
| progress.estimate | null 或完整复用 [EWD 输出契约](../../agentdoor-ewd-progress/references/output-contract.md) 的 `result.estimate` 对象，本次补估或必要重估时返回完整对象，复用有效估算时为 null；不是已保存估算或 MCP 写入参数 |
| progress.totalEwdMinutes / completedEwdMinutes / completionPercent | 直接取当前有效 EWD 的数值；不可计算为 null，不自行补值 |
| progress.knownCompletedEwdMinutes / unconfirmedEwdMinutes | 可选的部分完成量与待确认量，来自同一个 EWD 结果 |
| progress.trend / reason | 有已保存评估历史时取原 EWD trend 对象，否则 null；活动回放只进入 comparison；说明计算来源、缺口或过期原因 |
| progress.displayPercent | 0、25、50、75、100 或 null；仅 current 且有有效原始 completionPercent 时按 MCP 分档规则生成，原始 AI 数值独立保存 |
| criteriaVersion | 本次读取的 criteria.version；未提供独立标准版本时为 null，不猜版本 |
| criterionAssessments | 当前可读标准的数组；每条为下述结构，缺少标准列表时 [] 并说明覆盖未知 |
| formalStatusUnchanged | 固定 true；包络 writeReceipt 固定 null |

任一必要部分不可用，包络 status=partial。旧结果可另作历史说明，不得填入当前 progress 数值。confirmedResults 指内容已核对，不等于正式验收通过。

## 正文与证据引用

以下规则适用于 `currentSituation.summary`、`confirmedResults / unmetResults / pendingChecks / recentChanges` 中每项的 `text`，以及 `nextActions` 中的 `action / reason`。正文先说明已核对的结果、当前缺口与具体下一步，只用普通文本；合法 JSON 字符串中也必须遵守这些约束。

- 不生成 Markdown 或 HTML 超链接、裸来源 URL、脚注编号、来源 ID／版本／锚点等引用标记，也不附加“点击查看文件依据”“查看来源”“跳转到讨论”等入口提示。需要核对材料时，直接说清要核对的内容，不用来源跳转代替结论或行动。
- `evidenceRefs` 独立保留实际读过且有权使用的来源 ID，来源版本仍由输入版本和证据记录绑定。正文提到材料时可用自然名称；不能因为正文不展示引用就删除证据字段、改为空数组或丢失版本，也不能据此要求界面生成来源按钮。
- 不在当前情况或下一步建议中另附“完成标准依据”或“来源清单”。`criterionAssessments` 仍按原字段返回，供概览中的完成标准评估使用，不拼成分析正文的第三个区块。
- 网址、路径或版本本身确为任务需要核对的业务事实时，可作为普通文本说明；不能把用于溯源的定位信息当作额外跳转入口。

例如，已读设计稿的来源为 `file-logo`：当前情况写“已提交第一版 logo，品牌名称仍需补齐。”，下一步写“补齐品牌名称，并核对图形和文字的清晰度。”，各自的 `evidenceRefs` 引用 `file-logo`。不要写 `已提交第一版 logo。[查看设计稿](https://example.com/logo)`，也不要追加“点击查看文件依据”或依据清单。示例 ID 与网址只说明格式，不进入真实输出。

## 估算与进度的衔接

- 范围与交付边界已明确时，可以用平台规则及可解释的合理假设形成三点估算；没有既存估算或精确实际耗时本身不构成待估理由。估算假设单独列明，不冒充实际执行数据；关键边界无法识别时才保留待估。
- 当前估算与内部明细有效时直接复用，`progress.estimate=null`。缺估算或明细，或目标、标准、实际工作条件使其失效时，先用 EWD `estimate` 模式生成当前范围的估算，再按同一明细核对完成量；缺关键信息仍返回部分估算与未知项，不把缺估算一律视为永久不可计算。
- 本次补估或重估必须同时返回完整的 `progress.estimate`，保留 EWD 的明细、三点估算、计算规则版本、依据与未知项，不另造一套总量算法；不能只在 reason 中声称补估或只给出新总量。新内部明细使用 EWD 候选 ID，不代表创建了子任务；分析数值使用同一份估算及内容证据，不能只凭总分钟推导完成量。
- 部分量的小计与整体可计算性分别表达；未知标准不视为 0%，不能用已知子集伪装整体进度。
- 输入有明确的标准 ID 与 EWD 权重映射时，应用按逐条 `percent` 重算完成量和整体比例，并把同一结果用于 `aiAssessment`。模型原文可用于核对。燃起图用原始 AI 档位计算蓝线，用确认项 100% 与其余项目的 AI 档位计算绿色校正线。两条线分别表达整项任务完成量。
- 本次估算没有已存 EWD 引用时，`ewdResultRef=null`，`reason` 说明本次补估或重估及当前数量来源。完整回显本次 `inputVersions`，不能自己生成保存回执或冒充已持久化的估算版本。
- 应用在保存前核对权限与输入版本，分配当前估算版本并保存为 AI 估算；AI 结果不产生人工确认，也不覆盖人工已确认估算。EWD 的 `estimate.basis` 表示计算依据，不能被当作人工确认状态。创建基线仅来自创建时记录，本次提案不修改它或既有历史。
- 当前输入、输出与本次示例不带已取消的前置依赖字段或关系边，不保留空兼容字段。所需材料、确认和交接顺序保留为业务正文。

## result 示例

输入条件：任务 v4 正式状态进行中；当前文件缺少风险预案，其规模与核验条件也未明确，无法补齐有效估算；旧版进度不能复用。

```json
{
  "taskId": "task-plan",
  "taskVersion": 4,
  "formalStatus": "进行中",
  "currentSituation": {
    "summary": "方案已提交主体内容，风险预案仍需补齐。",
    "confirmedResults": [{"text": "当前方案包含主体流程与分工。", "evidenceRefs": ["file-plan"]}],
    "unmetResults": [{"text": "当前标准要求的风险预案尚未提供。", "evidenceRefs": ["task-plan", "file-plan"]}],
    "pendingChecks": [],
    "recentChanges": [],
    "evidenceRefs": ["task-plan", "file-plan"]
  },
  "nextActions": [{"action": "补齐风险预案并核对当前完成标准。", "actorId": null, "diagnosisType": null, "reason": "当前文件尚未覆盖全部标准。", "evidenceRefs": ["task-plan", "file-plan"]}],
  "criteriaVersion": null,
  "criterionAssessments": [],
  "progress": {"displayPercent": null, "state": "unknown", "ewdResultRef": null, "inputVersions": {"task": 4}, "estimate": null, "totalEwdMinutes": null, "completedEwdMinutes": null, "completionPercent": null, "trend": null, "comparison": null, "reason": "风险预案的规模与核验条件未知，尚不能补齐有效估算；不能沿用旧版进度。"},
  "formalStatusUnchanged": true
}
```

## 逐条完成标准评估

每项为 `{criterionId, text, criteriaVersion, state, percent, completedContent, remainingContent, pendingChecks, reason, evidenceRefs}`。

- `criterionId` 使用本次 `criteria.items[].id`，只有文本的离线输入用 null，不造 ID；`text` 回显当前原文。
- `criteriaVersion` 与 result.criteriaVersion 一致；`state` 为 current / unknown / stale。
- `percent` 为 0 / 25 / 50 / 75 / 100 或 null，分档规则见 [MCP 分析](mcp-analysis.md)；unknown/stale 为 null。
- `completedContent / remainingContent / pendingChecks` 为字符串数组；`reason` 为具体判断依据；`evidenceRefs` 仅引用当前读过且有权使用的来源。无证据时不能输出数字。
- 按[目标与结果的判断尺度](../SKILL.md#目标与结果的判断尺度)，以本次承诺、阶段贡献及必要质量解释已达成内容；remainingContent只列影响约定结果的剩余工作，pendingChecks只列会改变结论的关键未知，可选改进不作为扣分项。复合标准按已实现部分及其贡献分段，新增要求不抹去当前仍适用的已有成果；证据不足时为 unknown/null，不用任意折扣表达信心。
- 先确认已实现的本条结果、剩余结果与关键未知，再决定 percent。0 表示本条尚未形成任何结果；100 要求该标准全部必要结果有证据支持；活动或无关成果不放入本条已达成内容。
- 每条按当前完整原文评估；同一已实现成果可分别支撑多条相关标准，不因已在另一条或 EWD 中计算过就从本条的 completedContent 删除。EWD 对人工投入去重，标准评估对各自完整结果核对，不能用新增明细的完成量替代整条复合标准的达成程度。
- 人工确认是读取到的独立事实，不纳入 AI 写回，也不因模型百分比变化自动撤销。整体和逐条结果绑定相同输入快照，但各自可以未知。

逐条标准示例：A=120 分钟且 percent=100，B=480 分钟且 percent=75，C=120 分钟且 percent=25。加权完成量为 120+360+30=510 分钟，范围为 720 分钟，整体 `completionPercent=70.833…`，人天显示为 1.0625。`displayPercent` 按 MCP 分档规则生成；不能简单平均三条标准百分比。

前端使用的结构化主体示例：

```json
{
  "criteriaVersion": 1,
  "criterionAssessments": [
    {"criterionId": "criterion-goal", "text": "目标、预算和约束完整。", "criteriaVersion": 1, "state": "current", "percent": 100, "completedContent": ["目标、预算和约束已记录。"], "remainingContent": [], "pendingChecks": [], "reason": "必要结果均有当前证据支持。", "evidenceRefs": ["file-plan"]},
    {"criterionId": "criterion-plan", "text": "主体流程和分工完整，风险预案齐备。", "criteriaVersion": 1, "state": "current", "percent": 75, "completedContent": ["主体流程和分工已完成。"], "remainingContent": ["风险预案待补齐。"], "pendingChecks": [], "reason": "仍有一项必要结果未完成。", "evidenceRefs": ["file-plan"]},
    {"criterionId": "criterion-check", "text": "格式与内容核验完成。", "criteriaVersion": 1, "state": "current", "percent": 25, "completedContent": ["格式检查已完成。"], "remainingContent": ["内容核对待完成。"], "pendingChecks": [], "reason": "仅有一部分核验结果完成。", "evidenceRefs": ["file-check"]}
  ],
  "progress": {
    "state": "current",
    "totalEwdMinutes": 720,
    "completedEwdMinutes": 510,
    "completionPercent": 70.83333333333334,
    "displayPercent": 75
  }
}
```

沿用 v0.1 结构；缺失的当前字段保留为 null，不重写历史结果。

## 正式项目燃起图、预计与确认日期

新增 `progress.comparison`，形状与缺失规则见[正式项目燃起图接入契约](production-progress-contract.md)。它包含 workload、creation、aiAssessment、expected、forecastTrend、timing 及可选的 confirmedHistory。活动回放以 historyBasis=activity_replay 保留逐日版本和证据。横轴从创建日开始。已存创建估工提供灰色总量及蓝色 0 的展示起点。蓝线使用当天可核实的 AI 完成量。绿色校正线覆盖整项任务，已确认标准按 100% 计，其余保留有据 AI 档位。预测使用蓝线的可比观察。展示零点无需增加 `workload` 记录，不用于当前量或预测。未知工时日期不输出显示项。截止来自任务，无截止使用 dueOn=null 并省略截止线及日期差。预测与差值由正式程序复核，旧结果缺少 comparison 时继续可读。
