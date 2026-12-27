export function checklistDraft(open?: number): string {
  const items = open ? ' ' + open + ' 个未勾选项' : '未勾选的事项'
  return '把清单里' + items + '跟现有交付结果逐项对上。分别列出已完成的依据、仍受阻的原因和真正漏掉的工作。'
}

/** 只给用户编辑的草稿。模板根据公开任务和本轮回执选择，不插入原文、路径或命令。 */
const localDrafts = {
  invalidJson: '从刚回读的 JSON 里定位第一个解析错误，保留原有字段和值。修正后重新解析同一份文件，再对照要求核对关键字段。',
  conflict: '看一下合并标记两边各自想保留的行为，按原需求合并。再检查整份文件有没有残留标记，并验证两边的改动都还生效。',
  emptyFile: '刚回读的文件是空的，先对照原要求确认它是否应该有内容。如果有遗漏，找出写入在哪一步中断，再核对最终副本。',
  checklist: checklistDraft(),
  failed: '先看上次失败的那项检查，指出实际结果从哪一步开始偏离预期。修正后按原条件重跑同一项，给出前后的结果。',
  empty: '核对测试目录和筛选条件，看看目标用例为什么没被选中。用同一组目标重新验证，列出实际跑了多少项、有没有失败。',
  mismatch: '从交付副本里第一处不符合要求的地方查起，列出期望值和实际值。修正后按原条件复验，看后续内容是否也受影响。',
  incomplete: '上次只核对到部分内容，换一种能覆盖完整交付文件的方式再查。把已经核实的部分和仍然看不到的部分分开列出来。',
  integration: '局部测试之外，再让同一组数据从入口走到最终输出。逐段核对模块之间交接的字段和值，看看有没有丢失、错配或重复。',
  source: '用一组正常输入和一组边界输入跑通刚改的逻辑。分别列出预期和实际输出，指出这次改动在哪一步改变了结果。',
  page: '打开最新的本地页面，按用户第一次使用的顺序走一遍主流程。对照操作前后的画面，检查提示、状态和实际结果是否一致。',
  canvas: '在同一标签页截下手势操作后的画布，和操作前的画面对照。检查视角、遮挡和细节变化，先保留当前视角。',
  observation: '只查看刚才操作后的页面，核对提示和实际状态是否一致。先保留现场，指出还没确认的结果，避免重复点击或提交。',
  narrow: '用窄窗口再看一次首屏，对照宽窗检查换行、遮挡和主按钮的位置。再拉宽窗口，看看布局和滚动位置能否恢复。',
  interaction: '在本地预览里选一个能撤销的主要操作试一下，看看界面反馈是否跟实际状态一致。再退回初始状态，核对内容有没有丢失。',
  file: '回读刚写好的交付文件，把原要求和成品里的对应内容逐项对上。列出确实缺少或不一致的地方，附上判断依据。',
  image: '先查看已有图片，对照要求检查主体、构图和文字。再放大看容易出错的边缘和小字，指出具体位置，先不用重新生成。',
  recommendation: '按我最在意的目标比较这几个方案，给出首选和最关键的取舍。再说说哪条条件变了，你就会改选另一个。',
  example: '用一个具体例子把刚才的原理从头走一遍。再只改其中一个条件，看看结果会怎么变，解释最容易误解的那一步。',
  plan: '把刚才的思路拆成有先后顺序的步骤，先挑一个成本最低、能验证方向的动作。写清要看到什么结果，才能进入下一步。',
} as const

export type TabCheck = keyof typeof localDrafts

interface CheckFocus {
  /** 仅限原来已支持的固定检查条件。新草稿不能成为自动指令。 */
  condition: string
  detail: string
}

/** 只接收紧跟边界词的短数值。避免把路径、版本号、长标识中的一部分当成阈值。 */
function checkFocus(task: string): CheckFocus | undefined {
  if (/正方形|等宽高|宽高比|方格/.test(task)) return {
    condition: '用宽窗和窄窗各量一次格子的宽高。',
    detail: /日历|日期|热力图/.test(task)
      ? '切换日期后再量一次，看看选中框有没有把格子撑大，行列是否还对齐。'
      : '对照要求检查宽高比和行列间距，再拉回原来的窗口尺寸，看看边缘有没有错位。',
  }
  if (/键盘|快捷键|补全|输入法/.test(task)) return {
    condition: '用键盘实际走一遍，检查输入法选字、取消和撤销会不会误触发操作。',
    detail: /补全/.test(task)
      ? '再分别试试采纳和忽略建议，核对光标位置，确认原草稿没有被覆盖。'
      : '再把焦点移到别的输入框，确认快捷键只作用在当前目标上。',
  }
  if (/分屏|多会话|多窗口/.test(task)) return {
    condition: '同时开两个会话，交替切换焦点，核对草稿、操作和结果是否始终留在原来的会话。',
    detail: '再收起并恢复其中一栏，检查另一栏的输入和阅读位置有没有变化。',
  }
  if (/热力图|日历|跨日|时区/.test(task)) return {
    condition: '用月底、跨年和没有记录的日期各测一次，对照日历与明细的数字。',
    detail: '重点看零点前后的记录有没有算到相邻日期，以及空白日期是否仍能定位。',
  }
  if (/缓存命中|用量|计费|[Tt]oken/.test(task)) return {
    condition: '选一笔能核对的请求，把输入、输出和缓存逐项相加，对照界面汇总。',
    detail: '把缓存读取与写入分开算，再核对总量，看同一笔请求有没有被重复计入。',
  }
  if (/筛选|过滤|阈值|上限|下限|临界值|边界值/.test(task)) {
    const limit = /(?:上限|下限|阈值|临界值|不超过|不少于|不低于)(?:改成|改到|调到|提高到|降低到|设置为|设为|为|是|[:：=])?\s*(-?\d{1,5}(?:\.\d{1,4})?%?)(?![\w.%/\\-])/.exec(task)?.[1]
    const include = /(?:保留|包括|包含|排除|剔除|去掉|过滤掉)(?:这[个条])?(?:边界值|临界值|等号)/.exec(task)
    const specified = include && !/(?:不|别|勿|无需|不要|不用|不能|是否|要不要|要|应该)$/.test(task.slice(0, include.index))
      && !/[？?]|还是|或者/.test(task)
    const rule = specified && (/^(?:保留|包括|包含)/.test(include[0]) ? '保留' : '排除')
    return {
      condition: limit ? '分别用略低于、等于和略高于 ' + limit + ' 的值测试。' : '分别用空结果、恰好等于边界和超出范围的数据验证筛选逻辑。',
      detail: rule ? '列出预期和实际结果，确认恰好等于' + (limit ? ' ' + limit + ' ' : '边界') + '时按要求' + rule + '，相邻两侧的结果也正确。'
        : '列出每种输入的预期和实际结果，特别核对刚好等于边界时应该保留还是排除。',
    }
  }
}

const performanceTask = /提速|加快|加速|变快|更快|太慢|很慢|比较慢|有点慢|卡顿|性能|耗时|延迟|掉帧|响应慢|瓶颈|\b(?:latency|speed up|performance|slow)\b/i
const designTask = /界面|页面|网页|首页|交互|原型|布局|首屏|排版|视觉设计|仪表盘|\b(?:ui|ux|dashboard)\b/i
const writingTask = /文案|初稿|润色|改写|稿子|演讲稿|开场白|宣传语|介绍词|产品介绍|推文|写一(?:篇|封)|(?:写|改|拟).{0,8}文章|\b(?:copywriting|rewrite|draft)\b/i
const compareTask = /比较(?!慢|快|好|差|大|小|长|短|多|少|卡)|对比|怎么选|选哪个|哪[个种]更|优劣|优缺点|取舍|\b(?:compare|versus|vs\.?)\b/i

function performanceDraft(task: string): string {
  if (/补全|建议出现/.test(task)) return '量一下从回复结束到补全出现要等多久，把判断、等待结果和显示分开计时。用相同对话多测几次，对照耗时和建议是否完整。'
  if (/启动|首屏|加载/.test(task)) return '把启动到首屏可用的时间分段量一下，找出等待最久的一步。用同一份数据分别对照首次打开和再次打开的耗时，看看改善在哪。'
  if (/卡顿|掉帧|滚动|拖动/.test(task)) return '用相同内容重复刚才容易卡顿的操作，找出最慢的一帧花在了哪里。再对比改动前后的帧耗时和输入响应，看看尖峰是否还在。'
  return '固定同一组输入和运行环境，分段计时找出最慢的一步。对照改动前后多次运行的耗时中位数，同时核对输出是否一致。'
}

/** 除了明确的数值边界，自动接续只使用程序预先定义的检查条件。 */
export function automaticCondition(key: TabCheck, task: string): string | undefined {
  if (key === 'page' || key === 'source') return checkFocus(task)?.condition
}

export function checkDraft(key: TabCheck, task: string, gapMessage?: string): string {
  if (key === 'page' && gapMessage?.includes('几乎单色')) {
    return '本地页面的截图几乎只有一种颜色，先对照设计确认这是不是预期画面。如果应该有内容，检查加载和绘制入口，再看最新截图。'
  }
  if (key === 'canvas' && gapMessage?.includes('已重载')) {
    return '画布已经重载，先确认有没有保留操作后的截图。只有能安全复现时才重试，在同一标签页对照手势前后的视角和遮挡。'
  }
  if (key === 'file' && gapMessage?.includes('deliverables')) {
    return '把任务里登记的交付项和已经核对的副本对一遍，只检查还没看过的部分。列出缺项或差异，保留已经确认的结果。'
  }
  if (key === 'file' && writingTask.test(task)) {
    return '回读成稿，对照原要求看看开头有没有把重点说清楚。再核对关键事实、数字和结尾的主张，标出缺少依据或前后不一致的句子。'
  }
  if (key === 'source' || key === 'page' || key === 'narrow') {
    if (key !== 'narrow' && performanceTask.test(task) && !/阈值|上限|下限|临界值|边界值/.test(task)) return performanceDraft(task)
    const focus = checkFocus(task)
    if (focus && (key !== 'narrow' || /正方形|等宽高|宽高比|方格/.test(task))) return focus.condition + focus.detail
    if (key === 'narrow') return localDrafts.narrow
    if (designTask.test(task)) return '打开最新的本地页面，对照设计看首屏的标题、正文和主要操作是否一眼能分清。再换成长内容和窄窗口，检查换行和遮挡。'
    if (key === 'source' && /回归|修复|报错|故障|错误|问题|异常/.test(task)) {
      return '用能触发原问题的最小输入复现一次，对照修复前后的实际结果。再只改一个相邻的边界条件，确认正常路径没有受影响。'
    }
    if (key === 'source' && gapMessage?.includes('静态检查')) {
      return '构建或静态检查已有结果，再从实际入口各跑一组正常输入和边界输入。对照预期检查输出，看看哪一步能证明改动生效。'
    }
  }
  return localDrafts[key]
}

interface FollowUp {
  key: 'recommendation' | 'example' | 'plan'
  suggestion: string
}

/** 只把公开问答当成选择草稿的线索，已有明确答复时保持安静。 */
export function conversationDraft(task: string, reply: string): FollowUp | undefined {
  if (/一句话|只要(?:答案|结果|结论|正文)|仅需(?:答案|结果|结论)|不用展开|不必展开|(?:不要|无需|不用)(?:建议|推荐|给建议)|到此为止/.test(task)
    || /^\s*[-+]?\d+(?:\.\d+)?(?:[%％]|\s*\w+)?\s*[。.!！]?\s*$/.test(reply)
    || /^(?:已?完成|已处理|好的?|收到|没问题|不客气|谢谢)[。！!\s]*$|已定稿|最终版|已按要求完成|无需后续|无需进一步/.test(reply)) return
  const options = /(?:方案|选项|路线)\s*[B二2]|第二种|\b(?:option|alternative)\s+[B2]\b/i.test(reply)
  if (options || compareTask.test(task)) {
    if (/推荐|首选|优先(?:选|用|考虑)|建议(?:选|用|采用)|更适合|我会选|我选|就选|更倾向|\b(?:recommend|prefer|best choice)\b/i.test(reply)) return
    if (/成本|预算|价格|费用/.test(task) && /速度|耗时|时间|效率/.test(task)) {
      return { key: 'recommendation', suggestion: '按同样的工作量对照各方案的成本和耗时，缺数据的地方标明假设。给出首选，再说明预算或时间要求变到什么程度会改选。' }
    }
    return { key: 'recommendation', suggestion: localDrafts.recommendation }
  }
  if (/会议纪要|会议记录|讨论纪要|周会|行动项|\bmeeting notes\b/i.test(task)) {
    if (/行动项|待办|负责人|截止时间|截止日期/.test(reply)) return
    return { key: 'plan', suggestion: '从刚才的记录里分出已经敲定的事和还没定的事。把明确约定的行动、负责人和时间列在一起，没提到的地方留空。' }
  }
  if (/周报|月报|项目复盘|工作总结/.test(task)) {
    if (/下周计划|下月计划|后续行动|待解决|改进措施|验收标准/.test(reply)) return
    return { key: 'plan', suggestion: '把已经做过的事和有证据的结果分开写，保留能说明变化的数字。再从还没解决的问题里挑出下一步，写清怎样判断有效。' }
  }
  if (writingTask.test(task)) {
    if (/多少字|字数是多少|总结|摘要|翻译/.test(task) || /两版|两个版本|备选|原句|改写前|改写后|修改说明|修改理由|修改对照|版本\s*[一二AB12]/i.test(reply)) return
    return { key: 'example', suggestion: '挑出草稿里最空泛的一句，用已有事实改得更具体，保留原来的语气。把原句和改写并排放，说明读者能多看懂什么。' }
  }
  if (performanceTask.test(task)) {
    if (/基准测试|分段计时|耗时对比|改动前后|优化前后|中位数|\d\s*(?:ms\b|毫秒|秒)|\bp(?:95|99)\b/i.test(reply)) return
    if (/启动|加载|首屏/.test(task)) {
      return { key: 'plan', suggestion: '把从打开到首屏可用的过程分段，指出哪一步最可能拖慢加载。说清每段从哪里开始计时，怎么区分首次打开和缓存命中的差别。' }
    }
    return { key: 'plan', suggestion: '把提速建议按预计收益和改动成本排个序，挑出最值得先验证的一项。说明要固定哪些输入、计时哪一段，怎样排除缓存和偶然波动。' }
  }
  if (designTask.test(task) && /设计|实现|改版|怎么做|怎么改|优化|调整|原型|布局/.test(task)) {
    if (/验收|交互状态|状态表|窄屏|窄窗|响应式|已实现|已落地|```/.test(reply)) return
    return { key: 'plan', suggestion: '把这个设计拆成可以实现的首屏布局和关键交互，写清点击前后各显示什么。再说明内容变长或窗口变窄时，哪些元素应当换行或收起。' }
  }
  if (/排查|诊断|报错|故障|异常|闪退|崩溃|复现/.test(task)) {
    if (/复现步骤|最小复现|已修复|已解决|已定位|根因是|验证方法/.test(reply)) return
    return { key: 'plan', suggestion: '先挑出最可能的原因，给一个改动最少的复现步骤。写清看到什么现象能支持这个判断，什么结果会让你排除它。' }
  }
  if (/为什么|什么是|原理|解释|如何理解|怎么理解|\b(?:explain|what is)\b/i.test(task)) {
    if (/举例|例如|比如|示例|例子|打个比方|for example|e\.g\./i.test(reply)) return
    return { key: 'example', suggestion: localDrafts.example }
  }
  if (/思路|怎么做|建议|如何开始|想法|实施方案|行动计划|怎么落地/.test(task)
    && !/步骤|第一步|首先|先做|^\s*(?:[-*]|1[.、)])\s*\S/m.test(reply)) return { key: 'plan', suggestion: localDrafts.plan }
}
