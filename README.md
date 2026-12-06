# 口述史证据工作台

从受访者转写中识别机构、行动、年代和立场，供档案编辑处理冲突及签发可核对的事件年表。使用 Node.js 22。初次开发可运行 `npm ci`，再运行 `npm run build`。 `npm test` 执行仿真测试（含引述链规则测试），`npm run acceptance` 依次从真实命令行预演 `harbor.json` 编发与 `gongdu.json` 工读学校停办史的引述补齐流程，也可单独运行 `npm run acceptance:school`。

## 输入约定

示例在 `fixtures/harbor.json`。访问标识为 `public` 或 `internal`。同一受访者或同源录音组里的重复材料会合并计算，访谈提问不会成为证词。转写的引文按 UTF-16 位置记录，起点包含，终点不包含。实体词表同时可匹配全半角差异、大小写及字素规范化，不会恢复资料中没有的实体。

时间可用 YYYY年、四位逐字的中文年份、两年之间的区间和前后一年。年份不能晚于该访谈采集时间。仅按有限事件词表和明确的同句实体抽取，出现同名实体及无法辨认的年份时进入待办。每个实体和事件类型共用一个事件项，多次不同年份发生时会呈现矛盾，需要编辑区分。未经印证的叙述不会自动进入时间线，重叠年代属于同一时间段，不指定其先后。

语料还可登记 `sources`（出处）与 `citations`（引述链）。`sources` 是访谈之外的材料：校友通讯、来信、记忆稿、文章、档案等，带 `access`（`public` 或 `internal`）；公开出处应给 `locator`（期号、URL、馆藏等公共范围内可追的具体定位），必要时附 `text` 原文供锚点逐字核验。每条 `citations` 记录：引用者材料中的锚点 `at`（访谈或出处原文的 UTF-16 起止位置）与逐字 `quote`、命题的 `subject/relation/when`、**引用者立场** `stance`（`affirmed`、`negated`、`reported`、`uncertain`）、指向的 `origin`（访谈或出处）、**同一出处认定** `match`（`certain` 确定 / `probable` 仅可能）及 `basis`，并可用 `root` 登记链终点原始叙述者（`label`、`firsthand`、`access`、`proposer`）；引用者反驳原说法时设 `stance:"negated"` 与 `rebuttal:true`。锚点必须与原文切片逐字一致，引用的实体、访谈、出处必须存在，否则整份语料拒绝读入。

## 编辑和交付

查看 `node dist/cli.js --help`。 `analyze` 返回事件、引文和待核对项，并附 `citationReview` 引述裁决摘要，包含内部材料，应交给资料管理员。 `coverage` 和 `worklist` 供管理员找到未识别证词。 `search`、`dossier`、`concordance` 默认公开语料范围，可在本地编辑场景显式选内部。 `provenance` 默认内部，用于查看可能同源的证词。 `citations CORPUS.json FILTER.json` 是引述链工作台：过滤条件为 `subject`、`relation`、`audience`（默认内部），返回登记出处、引述链和每个事件的 `reviews`——朴素事件状态 `naive`、按年份段结算的根来源、确定/仅可能同源标记、结构化理由码以及 `public` 公开投影。近似文字仅供比对，来源独立性由受访者及访谈组决定。

引述结算遵循四条规则：其一，同一受访人或同源录音组的重复材料合并，多条引述链同归一个终点出处时只算一个来源，三位受访人都在讲同一篇通讯、或一份原始访谈反复出现在几份材料里，都不能按人数算充分印证。其二，某句转述找到原始叙述后，只有该链 `match:"certain"`、终点叙述者 `firsthand:true` 且与其他证据确属不同亲历来源时才增加独立印证并可能升格为 `corroborated`；`probable` 链和非亲历的汇编/家长记忆不计入。其三，引用者以 `negated`/`rebuttal` 反驳原说法（如校友通讯在纠正某位家长的记忆）只记为引用者的反驳，**不得误记成原作者撤回证词**，原始叙述仍按其自身立场保留。其四，公开投影只承认 `public` 且可定位的确定亲历根；若终点原始材料是 `internal`，公开材料里文字相同的转引进入 `public.blocked`（`origin_internal`），不能替代经过核验的公开印证，公开版仍只能使用公开且授权的引文。结论未达 `minimumWitnesses` 时裁决为 `pending`（待核对），理由中逐条给出升格、降格或阻断原因与可追标识。

创建空的编辑工作目录后，用 `decision` 录入修订 JSON。外层是 `request`、`expected`、`operation`，首次代次为 null，随后使用 `status` 回传的 generation。设置动作传 `action: "set"` 和 `choice`，决定包含 event、version、action（approve、hold 或 reject）、editor、note、selected。批准选择属于当前事件的原话，其他动作使用空数组。撤回决定用 withdraw 动作并附 event 和 editor。相同的请求可原样重试。

用 `fingerprint` 得到语料摘要，`revise` 接受 base 和 updates。支持范围更新（access）、更正原文（replace_text）、别名变更（alias），以及 `add_source`（登记出处）和 `add_citation`（补齐一段引述来源，载荷就是一条完整 citation）；返回新语料。每次更正按原文位置和原值提交，可用 `compare` 查看事件和编辑决定的变化，`reviewChanges` 还会给出补齐引述前后的裁决（`beforeVerdict`/`afterVerdict`、确定亲历计数与公开计数、增删的引述/出处和中文变迁理由），编辑据此能看到某条结论为何升格或降为待核对。新语料应另存为新文件。

`preview` 和 `issue` 接受包含 audience、kind（complete 或 eligible）及可选 subjects 的编发请求。只有达到独立印证门槛或有有效人工决定的事件可以编发。公开版以公开证词独立判定，不允许私有引文。完备编发遇到待处理项时失败，按可用项目编发时列出略过原因。包包含 Markdown 年表、结构化事件、引文索引和摘要清单。它只包含所用引文。接收方用 `verify` 核对文件、引文和年表，可选传入另行收到的清单摘要。接收校验不用于追溯来源的公开授权变更。

在支持硬链接、同步和原子重命名的本地 Linux 文件系统上运行。交付的父目录须存在。如果曾非正常停止，先确认没有正在处理的发行，再检查输出目录及它同名的锁文件。
