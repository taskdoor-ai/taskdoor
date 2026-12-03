# 正式项目燃起图接入契约

核验日期：2026-10-15。核验仓库：`nocoly/taskdoor`，分支 `sand`，提交 `9b43f3405544ff8f7656dd5cb598b09748e1b79e`；本次为源码核验，未进行线上读写。
源文件：`apps/web/src/shared/model/task-burn-up.ts`、`apps/web/src/features/tasks/lib/task-progress-comparison.ts`、`apps/web/src/features/tasks/ai-progress-trend.ts`、`apps/web/src/features/tasks/lib/ai-trend-burnup.ts`、`apps/web/src/features/tasks/components/TaskAiAnalysisPanel.tsx`。后续接入重新核对版本，不把本地 demo 当成正式接口。

## 从触发到展示

1. 手动重分析使用最新授权资料跑全量。相关资料保存后，由系统合并变化安排自动刷新。自动刷新可做全量、增量，或在输入未变时复用有效结果。
2. 模型判断逐条标准的原始档位及证据。服务校验输入和版本，按当日 EWD 分别计算 AI 完成量和经人工校正的整项任务完成量，保存本轮分析及其可核实的回放。创建估工沿用原记录。
3. 趋势读取从已经保存的历史或合格的活动回放选取一套 AI 完成量。程序只用该序列计算预测，再计算截止差，人工确认独立展示。更改截止日期只改变比较口径。打开图本身不调用模型、不产生新历史点。

## 分析输出

`result.progress.comparison` 是燃起图数据提案。已有创建估工、可绘 AI 完成量或人工确认历史时返回对象。缺 AI 完成量时 `workload=[]`，三者均缺时返回 null。接入层标记数据来源，模型不生成 `source` 或 `scenario`。字段与生产适配的差异见“当前接入限制”。

```typescript
type ProgressComparisonProposal = {
  asOf: string // YYYY-MM-DD，最后一个有效 AI 完成量日期。无 AI 点时为最新确认日或 creation.at
  explanation: string
  historyBasis?: 'done_leaf_effort' | 'activity_replay'
  workload: {
    at: string; scopeMinutes: number; completedMinutes: number; scopeVersion: string | null; note?: string
    // 仅活动回放点需要以下字段，由输入中当天的范围、标准和工时版本约束
    criteriaVersion?: number; effortVersion?: number; connectToPrevious?: boolean
    criterionAssessments?: {criterionId: string; percent: 0 | 25 | 50 | 75 | 100; evidenceRefs: string[]}[]
  }[]
  confirmedHistory?: {at: string; scopeMinutes: number; completedMinutes: number; scopeVersion: string; connectToPrevious: boolean}[]
  creation?: {at: string; scopeMinutes: number} | null
  aiAssessment?: {observedAt: string; completedMinutes: number; scopeMinutes: number; completionPercent?: number; scopeVersion: string | null; basis?: string}
  forecastTrend?: {
    asOf: string; scopeVersion: string; startMinutes: number
    points: {at: string; completedMinutes: number; note: string}[]
    scopePoints?: {at: string; scopeMinutes: number; note: string}[]
  }
  expected: {scopeVersion: string | null; points: {at: string; completedMinutes: number}[]}
  timing: {startOn: string; dueOn: string | null; forecastOn: string | null; completedOn?: string; scopeVersion: string | null; basis: string}
}
```

- 已保存 AI 评估可形成有依据的历史时，按返回的连续性保留原日期、范围和分钟。历史不完整而活动足以核量时，整个完成量序列使用活动回放。蓝色只画一套 AI 完成量，不把已保存 AI 单点或 CLI 台账拼到回放里，也不加「已恢复的正式评估」标记。
- 只有 CLI 的 `task progress --history` 时，`historyBasis="done_leaf_effort"` 只用于已知总量；台账的 `completedMinutes` 不进入完成量线、`progress.trend`、计划差值或预测。没有可绘历史时可以独立返回当前有据的分析。

### 活动回放与日期取值

- 仅使用当前账号可访问、已经读取的任务活动、讨论正文、文件版本和正式确认。按团队时区在每个有证据日期重建日末状态，绑定当天的标准集合、工作范围、独立标准及工时版本。目标、标准、范围或工时调整在其生效时切断旧口径；不能用今天的权重、版本或结果补早期日期。任务状态、留言条数、上传、点赞或普通时间戳不可直接折算完成量。
- 回放输入 `activityReplay.days[]` 由调用端给出 `at/scopeVersion/criteriaVersion/effortVersion/criterionEwdMinutes/evidenceRefs/connectToPrevious`，可选 `confirmedCriterionIds` 为日末仍有效的人工确认，`taskConfirmed=true` 为有实际日期和可追溯依据的整任务确认事件。确认信息与当日版本、确认／撤销和引用来源由调用端校验。只有确认或撤销且没有新增正文的日期可标 `confirmationOnly=true`，只更新校正线。该日可沿用同范围、同标准、同工时版本的最后有效 AI 档位，或使用调用端附有当日依据的 `criterionAiPercents`。新增正文却缺有效档位时断开，之后的确认日不能再沿用断点前的档位。只有当前确认时间时，不能默认未知历史区间一直确认。
- 逐标准保留原 AI 档位 `percent`。蓝线使用当日 EWD × 原始 AI 档位 / 100。只有当日所有相关标准的 EWD 和原始档位都可核实，才输出完整蓝点。标准被替换后要核对同 ID 和当日版本。父任务只汇总范围内有效且不重复的叶子。保留小数分钟，展示时除以 480 换算人天。
- 绿色 `confirmedHistory` 是经人工校正后的整项任务完成量。有效确认的标准按当日 EWD 的 100% 计算，其余标准按其有据 AI 档位乘以当日 EWD，每项只计一次。有可追溯整任务确认且当时总量可核实时，以该总量记录绿点，实际完成日期有依据时记录 `timing.completedOn`。已知总量但缺逐项分配时，调用端可提供 `scopeMinutes` 和空的 `criterionEwdMinutes` 供整任务确认使用。只有单条标准及其确认时间而缺当时分项工时时，省略该日绿点，保留确认依据说明。已有后续有效估工时，只在该版本的已核实日期数值化确认。DONE 状态、AI 100% 或口头声称不足以生成实际确认日期及满额点。
- 没有可量化的有效确认时省略 `confirmedHistory`。撤销部分确认时，仅撤销项回到有据 AI 档位。全部撤销时只保留该日有据的 AI 回落量，之后结束绿线。未知确认覆盖、工时不足或缺未确认项的有效 AI 档位时省略对应日期并断开连续性。蓝线与绿线各是整项任务的完成量。预测只使用蓝线。
- `historyBasis="activity_replay"` 明确标记这组点为活动回放估算。每个点保留原始证据引用和版本，并按日期升序在 `workload` 输出。回放与正式历史写入分开，`progress.trend` 不写回放记录。没有可量化结果的日期省略，不显示空行、空占位或零点。有活动但缺工时可在证据说明简述。跨未知、不可比、无法核对连续性或范围变化时留断；无活动的日子不额外造点。
- 回放预测始于最新有效的蓝线评估点。使用近 30 天同范围、同工时口径的连续、非下降序列，至少有三个可比日期且最后一点有实际增加。按该段净增加量除以实际经过的日历天数得到速度，剩余量除以速度向上取整，得到完成日；超出服务预测窗口时省略。日期与曲线由程序复核，实际范围或新证据改变后以新可比段重算。截止不参与速度计算。
- 回归示例：同一 300 分钟工时版本下，三条标准投入分别 60、90、150 分钟，11/14 和 11/15 档位为 75%、75%、25%，日末各为 150 分钟。11/16 汇总成果提升至 50%，日末 187.5 分钟。速度 18.75 分钟/日，余 112.5 分钟，按日历日预计 11/22；截止 11/30 时相差 8 天。删除截止日期后预测仍可保留，截止标记及日期差省略。若 60 分钟的邀请标准此前已人工确认且这三日仍有效，三日蓝线为 150、150、187.5 分钟，绿线校正为 165、165、202.5 分钟。早期确认日的分项工时尚未核实则省略绿点。示例只验证计算。

### 基线、当前评估和日期

- 本次 evaluatedAt、文件或讨论的 createdAt/updatedAt 不是已保存工作量观察、创建基线或正式起点。当前分析判断已有成果时，仍可计算当前进度；不能把本轮完成量追加为输入中不存在的历史节点，也不能取文件日期填 timing.startOn。
- creation 使用任务创建时保存的范围总量和日期（任务的 `effortBaseline.at/minutes` 或已读的同源创建基线），按团队日历归日。两者已读时保留该对象，任一未知时为 null。仅有创建基线时输出 `workload=[]`，`asOf=creation.at`。有已知创建估工时，图表从 `creation.at` 同时画灰色总量起点与蓝色 0 分钟展示起点。创建当日已有可核完成量时，该日的 `workload` 只保留一条真实增量，图上从 0 升至该量。创建零点只由图表生成，不进入 `workload`、历史观察、当前进度或预测样本。缺少创建估工时没有展示零点。后续补估、重估及不可量化日期均不填零或插值。首个可量化评估晚于创建日时，图表用蓝色虚线阶梯连接创建零点与该评估。虚线表示两点之间的完成量未量化。期间不添加日节点，连接也不进入历史或预测。其余无法衔接的历史仍留断。
- aiAssessment 保留当前 AI 分析。当前总量和加权完成量可计算时，从 progress 复用原始分钟与比例；observedAt 使用本次分析时间，版本未知为 null。该信息可用于进度摘要和依据，不在燃起图上加另一种评估标记。
- expected 是已保存的计划工作量曲线，不是测试用例的预期答案。没有计划曲线则 points=[]；不能从截止日期插值制造计划。
- timing.startOn 取实际任务创建日，无法核对创建日才使用首个有依据日期。创建后没有可核完成量的日期省略数值节点，未知连续性保留断点。dueOn 读取任务截止日期，无截止为 null。forecastOn 取经过校验的同范围预测，缺依据时为 null 并省略 forecastTrend。截止日只用于比较。
- completedOn 仅从用户确认完成记录读取，未知就省略。100% 的 AI 判断、文件上传或讨论声称均不能产生实际确认完成日。
- AI 判断 100% 也不产生 forecastOn：当前成果已齐全只说明内容完成；没有有据执行/复核安排时不把观察日设为预计完成日。
- forecastTrend 从所选 AI 历史的最新可比点开始，`asOf/startMinutes/scopeVersion` 与该点相同。本轮单列的 `aiAssessment` 保持独立。节点必须有交付日期、累计完成量和依据；等待阶段持平，最后节点在 forecastOn 达到当日总量。只有预测日期不造中间节点。scopePoints 单独记录预计范围变化，不修改当前分母或历史。
- 已保存历史沿用原始分钟，活动回放保留加权后的小数分钟。AI 当前评估按各标准 EWD × percent / 100 汇总，展示人天时除以 480。scopeVersion 只能来自真实范围版本，两个 null 不能用于判断同一范围。

结构示例（仅说明字段含义；日期与数值不是任务事实）：

```json
{
  "asOf": "2026-11-15",
  "explanation": "AI 当前评估来自当前完成标准与 EWD；历史点来自已保存的工作量观察。",
  "workload": [
    {"at": "2026-11-10", "scopeMinutes": 720, "completedMinutes": 240, "scopeVersion": "scope-1"},
    {"at": "2026-11-15", "scopeMinutes": 720, "completedMinutes": 360, "scopeVersion": "scope-1"}
  ],
  "confirmedHistory": [{"at": "2026-11-15", "scopeMinutes": 720, "completedMinutes": 420, "scopeVersion": "scope-1", "connectToPrevious": false}],
  "creation": {"at": "2026-11-08", "scopeMinutes": 720},
  "aiAssessment": {"observedAt": "2026-11-19", "completedMinutes": 510, "scopeMinutes": 720, "completionPercent": 70.83333333333334, "scopeVersion": "scope-1", "basis": "完成标准 EWD 按 100%、75%、25% 加权"},
  "expected": {"scopeVersion": "scope-1", "points": []},
  "forecastTrend": {"asOf": "2026-11-15", "scopeVersion": "scope-1", "startMinutes": 360, "points": [{"at": "2026-11-21", "completedMinutes": 720, "note": "有依据的剩余交付安排"}]},
  "timing": {"startOn": "2026-11-08", "dueOn": "2026-11-22", "forecastOn": "2026-11-21", "scopeVersion": "scope-1", "basis": "预测日期来自已记录的交付安排"}
}
```

上述 AI 当前完成量换算为 `510/480=1.0625` 人天，总 EWD 为 `720/480=1.5` 人天。历史曲线沿用原始记录，预测线接在最新已保存的 360 分钟完成量上。空计划 `points` 表示没有已保存计划，不代表计划完成量为零。

## 程序计算的差值

接入层按正式项目 getTaskProgressComparison 计算，不让模型自由填写差值：

- finishOn = completedOn ?? forecastOn（确认完成优先，预测与确认分别留存）。
- deltaDays = finishOn 与 dueOn 的日历日期差；正数延期、负数提前、零按期，缺日期为 null。日期按项目 taskCalendarTimeZone 处理。
- deltaMinutes = 当前完成量 − 同范围版本的当前计划完成量；deltaPoints 为两者比例的百分点差。这与延期天数是不同量，不能混用。
- 计划版本未知、不匹配或没有计划曲线时，计划差值未知；不显示为零。
- 总量用灰色，AI 完成量用蓝色阶梯线，有可核实的有效确认时显示绿色人工校正线，AI 预测用紫色虚线。因活动回放无可估数据的日期省略。最近评估点使用「最近评估」，日期取实际评估日。截止、预测、确认日期独立展示。未设置截止日期时省略截止线、日期和日期差，仍可显示有依据的预测。若压缩预计日和截止日之间的时间轴，显式标示断轴和真实相隔天数。

## 正式接入与兼容

正式产品分析由 `taskdoor-analyze-progress` / `taskdoor-refresh-progress` 读取授权任务资料，业务服务校验范围、时间、工时和证据后提供趋势。前端沿 `useAiProgressTrend` → `aiTrendBurnUp` → `TaskAiAnalysisPanel` → `TaskProgressComparison` 绘图。正式趋势响应与本处隔离分析 JSON 通过适配共享语义；不把 `progress.comparison` 提案或回放点直接写入原有历史评估。旧结果没有回放字段时仍按原历史口径解析。MCP 执行边界见[分析适配](mcp-analysis.md#执行边界)。

当前正式分支中，单条标准确认或撤销会安排自动刷新。确认本身未改变任务、标准或估工版本，且资料版本也相同时，现有变化检测可能判定跳过。手动「重新分析」会全量读取最新确认并重算。

## 隔离评测

用例输入仅含正式任务记录、固定时钟、范围版本、历史、计划、确认与可追溯执行依据；预期结果不得进入输入。分别验收：有据预测、缺依据保持未知、提前/按期/延期、创建日已知灰色总量和展示零点、同日真实增量优先、展示零点不进入预测、标准确认与撤销、显式整任务确认、人工校正独立画线及全部撤销回到有据的 AI 量、确认不改写 AI 档位及预测、范围版本失配、未来范围增加、只有日期没有节点。预设日期与量值由输入证据确定；差值由程序计算再对照，不用另一个模型凭感觉决定数值。
