/* global document, navigator, localStorage, IntersectionObserver, setTimeout, clearTimeout, setInterval, clearInterval, CospanFlowView */
const CospanBoard = (function () {
  const RUNNING_POLL_MS = 2000;
  const IDLE_POLL_MS = 8000;
  const TICK_MS = 1000;
  const STOP_CONFIRM_MS = 3000;
  const OPEN_WAIT_MS = 300;
  const LANG_STORAGE_KEY = 'cospan-board-lang';
  const KIND_STORAGE_KEY = 'cospan-board-kind';
  const KINDS = ['all', 'flow', 'job'];
  const CAP_STORAGE_KEY = 'cospan-board-cap-open';
  const FV = CospanFlowView;
  let mountId = 0;

  const I18N = {
    zh: {
      capSub: '跨宿主异步编排',
      capHintCopy: '点击任意工具复制指令',
      capHintInsert: '点击任意工具填入下方输入框',
      tasksTitle: '委派任务',
      scopeSession: '本会话',
      scopeAll: '全部',
      scopeLabel: '任务范围',
      otherRepos: '其他仓库',
      emptyRepo: '这个仓库还没有委派任务',
      runningCount: (n) => `${n} 个运行中`,
      totalCount: (n) => `共 ${n} 条`,
      showMore: (n) => `再加载 10 条（剩余 ${n} 条）`,
      showLess: '收起多余',
      emptySessionTitle: '当前会话暂无委派任务',

      emptyWorkspaceTitle: '暂无委派任务',
      emptyWorkspaceSub:
        '通过 cospan 向 agy / codex / claude / dsh / grok 派发任务或运行 flow 工作流时，会实时显示在这里。',
      waitingSessionTitle: '等待打开会话',
      showAllRepos: '查看全部仓库',
      kindLabels: { all: '全部', flow: '流程', job: '任务' },
      filesTouched: (n) => `改动了 ${n} 个文件`,
      kindFilterTip: '按类型筛选',
      emptyKindTitle: (k) => (k === 'flow' ? '这里还没有流程' : '这里还没有任务'),
      emptyPageKind: (k) => (k === 'flow' ? '本页没有流程' : '本页没有任务'),
      emptyKindSub: '可以切换类型查看其他记录。',
      showAllKinds: (n) => `显示全部 (${n})`,
      queryLabel: '提问',
      replyLabel: '回复',
      liveLabel: '实时',
      verdictLabel: '结论',
      expandText: '展开阅读',
      collapseText: '收起',
      copyText: '复制',
      copiedInline: '已复制',
      insertedInline: '已填入',
      loadingDetail: '正在读取记录…',
      noReplyYet: '正在等待目标助手输出…',
      liveWaiting: '等待首个工具调用…',
      continueCopy: '复制续接命令',
      continueInsert: '继续追问 · 填入输入框',
      traceCopy: '复制追踪命令',
      traceInsert: '查看追踪 · 填入输入框',
      cancelBtn: '停止任务',
      cancelingBtn: '正在停止…',
      deleteBtn: '删除',
      deleteConfirm: '确认删除？',
      deletingBtn: '正在删除…',
      deleteTip: '删除这条历史记录',
      deleteConfirmTip: '再点一次，永久删除这条任务及其本地记录',
      deleteFlowConfirmTip: '再点一次，永久删除这个 flow 及所有子任务记录',
      stopFlow: '停止 flow',
      stopConfirm: '确认停止？',
      stopTip: '停止这个 flow',
      stopConfirmTip: '再点一次，停止这个 flow 和它正在跑的子 job',
      readOnly: '只读',
      thisSession: '本会话',
      justNow: '刚刚',
      minsAgo: (m) => `${m} 分钟前`,
      yesterday: '昨天',
      monthDay: (m, d) => `${m}月${d}日`,
      refreshTip: '刷新委派记录',
      langTip: '切换中英文',
      took: (d) => `用时 ${d}`,
      failedSnippet: '执行失败',
      attentionSnippet: '超时可续',
      resultLabel: '结果',
      flowFailed: '执行失败',
      flowStopped: '已停止',
      taskText: '任务原文',
      viewJob: (label) => `看${label}`,
      othersRunning: (n) => `另有 ${n} 个在跑`,
      justEnded: (n) => `${n} 个刚结束`,
      needAction: (n) => `${n} 个需要处理`,
      sameSession: '同一会话',
      spawnedJobs: '派出的 job',
      runsOf: (label) => `${label} 的每一次运行`,
      detailOf: (label) => `${label} 的详情`,
      stagesOf: (name) => `${name} 的阶段`,
      failedTag: '失败',
    },
    en: {
      capSub: 'Cross-harness delegation',
      capHintCopy: 'Click any target to copy its command',
      capHintInsert: 'Click any target to insert into input',
      tasksTitle: 'Tasks',
      scopeSession: 'Session',
      scopeAll: 'All',
      scopeLabel: 'Task scope',
      otherRepos: 'Other repos',
      emptyRepo: 'No tasks in this repo yet',
      runningCount: (n) => `${n} running`,
      totalCount: (n) => `${n} total`,
      showMore: (n) => `Show 10 more (${n} remaining)`,
      showLess: 'Show less',
      emptySessionTitle: 'No tasks in this session',

      emptyWorkspaceTitle: 'No delegated tasks yet',
      emptyWorkspaceSub:
        'Tasks dispatched via cospan to agy, codex, claude, dsh, grok, or flow workflows appear here.',
      waitingSessionTitle: 'Waiting for active session',
      showAllRepos: 'Show all repos',
      kindLabels: { all: 'All', flow: 'Flows', job: 'Jobs' },
      filesTouched: (n) => `Touched ${n} file${n === 1 ? '' : 's'}`,
      kindFilterTip: 'Filter by type',
      emptyKindTitle: (k) => (k === 'flow' ? 'No flows here yet' : 'No jobs here yet'),
      emptyPageKind: (k) => (k === 'flow' ? 'No flows on this page' : 'No jobs on this page'),
      emptyKindSub: 'Choose another type to see more tasks.',
      showAllKinds: (n) => `Show all (${n})`,
      queryLabel: 'Query',
      replyLabel: 'Reply',
      liveLabel: 'Live',
      verdictLabel: 'Verdict',
      expandText: 'Expand',
      collapseText: 'Collapse',
      copyText: 'Copy',
      copiedInline: 'Copied',
      insertedInline: 'Inserted',
      loadingDetail: 'Loading record…',
      noReplyYet: 'Waiting for target output…',
      liveWaiting: 'Waiting for first tool call…',
      continueCopy: 'Copy continue',
      continueInsert: 'Continue in input',
      traceCopy: 'Copy trace',
      traceInsert: 'Inspect trace',
      cancelBtn: 'Cancel',
      cancelingBtn: 'Canceling…',
      deleteBtn: 'Delete',
      deleteConfirm: 'Confirm?',
      deletingBtn: 'Deleting…',
      deleteTip: 'Delete this history record',
      deleteConfirmTip: 'Click again to permanently delete this job record',
      deleteFlowConfirmTip: 'Click again to permanently delete this flow and its child jobs',
      stopFlow: 'Stop flow',
      stopConfirm: 'Confirm stop?',
      stopTip: 'Stop this flow',
      stopConfirmTip: 'Click again to stop this flow and its running child jobs',
      readOnly: 'read-only',
      thisSession: 'this session',
      justNow: 'Just now',
      minsAgo: (m) => `${m}m ago`,
      yesterday: 'Yesterday',
      monthDay: (m, d) =>
        `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${d}`,
      refreshTip: 'Refresh tasks',
      langTip: 'Switch language',
      took: (d) => `took ${d}`,
      failedSnippet: 'Failed',
      attentionSnippet: 'Timed out',
      resultLabel: 'Result',
      flowFailed: 'Failed',
      flowStopped: 'Stopped',
      taskText: 'Task',
      viewJob: (label) => `Open ${label}`,
      othersRunning: (n) => `${n} other${n === 1 ? '' : 's'} running`,
      justEnded: (n) => `${n} just ended`,
      needAction: (n) => `${n} need${n === 1 ? 's' : ''} attention`,
      sameSession: 'Same session',
      spawnedJobs: 'Spawned jobs',
      runsOf: (label) => `Runs of ${label}`,
      detailOf: (label) => `${label} details`,
      stagesOf: (name) => `${name} stages`,
      failedTag: 'failed',
    },
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function svgNode(markup) {
    const wrap = document.createElement('span');
    wrap.innerHTML = markup;
    return wrap.firstChild;
  }

  function setText(node, text) {
    const next = String(text ?? '');
    if (node.textContent !== next) node.textContent = next;
  }

  function setClass(node, cls) {
    if (node.className !== cls) node.className = cls;
  }

  const PIXEL_COSPAN_SVG =
    '<svg width="17" height="17" viewBox="0 0 20 20" fill="none" shape-rendering="crispEdges" aria-hidden="true">' +
    '<g fill="#3B35B5"><rect x="3" y="1" width="14" height="1"/><rect x="2" y="2" width="16" height="1"/>' +
    '<rect x="0" y="3" width="20" height="4"/><rect x="5" y="7" width="10" height="1"/>' +
    '<rect x="7" y="8" width="6" height="1"/><rect x="8" y="9" width="4" height="1"/>' +
    '<rect x="9" y="10" width="2" height="1"/><rect x="0" y="13" width="2" height="1"/>' +
    '<rect x="18" y="13" width="2" height="1"/><rect x="0" y="14" width="4" height="1"/>' +
    '<rect x="16" y="14" width="4" height="1"/><rect x="0" y="15" width="5" height="1"/>' +
    '<rect x="15" y="15" width="5" height="1"/><rect x="0" y="16" width="6" height="1"/>' +
    '<rect x="14" y="16" width="6" height="1"/><rect x="1" y="17" width="5" height="1"/>' +
    '<rect x="14" y="17" width="5" height="1"/><rect x="2" y="18" width="5" height="1"/>' +
    '<rect x="13" y="18" width="5" height="1"/><rect x="3" y="19" width="4" height="1"/>' +
    '<rect x="13" y="19" width="4" height="1"/></g>' +
    '<g fill="#4C46CC"><rect x="3" y="0" width="14" height="1"/><rect x="2" y="1" width="1" height="1"/>' +
    '<rect x="17" y="1" width="1" height="1"/><rect x="1" y="2" width="1" height="1"/>' +
    '<rect x="18" y="2" width="1" height="1"/></g>' +
    '<g fill="#00C48C"><rect x="0" y="7" width="5" height="1"/><rect x="0" y="8" width="7" height="1"/>' +
    '<rect x="0" y="9" width="8" height="1"/><rect x="0" y="10" width="9" height="1"/>' +
    '<rect x="0" y="11" width="10" height="1"/><rect x="0" y="12" width="9" height="1"/>' +
    '<rect x="2" y="13" width="6" height="1"/><rect x="4" y="14" width="4" height="1"/>' +
    '<rect x="5" y="15" width="3" height="1"/><rect x="6" y="16" width="1" height="2"/></g>' +
    '<g fill="#00B4FF"><rect x="15" y="7" width="5" height="1"/><rect x="13" y="8" width="7" height="1"/>' +
    '<rect x="12" y="9" width="8" height="1"/><rect x="11" y="10" width="9" height="1"/>' +
    '<rect x="10" y="11" width="10" height="1"/><rect x="11" y="12" width="9" height="1"/>' +
    '<rect x="12" y="13" width="6" height="1"/><rect x="12" y="14" width="4" height="1"/>' +
    '<rect x="12" y="15" width="3" height="1"/><rect x="13" y="16" width="1" height="2"/></g>' +
    '<g fill="#FFE03D"><rect x="9" y="12" width="2" height="1"/><rect x="8" y="13" width="4" height="3"/>' +
    '<rect x="7" y="16" width="6" height="4"/></g></svg>';

  const TARGET_PIXEL_SVGS = {
    agy:
      '<svg width="16" height="16" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">' +
      '<g fill="#3D85FC"><rect x="9" y="8" width="1" height="1"/><rect x="10" y="9" width="1" height="1"/>' +
      '<rect x="10" y="10" width="2" height="1"/><rect x="11" y="11" width="2" height="1"/>' +
      '<rect x="12" y="12" width="2" height="1"/></g>' +
      '<g fill="#64B6F5"><rect x="6" y="8" width="1" height="1"/><rect x="4" y="10" width="2" height="1"/>' +
      '<rect x="4" y="11" width="1" height="1"/><rect x="2" y="12" width="2" height="1"/></g>' +
      '<g fill="#85C64E"><rect x="5" y="4" width="1" height="1"/><rect x="5" y="5" width="2" height="1"/>' +
      '<rect x="4" y="6" width="2" height="1"/><rect x="4" y="7" width="1" height="1"/><rect x="4" y="8" width="1" height="1"/></g>' +
      '<g fill="#F6912E"><rect x="7" y="2" width="2" height="1"/><rect x="7" y="3" width="2" height="1"/>' +
      '<rect x="7" y="4" width="2" height="1"/><rect x="8" y="5" width="1" height="1"/></g>' +
      '<g fill="#955FA5"><rect x="9" y="6" width="3" height="1"/><rect x="11" y="7" width="1" height="1"/>' +
      '<rect x="11" y="8" width="1" height="1"/></g>' +
      '<g fill="#EF5441"><rect x="9" y="3" width="1" height="1"/><rect x="9" y="4" width="2" height="1"/>' +
      '<rect x="9" y="5" width="2" height="1"/></g>' +
      '<g fill="#6C73D8"><rect x="9" y="7" width="2" height="1"/><rect x="10" y="8" width="1" height="1"/>' +
      '<rect x="11" y="9" width="1" height="1"/><rect x="12" y="10" width="1" height="1"/></g>' +
      '<g fill="#D9B031"><rect x="6" y="3" width="1" height="1"/><rect x="6" y="4" width="1" height="1"/>' +
      '<rect x="7" y="5" width="1" height="1"/></g>' +
      '<g fill="#43AEAA"><rect x="6" y="6" width="1" height="1"/><rect x="5" y="7" width="2" height="1"/>' +
      '<rect x="5" y="8" width="1" height="1"/><rect x="4" y="9" width="2" height="1"/>' +
      '<rect x="3" y="10" width="1" height="1"/><rect x="3" y="11" width="1" height="1"/></g></svg>',
    codex:
      '<svg width="16" height="16" viewBox="0 0 20 20" shape-rendering="crispEdges" aria-hidden="true">' +
      '<g fill="#B1A7FF"><rect x="6" y="1" width="4" height="1"/><rect x="5" y="2" width="6" height="1"/>' +
      '<rect x="5" y="3" width="10" height="1"/></g>' +
      '<g fill="#8FA2FF"><rect x="4" y="4" width="12" height="1"/><rect x="2" y="5" width="15" height="1"/>' +
      '<rect x="1" y="6" width="16" height="1"/><rect x="1" y="7" width="16" height="1"/></g>' +
      '<g fill="#6E89FF"><rect x="1" y="8" width="5" height="1"/><rect x="8" y="8" width="9" height="1"/>' +
      '<rect x="1" y="9" width="6" height="1"/><rect x="9" y="9" width="9" height="1"/>' +
      '<rect x="2" y="10" width="6" height="1"/><rect x="10" y="10" width="9" height="1"/>' +
      '<rect x="3" y="11" width="4" height="1"/><rect x="9" y="11" width="10" height="1"/></g>' +
      '<g fill="#5064FF"><rect x="3" y="12" width="3" height="1"/><rect x="8" y="12" width="3" height="1"/>' +
      '<rect x="15" y="12" width="4" height="1"/><rect x="3" y="13" width="16" height="1"/>' +
      '<rect x="3" y="14" width="15" height="1"/><rect x="4" y="15" width="12" height="1"/></g>' +
      '<g fill="#3941FF"><rect x="5" y="16" width="10" height="1"/><rect x="9" y="17" width="6" height="1"/>' +
      '<rect x="10" y="18" width="4" height="1"/></g>' +
      '<g fill="#FFFFFF"><rect x="6" y="8" width="2" height="1"/><rect x="7" y="9" width="2" height="1"/>' +
      '<rect x="8" y="10" width="2" height="1"/><rect x="7" y="11" width="2" height="1"/>' +
      '<rect x="6" y="12" width="2" height="1"/><rect x="11" y="12" width="4" height="1"/></g></svg>',
    claude:
      '<svg width="16" height="16" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">' +
      '<g fill="#D97757"><rect x="2" y="3" width="12" height="1"/><rect x="2" y="4" width="12" height="1"/>' +
      '<rect x="2" y="5" width="2" height="1"/><rect x="5" y="5" width="6" height="1"/>' +
      '<rect x="12" y="5" width="2" height="1"/><rect x="2" y="6" width="2" height="1"/>' +
      '<rect x="5" y="6" width="6" height="1"/><rect x="12" y="6" width="2" height="1"/>' +
      '<rect x="0" y="7" width="16" height="1"/><rect x="0" y="8" width="16" height="1"/>' +
      '<rect x="2" y="9" width="12" height="1"/><rect x="2" y="10" width="12" height="1"/>' +
      '<rect x="3" y="11" width="1" height="1"/><rect x="5" y="11" width="1" height="1"/>' +
      '<rect x="10" y="11" width="1" height="1"/><rect x="12" y="11" width="1" height="1"/>' +
      '<rect x="3" y="12" width="1" height="1"/><rect x="5" y="12" width="1" height="1"/>' +
      '<rect x="10" y="12" width="1" height="1"/><rect x="12" y="12" width="1" height="1"/></g></svg>',
    dsh:
      '<svg width="17" height="15" viewBox="0 0 22 20" shape-rendering="crispEdges" aria-hidden="true">' +
      '<g fill="#5B6E8C"><rect x="10" y="2" width="2" height="1"/><rect x="15" y="2" width="1" height="1"/>' +
      '<rect x="4" y="3" width="7" height="1"/><rect x="15" y="3" width="2" height="1"/>' +
      '<rect x="20" y="3" width="2" height="1"/><rect x="2" y="4" width="5" height="1"/>' +
      '<rect x="15" y="4" width="1" height="1"/><rect x="19" y="4" width="2" height="1"/>' +
      '<rect x="1" y="5" width="3" height="1"/><rect x="1" y="6" width="2" height="1"/></g>' +
      '<g fill="#4285F4"><rect x="7" y="4" width="5" height="1"/><rect x="16" y="4" width="2" height="1"/>' +
      '<rect x="21" y="4" width="1" height="1"/><rect x="4" y="5" width="9" height="1"/>' +
      '<rect x="16" y="5" width="5" height="1"/><rect x="3" y="6" width="11" height="1"/>' +
      '<rect x="16" y="6" width="4" height="1"/><rect x="0" y="7" width="15" height="1"/>' +
      '<rect x="16" y="7" width="3" height="1"/><rect x="0" y="8" width="2" height="1"/>' +
      '<rect x="5" y="8" width="7" height="1"/><rect x="14" y="8" width="4" height="1"/>' +
      '<rect x="0" y="9" width="2" height="1"/><rect x="7" y="9" width="6" height="1"/>' +
      '<rect x="15" y="9" width="3" height="1"/><rect x="0" y="10" width="2" height="1"/>' +
      '<rect x="8" y="10" width="3" height="1"/><rect x="12" y="10" width="2" height="1"/>' +
      '<rect x="15" y="10" width="3" height="1"/><rect x="9" y="11" width="5" height="1"/>' +
      '<rect x="10" y="12" width="3" height="1"/></g>' +
      '<g fill="#2554A8"><rect x="0" y="11" width="2" height="1"/><rect x="14" y="11" width="3" height="1"/>' +
      '<rect x="1" y="12" width="2" height="1"/><rect x="13" y="12" width="3" height="1"/>' +
      '<rect x="1" y="13" width="2" height="1"/><rect x="11" y="13" width="4" height="1"/>' +
      '<rect x="2" y="14" width="2" height="1"/><rect x="7" y="14" width="2" height="1"/>' +
      '<rect x="12" y="14" width="4" height="1"/><rect x="3" y="15" width="14" height="1"/>' +
      '<rect x="4" y="16" width="9" height="1"/><rect x="6" y="17" width="6" height="1"/></g>' +
      '<g fill="#FFFFFF"><rect x="2" y="8" width="3" height="1"/><rect x="12" y="8" width="2" height="1"/>' +
      '<rect x="2" y="9" width="5" height="1"/><rect x="13" y="9" width="2" height="1"/>' +
      '<rect x="2" y="10" width="6" height="1"/><rect x="11" y="10" width="1" height="1"/>' +
      '<rect x="14" y="10" width="1" height="1"/><rect x="2" y="11" width="7" height="1"/>' +
      '<rect x="3" y="12" width="7" height="1"/><rect x="3" y="13" width="8" height="1"/>' +
      '<rect x="4" y="14" width="3" height="1"/><rect x="9" y="14" width="3" height="1"/></g></svg>',
    grok:
      '<svg width="16" height="16" viewBox="0 0 20 20" shape-rendering="crispEdges" aria-hidden="true">' +
      '<g fill="#475569"><rect x="4" y="0" width="12" height="1"/><rect x="2" y="1" width="2" height="1"/>' +
      '<rect x="16" y="1" width="2" height="1"/><rect x="1" y="2" width="1" height="2"/>' +
      '<rect x="18" y="2" width="1" height="2"/><rect x="0" y="4" width="1" height="6"/>' +
      '<rect x="19" y="4" width="1" height="6"/></g>' +
      '<g fill="#334155"><rect x="4" y="1" width="12" height="1"/><rect x="0" y="10" width="1" height="6"/>' +
      '<rect x="19" y="10" width="1" height="6"/><rect x="1" y="16" width="1" height="2"/>' +
      '<rect x="18" y="16" width="1" height="2"/><rect x="2" y="18" width="2" height="1"/>' +
      '<rect x="16" y="18" width="2" height="1"/><rect x="4" y="19" width="12" height="1"/></g>' +
      '<g fill="#1E293B"><rect x="2" y="2" width="16" height="1"/><rect x="2" y="3" width="14" height="1"/>' +
      '<rect x="17" y="3" width="1" height="1"/><rect x="1" y="4" width="7" height="1"/>' +
      '<rect x="13" y="4" width="2" height="1"/><rect x="17" y="4" width="2" height="1"/>' +
      '<rect x="1" y="5" width="5" height="1"/><rect x="12" y="5" width="2" height="1"/>' +
      '<rect x="16" y="5" width="3" height="1"/><rect x="1" y="6" width="4" height="2"/>' +
      '<rect x="8" y="6" width="5" height="1"/><rect x="7" y="7" width="5" height="1"/>' +
      '<rect x="15" y="6" width="4" height="2"/><rect x="1" y="8" width="3" height="2"/>' +
      '<rect x="6" y="8" width="5" height="1"/><rect x="13" y="8" width="1" height="1"/>' +
      '<rect x="6" y="9" width="4" height="1"/><rect x="12" y="9" width="2" height="1"/>' +
      '<rect x="16" y="8" width="3" height="2"/></g>' +
      '<g fill="#0F172A"><rect x="1" y="10" width="3" height="2"/><rect x="6" y="10" width="3" height="1"/>' +
      '<rect x="11" y="10" width="3" height="1"/><rect x="6" y="11" width="8" height="1"/>' +
      '<rect x="16" y="10" width="3" height="2"/><rect x="1" y="12" width="4" height="2"/>' +
      '<rect x="7" y="12" width="6" height="1"/><rect x="7" y="13" width="5" height="1"/>' +
      '<rect x="15" y="12" width="4" height="2"/><rect x="1" y="14" width="3" height="1"/>' +
      '<rect x="6" y="14" width="2" height="1"/><rect x="14" y="14" width="5" height="1"/>' +
      '<rect x="1" y="15" width="2" height="1"/><rect x="5" y="15" width="2" height="1"/>' +
      '<rect x="12" y="15" width="7" height="1"/><rect x="2" y="16" width="1" height="1"/>' +
      '<rect x="4" y="16" width="14" height="1"/><rect x="2" y="17" width="16" height="1"/>' +
      '<rect x="4" y="18" width="12" height="1"/></g>' +
      '<g fill="#CBD5E1"><rect x="12" y="4" width="1" height="1"/><rect x="9" y="10" width="1" height="1"/>' +
      '<rect x="7" y="15" width="1" height="1"/></g>' +
      '<g fill="#FFFFFF"><rect x="16" y="3" width="1" height="1"/><rect x="8" y="4" width="4" height="1"/>' +
      '<rect x="15" y="4" width="2" height="1"/><rect x="6" y="5" width="6" height="1"/>' +
      '<rect x="14" y="5" width="2" height="1"/><rect x="5" y="6" width="3" height="1"/>' +
      '<rect x="13" y="6" width="2" height="1"/><rect x="5" y="7" width="2" height="1"/>' +
      '<rect x="12" y="7" width="3" height="1"/><rect x="4" y="8" width="2" height="4"/>' +
      '<rect x="11" y="8" width="2" height="1"/><rect x="10" y="9" width="2" height="1"/>' +
      '<rect x="10" y="10" width="1" height="1"/><rect x="14" y="8" width="2" height="4"/>' +
      '<rect x="5" y="12" width="2" height="2"/><rect x="13" y="12" width="2" height="1"/>' +
      '<rect x="12" y="13" width="3" height="1"/><rect x="4" y="14" width="2" height="1"/>' +
      '<rect x="8" y="14" width="6" height="1"/><rect x="3" y="15" width="2" height="1"/>' +
      '<rect x="8" y="15" width="4" height="1"/><rect x="3" y="16" width="1" height="1"/></g></svg>',
    flow:
      '<svg width="16" height="16" viewBox="0 0 20 20" shape-rendering="crispEdges" aria-hidden="true">' +
      '<g fill="#3B35B5"><rect x="3" y="1" width="14" height="1"/><rect x="2" y="2" width="16" height="1"/>' +
      '<rect x="0" y="3" width="20" height="14"/><rect x="1" y="17" width="18" height="1"/>' +
      '<rect x="2" y="18" width="16" height="1"/><rect x="3" y="19" width="14" height="1"/></g>' +
      '<g fill="#4C46CC"><rect x="3" y="0" width="14" height="1"/><rect x="2" y="1" width="1" height="1"/>' +
      '<rect x="17" y="1" width="1" height="1"/><rect x="1" y="2" width="1" height="1"/>' +
      '<rect x="18" y="2" width="1" height="1"/></g>' +
      '<g fill="#9DB0FF"><rect x="4" y="8" width="1" height="1"/><rect x="5" y="7" width="1" height="1"/>' +
      '<rect x="4" y="11" width="1" height="1"/><rect x="5" y="12" width="1" height="1"/>' +
      '<rect x="9" y="4" width="1" height="1"/><rect x="10" y="3" width="1" height="1"/>' +
      '<rect x="9" y="15" width="1" height="1"/><rect x="10" y="16" width="1" height="1"/>' +
      '<rect x="9" y="7" width="1" height="1"/><rect x="10" y="8" width="1" height="1"/>' +
      '<rect x="9" y="12" width="1" height="1"/><rect x="10" y="11" width="1" height="1"/>' +
      '<rect x="14" y="5" width="1" height="2"/><rect x="15" y="7" width="1" height="1"/>' +
      '<rect x="14" y="9" width="2" height="1"/><rect x="14" y="13" width="1" height="2"/>' +
      '<rect x="15" y="12" width="1" height="1"/></g>' +
      '<rect x="1" y="9" width="3" height="2" fill="#FFFFFF"/>' +
      '<rect x="6" y="5" width="3" height="3" fill="#00C48C"/>' +
      '<rect x="6" y="12" width="3" height="3" fill="#00B4FF"/>' +
      '<rect x="11" y="2" width="3" height="3" fill="#00C48C"/>' +
      '<rect x="11" y="9" width="3" height="2" fill="#FFFFFF"/>' +
      '<rect x="11" y="15" width="3" height="3" fill="#00B4FF"/>' +
      '<rect x="16" y="8" width="3" height="4" fill="#FFE03D"/></svg>',
  };

  // Pixel art only answers "who": rendered at its native grid, 1 art pixel = 1 CSS pixel.
  function pixelIconMarkup(target) {
    const raw =
      target === 'cospan' ? PIXEL_COSPAN_SVG : TARGET_PIXEL_SVGS[target] || TARGET_PIXEL_SVGS.agy;
    const vb = /viewBox="0 0 (\d+) (\d+)"/u.exec(raw);
    if (!vb) return raw;
    return raw.replace(/width="[\d.]+" height="[\d.]+"/u, `width="${vb[1]}" height="${vb[2]}"`);
  }

  // One thin-line icon set (16px grid, 1.5px stroke, currentColor). Pixel art stays reserved
  // for the brand logo and the target identity icons.
  const ICON = {
    clock: '<circle cx="8" cy="8" r="5.75"/><path d="M8 4.75V8h3"/>',
    branch:
      '<circle cx="4.5" cy="3.75" r="1.5"/><circle cx="4.5" cy="12.25" r="1.5"/><circle cx="11.5" cy="3.75" r="1.5"/><path d="M4.5 5.25v5.5m7-5.5c0 3.5-7 2-7 5.5"/>',
    files:
      '<path d="M4.25 2.25h5l3.5 3.5v6.75c0 .75-.5 1.25-1.25 1.25H4.25C3.5 13.75 3 13.25 3 12.5v-9c0-.75.5-1.25 1.25-1.25Zm5 0v3.5h3.5M5.5 8.25h4.75m-4.75 2.5h3.75"/>',
    check: '<path d="m3 8.25 3.25 3.25L13 4.75"/>',
    'chevron-right': '<path d="M6.25 4.5 9.75 8l-3.5 3.5"/>',
    'arrow-left': '<path d="M13.25 8H2.75M7 3.75 2.75 8 7 12.25"/>',
    refresh: '<path d="M13.75 8A5.75 5.75 0 1 1 8 2.25c1.75 0 3.5.75 4.75 2.5m0-2.5v2.5h-2.5"/>',
    list: '<path d="M6.25 4h7m-7 4h7m-7 4h7"/><circle cx="3" cy="4" r=".75" fill="currentColor" stroke="none"/><circle cx="3" cy="8" r=".75" fill="currentColor" stroke="none"/><circle cx="3" cy="12" r=".75" fill="currentColor" stroke="none"/>',
    message:
      '<path d="M4.25 2.75h7.5a2 2 0 0 1 2 2v4.5a2 2 0 0 1-2 2H7l-2.75 2.5v-2.5a2 2 0 0 1-2-2v-4.5a2 2 0 0 1 2-2Z"/>',
    reply:
      '<path d="M5 3.25c-1.25.5-1.75 1.5-1.75 2.75m5-2.75C7 3.75 6.5 4.75 6.5 6m3.25 0h3.5m-10 3.25h10m-10 3.25h7.5"/>',
    continue: '<path d="M3.5 3.25v4.5a2 2 0 0 0 2 2h7.25m-3.5-3.5 3.5 3.5-3.5 3.5"/>',
    trash:
      '<path d="M2.75 4.5h10.5M6 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5m1.75 0-.5 8.25a1.5 1.5 0 0 1-1.5 1.5h-4.5a1.5 1.5 0 0 1-1.5-1.5l-.5-8.25"/>',
    stop: '<rect x="4.25" y="4.25" width="7.5" height="7.5" rx="1.75" fill="currentColor" stroke="none"/>',
    'status-done': '<circle cx="8" cy="8" r="5.75"/><path d="m5 8.25 2 2 4-4"/>',
    'status-error': '<circle cx="8" cy="8" r="5.75"/><path d="m5.75 5.75 4.5 4.5m0-4.5-4.5 4.5"/>',
    'status-blocked':
      '<circle cx="8" cy="8" r="5.75"/><path d="M8 5.25v3"/><circle cx="8" cy="10.75" r=".75" fill="currentColor" stroke="none"/>',
    'status-canceled': '<circle cx="8" cy="8" r="5.75"/><path d="M5.25 8h5.5"/>',
    'status-pending': '<circle cx="8" cy="8" r="5.75"/>',
    'status-running': '<path d="M13.75 8A5.75 5.75 0 1 1 8 2.25"/>',
  };

  function iconSvg(name, size = 16, cls = '') {
    const klass = cls ? ` class="${cls}"` : '';
    return (
      `<svg${klass} width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" ` +
      'stroke="currentColor" stroke-width="1.5" stroke-linecap="round" ' +
      `stroke-linejoin="round" aria-hidden="true">${ICON[name] || ''}</svg>`
    );
  }

  const VEC = {
    chevron: iconSvg('chevron-right', 13),
    back: iconSvg('arrow-left', 15),
    tasks: iconSvg('list', 15),
    refresh: iconSvg('refresh', 14),
    branch: iconSvg('branch', 12),
    query: iconSvg('message', 13),
    reply: iconSvg('reply', 13),
    cont: iconSvg('continue', 13),
    files: iconSvg('files', 13),
    clock: iconSvg('clock', 12),
    trash: iconSvg('trash', 13),
    stop: iconSvg('stop', 12),
  };

  const CHECK_INLINE_SVG = iconSvg('check', 12);

  function statusKey(status) {
    const s = String(status || 'done').toLowerCase();
    if (s === 'running' || s === 'queued') return 'running';
    if (s === 'error' || s === 'crashed') return 'error';
    if (s === 'canceled' || s === 'cancelled') return 'canceled';
    if (s === 'attention' || s === 'blocked') return 'attention';
    return 'done';
  }

  // The only motion on the board is the running spinner (disabled by prefers-reduced-motion).
  const STATUS_ICON = {
    done: 'status-done',
    error: 'status-error',
    attention: 'status-blocked',
    canceled: 'status-canceled',
  };

  function statusMarkup(status, size = 14) {
    const key = statusKey(status);
    const open =
      `<svg class="cospan-st" data-st="${key}" width="${size}" height="${size}" ` +
      'viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
    if (key === 'running') {
      return (
        `${open}<circle cx="8" cy="8" r="5.75" stroke-opacity="0.22"/>` +
        `<g class="cospan-spinner">${ICON['status-running']}</g></svg>`
      );
    }
    return `${open}${ICON[STATUS_ICON[key]]}</svg>`;
  }

  // Stage glyphs on the spine: the same rings, never animated (the job row carries the spinner).
  const STAGE_ICON = {
    done: 'status-done',
    running: 'status-pending',
    blocked: 'status-blocked',
    error: 'status-error',
    canceled: 'status-canceled',
    skipped: 'status-canceled',
    predicted: 'status-pending',
  };

  function stageGlyphMarkup(state) {
    const name = STAGE_ICON[state] || 'status-pending';
    const dot = state === 'running' ? '<circle cx="8" cy="8" r="2.25" fill="currentColor"/>' : '';
    return (
      `<svg class="cospan-stage-glyph" data-st="${state}" width="16" height="16" ` +
      'viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" ' +
      `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}${dot}</svg>`
    );
  }

  function readSavedLang() {
    try {
      const saved = localStorage.getItem(LANG_STORAGE_KEY);
      if (saved === 'zh' || saved === 'en') return saved;
    } catch {
      /* ignore */
    }
    if (typeof navigator !== 'undefined' && /^zh/i.test(navigator.language || '')) return 'zh';
    return 'en';
  }

  function readSavedKind() {
    try {
      const saved = localStorage.getItem(KIND_STORAGE_KEY);
      if (KINDS.includes(saved)) return saved;
    } catch {
      /* ignore */
    }
    return 'all';
  }

  const kindOf = (job) => (job.target === 'flow' ? 'flow' : 'job');

  function readSavedCapOpen() {
    try {
      const saved = localStorage.getItem(CAP_STORAGE_KEY);
      if (saved === 'true') return true;
      if (saved === 'false') return false;
    } catch {
      /* ignore */
    }
    return false;
  }

  function formatClockDuration(ms) {
    const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${String(rem).padStart(2, '0')}`;
  }

  // Compact on purpose: the list's right column must stay narrow. The full stamp is the tooltip.
  function formatTimeTag(isoStr, t) {
    if (!isoStr) return '';
    const ms = Date.parse(isoStr);
    if (!Number.isFinite(ms)) return '';
    const now = new Date();
    const d = new Date(ms);
    const diffSec = Math.floor((now.getTime() - ms) / 1000);
    if (diffSec >= 0 && diffSec < 60) return t.justNow;
    if (diffSec >= 60 && diffSec < 3600) return t.minsAgo(Math.floor(diffSec / 60));
    const dayStart = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((dayStart(now) - dayStart(d)) / 86400000);
    if (days === 0) return fullStamp(isoStr).slice(11);
    if (days === 1) return t.yesterday;
    if (d.getFullYear() === now.getFullYear()) return t.monthDay(d.getMonth() + 1, d.getDate());
    return fullStamp(isoStr).slice(0, 10);
  }

  function fullStamp(isoStr) {
    const d = new Date(Date.parse(isoStr));
    if (!Number.isFinite(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    return `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function shortModelLabel(model, effort) {
    const base = String(model || '').trim();
    if (!base) return effort ? `default · ${effort}` : 'default';
    const compact = base
      .replace(/^gemini-/, '')
      .replace(/^deepseek-/, '')
      .replace(/^claude-/, '')
      .replace(/^gpt-/, '')
      .replace(/^grok-/, '');
    if (effort && !compact.endsWith(`-${effort}`)) return `${compact} · ${effort}`;
    return compact;
  }

  function formatActivityItem(act) {
    if (!act) return '';
    if (typeof act === 'string') return act.trim();
    const tool = String(act.tool || act.kind || act.label || 'step').trim();
    let detail = '';
    const rawPreview = act.input_preview || act.detail || '';
    if (typeof rawPreview === 'string' && rawPreview.trim()) {
      const trimmed = rawPreview.trim();
      if (trimmed.startsWith('{')) {
        try {
          const parsed = JSON.parse(trimmed);
          const candidate =
            parsed.Path ||
            parsed.path ||
            parsed.file_path ||
            parsed.filePath ||
            parsed.target_file ||
            parsed.CommandLine ||
            parsed.command ||
            parsed.query ||
            '';
          if (typeof candidate === 'string' && candidate.trim()) {
            const parts = candidate.trim().split(/[/\\]/);
            detail = parts[parts.length - 1] || candidate.trim();
          }
        } catch {
          /* ignore */
        }
      }
      if (!detail) detail = trimmed.slice(0, 36);
    }
    return detail ? `${tool}: ${detail.slice(0, 36)}` : tool;
  }

  function collapseActivities(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const act of list) {
      const label = formatActivityItem(act);
      if (!label) continue;
      const prev = out[out.length - 1];
      if (prev && prev.label === label) prev.count += 1;
      else out.push({ label, count: 1 });
    }
    return out.reverse();
  }

  function appendInlineRichNodes(parent, line) {
    const parts = String(line).split(/(`[^`]+`|\*\*[^*]+\*\*)/gu);
    for (const part of parts) {
      if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
        parent.appendChild(el('code', 'cospan-md-code-inline', part.slice(1, -1)));
      } else if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        parent.appendChild(el('strong', '', part.slice(2, -2)));
      } else if (part) {
        parent.appendChild(document.createTextNode(part));
      }
    }
  }

  function renderFormattedMarkdown(rawText) {
    const text = String(rawText || '').trim();
    const root = el('div', 'cospan-md');
    if (!text) return root;
    const lines = text.split(/\r?\n/u);
    let listEl = null;
    let inCode = false;
    let codeLines = [];

    const flushList = () => {
      if (listEl) {
        root.appendChild(listEl);
        listEl = null;
      }
    };

    for (const line of lines) {
      if (line.trim().startsWith('```')) {
        flushList();
        if (inCode) {
          root.appendChild(el('pre', 'cospan-md-pre', codeLines.join('\n')));
          codeLines = [];
          inCode = false;
        } else {
          inCode = true;
        }
        continue;
      }
      if (inCode) {
        codeLines.push(line);
        continue;
      }
      const trimmed = line.trim();
      if (!trimmed) {
        flushList();
        continue;
      }
      const hMatch = /^(#{1,4})\s+(.+)$/u.exec(trimmed);
      if (hMatch) {
        flushList();
        const hEl = el('div', 'cospan-md-h');
        appendInlineRichNodes(hEl, hMatch[2]);
        root.appendChild(hEl);
        continue;
      }
      const bMatch = /^([-*]|\d+\.)\s+(.+)$/u.exec(trimmed);
      if (bMatch) {
        const tag = /\d/u.test(bMatch[1]) ? 'ol' : 'ul';
        if (listEl && String(listEl.tagName).toLowerCase() !== tag) flushList();
        if (!listEl) {
          listEl = el(tag, 'cospan-md-list');
          if (tag === 'ol') listEl.start = parseInt(bMatch[1], 10);
        }
        const li = el('li');
        appendInlineRichNodes(li, bMatch[2]);
        listEl.appendChild(li);
        continue;
      }
      flushList();
      const pEl = el('p', 'cospan-md-p');
      appendInlineRichNodes(pEl, trimmed);
      root.appendChild(pEl);
    }
    flushList();
    if (codeLines.length > 0) root.appendChild(el('pre', 'cospan-md-pre', codeLines.join('\n')));
    return root;
  }

  async function copyTextSafe(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      /* ignore */
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  function isLongBlock(text, maxLines, maxChars) {
    if (!text) return false;
    return text.split(/\r?\n/u).length > maxLines || text.length > maxChars;
  }

  function liveLine(job, tr) {
    const acts = Array.isArray(job.recent_activities) ? job.recent_activities : [];
    const last = acts.length ? formatActivityItem(acts[acts.length - 1]) : '';
    if (last) return last;
    const firstLine = String(job.latest_text || '')
      .split(/\r?\n/u)
      .map((s) => s.trim())
      .find(Boolean);
    return firstLine ? firstLine.replace(/^#+\s*/u, '').slice(0, 160) : tr.liveWaiting;
  }

  // Refine evaluators answer with `{ verdict, summary, feedback }`; show the prose, not the JSON.
  function formatEvalReply(text) {
    const raw = String(text || '');
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start === -1 || end <= start) return raw;
    try {
      const data = JSON.parse(raw.slice(start, end + 1));
      if (!data || typeof data.verdict !== 'string') return raw;
      const parts = [data.summary, data.feedback].filter((s) => typeof s === 'string' && s.trim());
      return parts.length ? parts.join('\n\n') : raw;
    } catch {
      return raw;
    }
  }

  // The flow result ends with a trace profile table; the flow page already draws the stages.
  function stripFlowFooter(text) {
    const raw = String(text || '');
    const at = raw.indexOf('[cospan flow profile:');
    return (at === -1 ? raw : raw.slice(0, at)).replace(/\n-{3,}\s*$/u, '').trim();
  }

  function buildMetaTooltip(job, tr) {
    const parts = [];
    if (job.prompt_preview) parts.push(job.prompt_preview);
    if (job.target !== 'flow' && job.model) {
      parts.push(job.effort ? `${job.model} · ${job.effort}` : job.model);
    }
    if (job.caller_match) parts.push(tr.thisSession);
    if (job.worktree_name) parts.push(`wt:${job.worktree_name}`);
    if (job.readonly) parts.push(tr.readOnly);
    parts.push(job.id);
    return parts.join('\n');
  }

  function mount(container, adapter) {
    if (!container) throw new Error('CospanBoard.mount requires a container element');
    const host = adapter && adapter.host === 'dsh' ? 'dsh' : 'agy';
    const initial = (adapter && adapter.getInitialState && adapter.getInitialState()) || {};

    const boardId = `cospan-board-${++mountId}`;
    let repoSerial = 0;
    let generation = 0;
    const isCurrent = (version) => !state.destroyed && version === generation;
    const detailInflight = new Map();
    const opening = new Map();
    const state = {
      destroyed: false,
      lang: readSavedLang(),
      kind: readSavedKind(),
      capExpanded: readSavedCapOpen(),
      scope: 'all',
      userPinnedScope: false,
      pages: new Map(),
      pinned: [],
      indexReady: false,
      sessionCount: 0,
      sessionBoard: null,
      running: 0,
      showRepoPills: false,
      intersecting: true,
      workspace: initial.workspaceLabel || '',
      callerSessionId: initial.sessionId || null,
      jobs: [],
      groups: { top: [], kidsByFlow: new Map() },
      notice: '',
      error: '',
      manualRefreshing: false,
      inFlight: false,
      queuedRefresh: false,
      expanded: new Set(),
      expandedBlocks: new Set(),
      details: new Map(),
      detailQueued: new Set(),
      canceling: new Set(),
      deleting: new Set(),
      copiedKeys: new Set(),
      pollTimer: null,
      tickTimer: null,
      // flow page
      view: null,
      listScroll: 0,
      entered: new Set(),
      pageExp: new Map(),
      attemptSel: new Map(),
      stopConfirm: new Map(),
      deleteConfirm: new Map(),
      pageDetailIds: new Set(),
      reveal: null,
    };

    const t = () => I18N[state.lang] || I18N.en;
    const L = () => FV.STRINGS[state.lang] || FV.STRINGS.en;
    const canInsert = () => Boolean(adapter && typeof adapter.prefillInput === 'function');
    const canDelete = () => Boolean(adapter && typeof adapter.deleteJob === 'function');
    const hv = FV.h;

    container.textContent = '';
    const root = el('div', 'cospan-board');
    root.dataset.cospanHost = host;
    root.dataset.view = 'list';
    const scrollEl = el('div', 'cospan-scroll');
    const pageWrap = el('div', 'fp-wrap');
    pageWrap.tabIndex = -1;
    pageWrap.hidden = true;
    const barEl = el('div', 'fp-bar');
    const pageErrorBanner = el('div', 'cospan-error-banner fp-error');
    pageErrorBanner.setAttribute('role', 'alert');
    pageErrorBanner.hidden = true;
    const pageErrorText = el('span');
    const pageErrorDismiss = el('button', 'fp-error-dismiss', '×');
    pageErrorDismiss.type = 'button';
    pageErrorDismiss.setAttribute('aria-label', 'Dismiss');
    pageErrorDismiss.addEventListener('click', () => setError(''));
    pageErrorBanner.append(pageErrorText, pageErrorDismiss);
    const pageScrollEl = el('div', 'cospan-scroll fp-scroll');
    pageWrap.append(barEl, pageErrorBanner, pageScrollEl);
    root.append(scrollEl, pageWrap);
    container.appendChild(root);

    // CUJ 1: Collapsible Quick Dispatch Card
    const capCard = el('div', 'cospan-cap-card');
    const capHeader = el('div', 'cospan-cap-header');
    const capToggle = el('button', 'cospan-cap-toggle');
    capToggle.type = 'button';
    const capLogo = el('span', 'cospan-cap-logo');
    capLogo.appendChild(svgNode(pixelIconMarkup('cospan')));
    const capTitle = el('span', 'cospan-cap-title', 'cospan');
    const capSub = el('span', 'cospan-cap-subtitle');
    const capChevron = el('span', 'cospan-chevron');
    capChevron.dataset.dir = 'right';
    capChevron.appendChild(svgNode(VEC.chevron));
    capToggle.append(capLogo, capTitle, capSub, capChevron);

    const langBtn = el('button', 'cospan-lang-btn');
    langBtn.type = 'button';
    const zhOpt = el('span', 'cospan-lang-opt', '中');
    const enOpt = el('span', 'cospan-lang-opt', 'EN');
    langBtn.append(zhOpt, el('span', 'cospan-lang-sep', '/'), enOpt);
    const capActions = el('div', 'cospan-cap-header-actions');
    capActions.appendChild(langBtn);
    capHeader.append(capToggle, capActions);

    const capBody = el('div', 'cospan-cap-body');
    const capGrid = el('div', 'cospan-cap-grid');
    const capHintRow = el('div', 'cospan-cap-hint');
    capBody.append(capGrid, capHintRow);
    capCard.append(capHeader, capBody);

    // CUJ 2: Delegated Tasks Section
    const section = el('div', 'cospan-section');
    const sectionBar = el('div', 'cospan-section-bar');
    const sectionTitle = el('span', 'cospan-section-title');
    const sectionGlyph = el('span', 'cospan-section-glyph');
    sectionGlyph.appendChild(svgNode(VEC.tasks));
    const sectionTitleText = el('span');
    sectionTitle.append(sectionGlyph, sectionTitleText);

    const sectionControls = el('div', 'cospan-section-controls');
    const segmented = el('div', 'cospan-segmented');
    segmented.setAttribute('role', 'tablist');

    const sessionBtn = el('button', 'cospan-seg-btn');
    sessionBtn.type = 'button';
    sessionBtn.setAttribute('role', 'tab');
    const sessionBtnText = el('span');
    const sessionCountEl = el('span', 'cospan-seg-count', '0');
    sessionBtn.append(sessionBtnText, sessionCountEl);

    const allBtn = el('button', 'cospan-seg-btn');
    allBtn.type = 'button';
    allBtn.setAttribute('role', 'tab');
    const allBtnText = el('span');
    const runningDot = el('span', 'cospan-running-dot');
    runningDot.hidden = true;
    runningDot.setAttribute('role', 'img');
    allBtn.append(allBtnText, runningDot);
    segmented.append(sessionBtn, allBtn);

    const refreshBtn = el('button', 'cospan-icon-btn');
    refreshBtn.type = 'button';
    const refreshGlyph = el('span', 'cospan-refresh-glyph');
    refreshGlyph.appendChild(svgNode(VEC.refresh));
    refreshBtn.appendChild(refreshGlyph);

    sectionControls.append(segmented, refreshBtn);
    sectionBar.append(sectionTitle, sectionControls);

    const stripRow = el('div', 'cospan-strip-row');
    const kindTabs = el('div', 'cospan-kind-tabs');
    kindTabs.setAttribute('role', 'tablist');
    const kindBtns = KINDS.map((kind) => {
      const btn = el('button', 'cospan-kind-btn');
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      const label = el('span');
      const count = el('span', 'cospan-kind-count');
      btn.append(label, count);
      btn.addEventListener('click', () => applyKindSelection(kind));
      kindTabs.appendChild(btn);
      return { kind, btn, label, count };
    });
    const sessionRoots = el('span', 'cospan-session-roots');
    stripRow.append(kindTabs, sessionRoots);
    const errorBanner = el('div', 'cospan-error-banner');
    errorBanner.hidden = true;
    const listEl = el('div', 'cospan-task-list');
    listEl.id = boardId + '-list';
    listEl.setAttribute('role', 'tabpanel');
    for (const [scope, btn] of [
      ['session', sessionBtn],
      ['all', allBtn],
    ]) {
      btn.id = boardId + '-' + scope;
      btn.setAttribute('aria-controls', listEl.id);
    }
    for (const group of [segmented, kindTabs]) {
      group.addEventListener('keydown', (event) => {
        const tabs = Array.from(group.children);
        const pos = tabs.indexOf(event.target);
        const next = { ArrowRight: pos + 1, ArrowLeft: pos - 1, Home: 0, End: tabs.length - 1 }[
          event.key
        ];
        if (pos < 0 || next === undefined) return;
        event.preventDefault();
        const tab = tabs[(next + tabs.length) % tabs.length];
        tab.focus();
        tab.click();
      });
    }
    errorBanner.setAttribute('role', 'alert');
    section.append(sectionBar, stripRow, errorBanner, listEl);
    scrollEl.append(capCard, section);

    const cardRecords = new Map();
    const flowDetailRecs = new Map();
    let capGridSig = '';

    function markCopied(key) {
      state.copiedKeys.add(key);
      renderAll();
      setTimeout(() => {
        if (state.destroyed) return;
        state.copiedKeys.delete(key);
        renderAll();
      }, 1500);
    }

    async function triggerDraftOrCopy(text, copyKey) {
      if (canInsert()) {
        try {
          await adapter.prefillInput(text);
        } catch {
          /* ignore */
        }
      }
      await copyTextSafe(text);
      markCopied(copyKey);
    }

    function applyKindSelection(kind) {
      state.kind = KINDS.includes(kind) ? kind : 'all';
      try {
        localStorage.setItem(KIND_STORAGE_KEY, state.kind);
      } catch {
        /* ignore */
      }
      renderAll();
    }

    function applyScopeSelection(nextScope) {
      const scope = nextScope === 'session' ? 'session' : 'all';
      state.userPinnedScope = true;
      if (state.scope === scope) return;
      invalidateRequests();
      state.scope = scope;
      renderAll();
      void refresh();
    }

    capToggle.addEventListener('click', () => {
      state.capExpanded = !state.capExpanded;
      try {
        localStorage.setItem(CAP_STORAGE_KEY, String(state.capExpanded));
      } catch {
        /* ignore */
      }
      renderHeaderAndCaps();
    });

    langBtn.addEventListener('click', () => {
      state.lang = state.lang === 'zh' ? 'en' : 'zh';
      try {
        localStorage.setItem(LANG_STORAGE_KEY, state.lang);
      } catch {
        /* ignore */
      }
      renderAll();
    });

    sessionBtn.addEventListener('click', () => applyScopeSelection('session'));
    allBtn.addEventListener('click', () => applyScopeSelection('all'));
    refreshBtn.addEventListener('click', () => {
      void handleManualRefresh();
    });

    // ───────────── details ─────────────
    function topItem(id) {
      return state.groups.top.find((j) => j.id === id) || null;
    }

    function findJob(id) {
      return state.jobs.find((j) => j.id === id) || topItem(id);
    }

    function isDetailWanted(jobId) {
      return state.expanded.has(jobId) || jobId === state.view || state.pageDetailIds.has(jobId);
    }

    // Resolves when this job's record settles, including a fetch that is already in flight.
    function loadDetail(jobId, force) {
      if (state.destroyed || !adapter || !adapter.fetchDetail) return Promise.resolve();
      const pending = detailInflight.get(jobId);
      if (pending) {
        if (force) state.detailQueued.add(jobId);
        return pending.promise;
      }
      const job = findJob(jobId);
      if (!job || job.placeholder) return Promise.resolve();
      const request = {};
      detailInflight.set(jobId, request);
      request.promise = fetchDetailOnce(job, request);
      return request.promise;
    }

    async function fetchDetailOnce(job, request) {
      const jobId = job.id;
      let detail;
      try {
        detail = await adapter.fetchDetail(jobId, job.workspace_root);
      } catch {
        /* A subsequent visible poll retries a missing detail. */
      }
      if (state.destroyed || detailInflight.get(jobId) !== request) return;
      detailInflight.delete(jobId);
      if (detail && detail.ok !== false) state.details.set(jobId, detail);
      renderCardById(jobId);
      if (state.detailQueued.has(jobId)) {
        const stillRelevant = isDetailWanted(jobId) && Boolean(findJob(jobId));
        if (!stillRelevant) {
          state.detailQueued.delete(jobId);
        } else if (isVisible()) {
          state.detailQueued.delete(jobId);
          void loadDetail(jobId, false);
        }
      }
    }

    // Expand in one step: hold the click until the record is in (or OPEN_WAIT_MS passes), so
    // a card never opens with placeholders and then grows a second time.
    function whenDetailReady(jobId, key, open) {
      if (!jobId || state.details.has(jobId)) {
        open();
        if (jobId) void loadDetail(jobId, false);
        return;
      }
      if (opening.has(key)) return;
      const intent = { jobId };
      opening.set(key, intent);
      const wait = new Promise((resolve) => setTimeout(resolve, OPEN_WAIT_MS));
      void Promise.race([loadDetail(jobId, false), wait]).then(() => {
        if (state.destroyed || opening.get(key) !== intent) return;
        opening.delete(key);
        if (findJob(jobId)) open();
      });
    }

    function openCard(jobId) {
      whenDetailReady(jobId, `card:${jobId}`, () => {
        if (state.expanded.has(jobId)) return;
        state.expanded.add(jobId);
        renderCardById(jobId);
      });
    }

    function setError(message) {
      state.error = message || '';
      renderHeaderAndCaps();
      if (state.view) renderPage();
    }

    function clearConfirm(map, id) {
      if (id === undefined) {
        for (const timer of map.values()) clearTimeout(timer);
        map.clear();
        return;
      }
      const timer = map.get(id);
      if (timer) clearTimeout(timer);
      map.delete(id);
    }

    function armTwoStep(map, id, onConfirm, onRender) {
      if (map.has(id)) {
        clearConfirm(map, id);
        onConfirm();
        return;
      }
      map.set(
        id,
        setTimeout(() => {
          map.delete(id);
          if (!state.destroyed) onRender();
        }, STOP_CONFIRM_MS)
      );
      onRender();
    }

    async function handleCancel(jobId) {
      if (state.destroyed || !adapter || !adapter.cancelJob || state.canceling.has(jobId)) return;
      const job = findJob(jobId);
      if (!job || job.placeholder) return;
      const version = generation;
      state.canceling.add(jobId);
      renderCardById(jobId);
      let cancelError = '';
      try {
        const res = await adapter.cancelJob(jobId, job.workspace_root);
        if (res && res.ok === false && res.message) cancelError = res.message;
      } catch (err) {
        cancelError = (err && err.message) || 'Failed to cancel task.';
      }
      if (isCurrent(version)) {
        state.canceling.delete(jobId);
        await refresh();
        if (isCurrent(version) && cancelError) setError(cancelError);
      }
    }

    function armOrDelete(jobId) {
      armTwoStep(
        state.deleteConfirm,
        jobId,
        () => void handleDelete(jobId),
        () => renderCardById(jobId)
      );
    }

    async function handleDelete(jobId) {
      if (state.destroyed || !canDelete() || state.deleting.has(jobId)) return;
      const job = findJob(jobId);
      if (!job || job.status === 'running') return;
      const version = generation;
      state.deleting.add(jobId);
      renderCardById(jobId);
      let deleteError = '';
      try {
        const res = await adapter.deleteJob(jobId, job.workspace_root);
        if (res && res.ok === false) {
          deleteError = res.message || res.error || 'Failed to delete task.';
        }
      } catch (err) {
        deleteError = (err && err.message) || 'Failed to delete task.';
      }
      if (isCurrent(version)) {
        state.deleting.delete(jobId);
        if (!deleteError) {
          state.expanded.delete(jobId);
          state.detailQueued.delete(jobId);
          state.details.delete(jobId);
          state.pageExp.delete(jobId);
          if (state.view === jobId) closePage();
        }
        await refresh();
        if (isCurrent(version) && deleteError) setError(deleteError);
      }
    }

    function updateLiveStrip(strip, detailRec, job, detail) {
      const tr = t();
      const isRunning = job.status === 'running';
      strip.hidden = !isRunning;
      if (!isRunning) return;
      const acts =
        (detail && detail.progress && detail.progress.recent_activities) ||
        job.recent_activities ||
        [];
      const steps = collapseActivities(acts);
      const nextSig = JSON.stringify([steps, steps.length === 0 ? tr.liveWaiting : '']);
      if (detailRec.liveSig === nextSig) return;
      detailRec.liveSig = nextSig;
      strip.textContent = '';
      if (steps.length === 0) {
        const ph = el('span', 'cospan-step-pill is-current is-placeholder');
        ph.appendChild(el('span', 'cospan-step-pill-label', tr.liveWaiting));
        strip.appendChild(ph);
        return;
      }
      steps.forEach((step, idx) => {
        const pill = el('span', idx === 0 ? 'cospan-step-pill is-current' : 'cospan-step-pill');
        pill.title = step.label;
        pill.appendChild(el('span', 'cospan-step-pill-label', step.label));
        if (step.count > 1) {
          pill.appendChild(el('span', 'cospan-step-pill-count cospan-mono', `×${step.count}`));
        }
        strip.appendChild(pill);
      });
    }

    function createQaCardRecord(kind, jobId, blockKey, isReply) {
      const card = el('div', 'cospan-qa-card');
      card.dataset.kind = kind;

      const head = el('div', 'cospan-qa-head');
      const badge = el('span', 'cospan-qa-badge');
      const glyph = el('span', 'cospan-qa-glyph');
      glyph.dataset.kind = kind;
      glyph.appendChild(svgNode(isReply ? VEC.reply : VEC.query));
      const labelEl = el('span', '');
      badge.append(glyph, labelEl);

      const actions = el('div', 'cospan-qa-actions');
      const toggleBlock = (ev) => {
        ev.stopPropagation();
        if (state.expandedBlocks.has(blockKey)) state.expandedBlocks.delete(blockKey);
        else state.expandedBlocks.add(blockKey);
        renderCardById(jobId);
      };

      const copyKey = `copy:${blockKey}`;
      const copyBtn = el('button', 'cospan-link-btn');
      copyBtn.type = 'button';

      const viewport = el('div', 'cospan-qa-viewport');
      viewport.dataset.kind = kind;

      const expBar = el('button', 'cospan-expand-bar');
      expBar.type = 'button';
      expBar.hidden = true;
      expBar.addEventListener('click', toggleBlock);

      const qaRec = {
        card,
        labelEl,
        copyBtn,
        viewport,
        expBar,
        isReply,
        blockKey,
        copyKey,
        currentText: '',
        labelText: '',
        expLabel: '',
        copySig: '',
        textSig: null,
        viewState: '',
      };

      copyBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        void copyTextSafe(qaRec.currentText).then((ok) => {
          if (ok && !state.destroyed) markCopied(copyKey);
        });
      });

      actions.append(copyBtn);
      head.append(badge, actions);
      card.append(head, viewport, expBar);
      return qaRec;
    }

    function updateQaCardRecord(qaRec, text, labelOverride) {
      const tr = t();
      const safeText = String(text || '');
      qaRec.currentText = safeText;

      const nextLabel = labelOverride || (qaRec.isReply ? tr.replyLabel : tr.queryLabel);
      if (qaRec.labelText !== nextLabel) {
        qaRec.labelEl.textContent = nextLabel;
        qaRec.labelText = nextLabel;
      }

      const long = qaRec.isReply ? isLongBlock(safeText, 6, 280) : isLongBlock(safeText, 3, 150);
      const isExp = state.expandedBlocks.has(qaRec.blockKey);

      qaRec.expBar.hidden = !long;
      if (long) {
        const nextExpLabel = isExp ? `${tr.collapseText} ▴` : `${tr.expandText} ▾`;
        if (qaRec.expLabel !== nextExpLabel) {
          qaRec.expBar.textContent = nextExpLabel;
          qaRec.expLabel = nextExpLabel;
        }
      }

      const copied = state.copiedKeys.has(qaRec.copyKey);
      const copyLabel = copied ? tr.copiedInline : tr.copyText;
      const nextCopySig = `${copied}:${copyLabel}`;
      if (qaRec.copySig !== nextCopySig) {
        qaRec.copySig = nextCopySig;
        qaRec.copyBtn.dataset.copied = String(copied);
        qaRec.copyBtn.textContent = '';
        if (copied) {
          qaRec.copyBtn.append(svgNode(CHECK_INLINE_SVG), el('span', '', copyLabel));
        } else {
          qaRec.copyBtn.appendChild(el('span', '', copyLabel));
        }
      }

      const nextState = !long ? 'short' : isExp ? 'expanded' : 'collapsed';
      if (qaRec.viewState !== nextState) {
        qaRec.viewport.dataset.state = nextState;
        qaRec.viewState = nextState;
        if (nextState !== 'expanded') {
          qaRec.viewport.scrollTop = 0;
        }
      }

      if (qaRec.textSig !== safeText) {
        const prevTop = qaRec.viewport.scrollTop || 0;
        const mdNode = renderFormattedMarkdown(safeText);
        if (typeof qaRec.viewport.replaceChildren === 'function') {
          qaRec.viewport.replaceChildren(mdNode);
        } else {
          qaRec.viewport.textContent = '';
          qaRec.viewport.appendChild(mdNode);
        }
        if (nextState === 'expanded' && prevTop > 0) {
          qaRec.viewport.scrollTop = prevTop;
        }
        qaRec.textSig = safeText;
      }
    }

    // One job detail component, used by standalone rows and by rows on the flow page.
    function createDetailRecord(jobId) {
      const wrap = el('div', 'cospan-task-detail');
      const chips = el('div', 'cospan-meta-strip');
      const extras = el('div', 'cospan-detail-extras');
      extras.hidden = true;
      const liveStrip = el('div', 'cospan-live-strip');
      liveStrip.hidden = true;

      const qaStack = el('div', 'cospan-qa-stack');
      const queryCard = createQaCardRecord('query', jobId, `${jobId}:q`, false);
      const replyCard = createQaCardRecord('reply', jobId, `${jobId}:r`, true);
      replyCard.card.appendChild(liveStrip);
      qaStack.append(queryCard.card, replyCard.card);

      // Touched files: one quiet line, expanded on demand, paths relative to the workspace.
      const filesWrap = el('div', 'cospan-files');
      filesWrap.hidden = true;
      const filesToggle = el('button', 'cospan-files-toggle');
      filesToggle.type = 'button';
      const filesIcon = el('span', 'cospan-files-icon');
      filesIcon.appendChild(svgNode(VEC.files));
      const filesLabel = el('span', 'cospan-files-label');
      const filesChev = el('span', 'cospan-chevron');
      filesChev.dataset.dir = 'right';
      filesChev.appendChild(svgNode(VEC.chevron));
      filesToggle.append(filesIcon, filesLabel, filesChev);
      filesToggle.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const key = `files:${jobId}`;
        if (state.expandedBlocks.has(key)) state.expandedBlocks.delete(key);
        else state.expandedBlocks.add(key);
        renderCardById(jobId);
      });
      const filesList = el('div', 'cospan-files-list');
      filesList.hidden = true;
      filesWrap.append(filesToggle, filesList);
      const spawned = el('div', 'cospan-detail-spawned');
      spawned.hidden = true;

      const footer = el('div', 'cospan-continue-bar');
      const meta = el('div', 'cospan-footer-meta');
      const footerActions = el('div', 'cospan-footer-actions');

      const cancelBtn = el('button', 'cospan-cancel-btn');
      cancelBtn.type = 'button';
      cancelBtn.hidden = true;
      cancelBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        void handleCancel(jobId);
      });

      const deleteBtn = el('button', 'cospan-delete-btn');
      deleteBtn.type = 'button';
      deleteBtn.hidden = true;
      deleteBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        armOrDelete(jobId);
      });

      const contBtn = el('button', 'cospan-continue-btn');
      contBtn.type = 'button';

      const detailRec = {
        wrap,
        chips,
        extras,
        liveStrip,
        queryCard,
        replyCard,
        filesWrap,
        filesToggle,
        filesLabel,
        filesChev,
        filesList,
        spawned,
        meta,
        cancelBtn,
        deleteBtn,
        contBtn,
        chipsSig: '',
        liveSig: '',
        filesSig: '',
        metaSig: '',
        cancelSig: '',
        deleteSig: '',
        contSig: '',
        contDraft: '',
        contKey: '',
      };

      contBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        void triggerDraftOrCopy(detailRec.contDraft, detailRec.contKey);
      });

      footerActions.append(cancelBtn, deleteBtn, contBtn);
      footer.append(meta, footerActions);
      wrap.append(chips, extras, qaStack, filesWrap, spawned, footer);
      return detailRec;
    }

    function updateDetailChips(detailRec, job) {
      const tr = t();
      const sig = JSON.stringify([job.readonly, job.worktree_name, state.lang]);
      if (detailRec.chipsSig === sig) return;
      detailRec.chipsSig = sig;
      detailRec.chips.textContent = '';
      // The model is already on the row above; the strip only adds what the row cannot show.
      if (job.readonly) detailRec.chips.appendChild(el('span', 'cospan-meta-chip', tr.readOnly));
      if (job.worktree_name) {
        const wt = el('span', 'cospan-meta-chip is-worktree cospan-mono');
        wt.title = job.workspace_root || job.worktree_name;
        wt.append(svgNode(VEC.branch), el('span', '', job.worktree_name));
        detailRec.chips.appendChild(wt);
      }
      detailRec.chips.hidden = detailRec.chips.children.length === 0;
    }

    function jobActionText(job, action) {
      const trace = action === 'trace';
      // Only a single known primary workspace makes an unqualified command unambiguous.
      const cwd = job.workspace_root;
      const primary = state.pinned[0]?.workspace_root || state.workspace;
      const qualify = cwd && (cwd !== primary || state.pinned.length !== 1);
      if (canInsert()) {
        const where = qualify ? ` in workspace ${JSON.stringify(cwd)}` : '';
        return trace
          ? `/cospan-flow Inspect trace for ${job.id}${where} `
          : `/cospan-${job.target || 'agy'} Continue task ${job.id}${where}: `;
      }
      const windows = /^(?:[a-z]:[\\/]|\\\\|\/\/)/iu.test(cwd || state.workspace);
      // PowerShell recognizes typographic apostrophes as string delimiters too.
      const literal = (text) =>
        windows
          ? "'" + text.replace(/['‘’‚‛]/gu, '$&$&') + "'"
          : "'" + text.replace(/'/gu, "'\\''") + "'";
      const id = /^[\w.-]+$/u.test(job.id) ? job.id : literal(job.id);
      const cmd = trace
        ? `cospan flow trace ${id} --markdown`
        : `cospan continue --id ${id} --prompt "..."`;
      if (!qualify) return cmd;
      return windows
        ? `Set-Location -LiteralPath ${literal(cwd)}; if ($?) { ${cmd} }`
        : `cd ${literal(cwd)} && ${cmd}`;
    }

    function updateDetailFooter(detailRec, job, opts) {
      const tr = t();
      const isRunning = job.status === 'running';
      const nextMetaSig = JSON.stringify([job.id, Boolean(job.caller_match), state.lang]);
      if (detailRec.metaSig !== nextMetaSig) {
        detailRec.metaSig = nextMetaSig;
        detailRec.meta.textContent = '';
        if (job.caller_match) {
          detailRec.meta.appendChild(el('span', 'cospan-meta-chip is-session', tr.thisSession));
        }
        const idChip = el('span', 'cospan-id-chip cospan-mono', job.id);
        idChip.title = job.id;
        detailRec.meta.appendChild(idChip);
      }

      const showCancel = isRunning && !opts.inFlow;
      detailRec.cancelBtn.hidden = !showCancel;
      if (showCancel) {
        const isCanceling = state.canceling.has(job.id);
        const cancelLabel = isCanceling ? tr.cancelingBtn : tr.cancelBtn;
        const nextCancelSig = `${isCanceling}:${cancelLabel}`;
        if (detailRec.cancelSig !== nextCancelSig) {
          detailRec.cancelSig = nextCancelSig;
          detailRec.cancelBtn.disabled = isCanceling;
          detailRec.cancelBtn.textContent = '';
          if (!isCanceling) {
            const ic = el('span', 'fp-chip-icon is-stop');
            ic.appendChild(svgNode(VEC.stop));
            detailRec.cancelBtn.appendChild(ic);
          }
          detailRec.cancelBtn.appendChild(el('span', '', cancelLabel));
        }
      }

      const showDelete = !isRunning && !opts.inFlow && canDelete();
      detailRec.deleteBtn.hidden = !showDelete;
      if (showDelete) {
        const isDeleting = state.deleting.has(job.id);
        const confirming = state.deleteConfirm.has(job.id);
        const nextDeleteSig = `${isDeleting}:${confirming}:${state.lang}`;
        if (detailRec.deleteSig !== nextDeleteSig) {
          detailRec.deleteSig = nextDeleteSig;
          detailRec.deleteBtn.disabled = isDeleting;
          setClass(detailRec.deleteBtn, `cospan-delete-btn${confirming ? ' is-confirm' : ''}`);
          detailRec.deleteBtn.title = confirming ? tr.deleteConfirmTip : tr.deleteTip;
          detailRec.deleteBtn.setAttribute(
            'aria-label',
            confirming ? tr.deleteConfirm : tr.deleteBtn
          );
          detailRec.deleteBtn.textContent = '';
          if (isDeleting) {
            detailRec.deleteBtn.textContent = tr.deletingBtn;
          } else if (confirming) {
            detailRec.deleteBtn.textContent = tr.deleteConfirm;
          } else {
            detailRec.deleteBtn.appendChild(svgNode(VEC.trash));
          }
        }
      }

      detailRec.contBtn.hidden = isRunning;
      const insert = canInsert();
      const contKey = `cont:${job.id}`;
      const contCopied = state.copiedKeys.has(contKey);
      const contDraft = jobActionText(job, 'continue');
      const contLabel = insert ? tr.continueInsert : tr.continueCopy;
      const doneLabel = insert ? tr.insertedInline : tr.copiedInline;
      detailRec.contKey = contKey;
      detailRec.contDraft = contDraft;
      const nextContSig = JSON.stringify([contCopied, contLabel, doneLabel, contDraft]);
      if (detailRec.contSig !== nextContSig) {
        detailRec.contSig = nextContSig;
        detailRec.contBtn.dataset.copied = String(contCopied);
        detailRec.contBtn.title = contDraft;
        detailRec.contBtn.textContent = '';
        if (contCopied) {
          detailRec.contBtn.append(svgNode(CHECK_INLINE_SVG), el('span', '', doneLabel));
        } else {
          detailRec.contBtn.appendChild(el('span', '', contLabel));
        }
      }
    }

    function relativeFile(file, root) {
      const f = String(file || '');
      for (const base of [root, root && `/private${root}`]) {
        if (base && f.startsWith(`${base}/`)) return f.slice(base.length + 1);
      }
      return f;
    }

    function updateFilesBlock(detailRec, job, files) {
      const tr = t();
      detailRec.filesWrap.hidden = files.length === 0;
      if (!files.length) return;
      const open = state.expandedBlocks.has(`files:${job.id}`);
      setText(detailRec.filesLabel, tr.filesTouched(files.length));
      detailRec.filesChev.dataset.open = String(open);
      detailRec.filesToggle.setAttribute('aria-expanded', String(open));
      detailRec.filesList.hidden = !open;
      const root = job.workspace_root || state.workspace || '';
      const sig = JSON.stringify([open, root, files.slice(0, 40)]);
      if (!open || detailRec.filesSig === sig) return;
      detailRec.filesSig = sig;
      detailRec.filesList.textContent = '';
      for (const f of files.slice(0, 40)) {
        const rel = relativeFile(f, root);
        const cut = rel.lastIndexOf('/');
        const row = el('div', 'cospan-file-row');
        row.title = f;
        if (cut > 0) row.appendChild(el('span', 'cospan-file-dir', rel.slice(0, cut + 1)));
        row.appendChild(el('span', 'cospan-file-name', rel.slice(cut + 1)));
        detailRec.filesList.appendChild(row);
      }
    }

    function updateDetailRecord(detailRec, job, opts = {}) {
      const tr = t();
      const detail = state.details.get(job.id);
      const isRunning = job.status === 'running';
      const isEval = FV.roundOf(job.flow_stage)?.kind === 'eval';

      updateDetailChips(detailRec, job);
      updateLiveStrip(detailRec.liveStrip, detailRec, job, detail);

      const qText = (detail && detail.prompt) || job.prompt_preview || job.id;
      const finished =
        (detail && detail.result_text) ||
        (detail && detail.progress && detail.progress.latest_text) ||
        job.latest_text ||
        (detail && detail.log_tail) ||
        (detailInflight.has(job.id) ? tr.loadingDetail : tr.noReplyYet);
      const rText = isRunning
        ? (detail && detail.progress && detail.progress.latest_text) ||
          job.latest_text ||
          tr.noReplyYet
        : isEval
          ? formatEvalReply(finished)
          : finished;
      const replyLabel = isRunning ? tr.liveLabel : isEval ? tr.verdictLabel : tr.replyLabel;

      updateQaCardRecord(detailRec.queryCard, qText);
      updateQaCardRecord(detailRec.replyCard, rText, replyLabel);

      const files =
        (detail && detail.progress && detail.progress.touched_files) || job.touched_files || [];
      updateFilesBlock(detailRec, job, files);

      updateDetailFooter(detailRec, job, opts);
    }

    // ───────────── list rows: flows and standalone jobs look alike at rest ─────────────
    function createCardRecord(jobId) {
      const card = el('article', 'cospan-task-card');
      const summary = el('button', 'cospan-task-summary');
      summary.type = 'button';

      const iconBox = el('span', 'cospan-task-icon');
      const main = el('span', 'cospan-task-main');
      const titleEl = el('span', 'cospan-task-title');
      const metaEl = el('span', 'cospan-task-meta');
      const modelEl = el('span', 'cospan-task-model');
      const dotEl = el('span', 'cospan-task-dot', '·');
      const snippetEl = el('span', 'cospan-task-snippet');
      const durEl = el('span', 'cospan-dur');
      durEl.hidden = true;
      durEl.appendChild(svgNode(VEC.clock));
      const durText = el('span');
      durEl.appendChild(durText);
      const repoPill = el('span', 'cospan-repo-pill');
      metaEl.append(repoPill, modelEl, dotEl, snippetEl, durEl);
      main.append(titleEl, metaEl);

      const right = el('span', 'cospan-task-right');
      const timeEl = el('span', 'cospan-time-tag');
      const statusEl = el('span', 'cospan-status');
      const chevEl = el('span', 'cospan-chevron');
      chevEl.appendChild(svgNode(VEC.chevron));
      right.append(timeEl, statusEl, chevEl);

      summary.append(iconBox, main, right);
      card.appendChild(summary);

      summary.addEventListener('click', () => {
        const item = topItem(jobId);
        if (item && item.target === 'flow') {
          openPage(jobId);
          return;
        }
        if (state.expanded.has(jobId)) {
          state.expanded.delete(jobId);
          state.detailQueued.delete(jobId);
          renderCardById(jobId);
          return;
        }
        openCard(jobId);
      });

      return {
        card,
        summary,
        iconBox,
        titleEl,
        repoPill,
        modelEl,
        dotEl,
        snippetEl,
        durEl,
        durText,
        timeEl,
        statusEl,
        chevEl,
        iconTarget: '',
        statusSig: '',
        tipSig: '',
        detail: null,
      };
    }

    function flowModelFor(flow) {
      const kids = state.groups.kidsByFlow.get(flow.id) || [];
      const detail = state.details.get(flow.id);
      return FV.buildFlowModel(flow, kids, detail && detail.flow_graph);
    }

    function updateRowMeta(rec, job) {
      const tr = t();
      const isFlow = job.target === 'flow';
      const done = statusKey(job.status) === 'done';
      let model;
      let snippet = '';
      let alert = false;
      if (isFlow) {
        model = job.model || 'flow';
        const pos = FV.flowPosition(flowModelFor(job), L(), formatClockDuration(job.elapsed_ms));
        snippet = pos.dur ? '' : pos.text;
        alert = Boolean(pos.alert);
      } else {
        model = shortModelLabel(job.model, job.effort);
        if (job.status === 'running') snippet = liveLine(job, tr);
        else if (statusKey(job.status) === 'error') {
          snippet = tr.failedSnippet;
          alert = true;
        } else if (statusKey(job.status) === 'attention') {
          snippet = tr.attentionSnippet;
          alert = true;
        }
      }
      const showDur = done && !snippet && Number(job.elapsed_ms) > 0;
      setClass(rec.modelEl, `cospan-task-model${isFlow ? ' is-flow' : ''}`);
      setText(rec.modelEl, model);
      rec.dotEl.hidden = !snippet || isFlow;
      rec.snippetEl.hidden = !snippet;
      setClass(rec.snippetEl, `cospan-task-snippet${alert ? ' is-alert' : ''}`);
      setText(rec.snippetEl, snippet);
      rec.durEl.hidden = !showDur;
      if (showDur) {
        setText(rec.durText, formatClockDuration(job.elapsed_ms));
        rec.durEl.title = tr.took(formatClockDuration(job.elapsed_ms));
      }
    }

    function updateRowTime(timeEl, job) {
      const tr = t();
      if (job.status === 'running' && job.started_at) {
        setClass(timeEl, 'cospan-time-tag is-live');
        timeEl.dataset.runningStart = job.started_at;
        setText(timeEl, formatClockDuration(Date.now() - Date.parse(job.started_at)));
        timeEl.title = '';
        return;
      }
      setClass(timeEl, 'cospan-time-tag');
      delete timeEl.dataset.runningStart;
      const tag = formatTimeTag(job.finished_at || job.started_at, tr);
      const dur = formatClockDuration(job.elapsed_ms);
      setText(timeEl, tag || dur);
      const stamp = fullStamp(job.finished_at || job.started_at || '');
      timeEl.title = stamp ? `${stamp} · ${tr.took(dur)}` : tr.took(dur);
    }

    function updateCardRecord(rec, job) {
      const tr = t();
      const isFlow = job.target === 'flow';
      const isRunning = job.status === 'running';
      const isExpanded = !isFlow && state.expanded.has(job.id);
      rec.card.dataset.running = String(isRunning);
      rec.card.dataset.kind = isFlow ? 'flow' : 'job';
      rec.card.dataset.open = String(isExpanded);
      if (isFlow) rec.summary.removeAttribute?.('aria-expanded');
      else rec.summary.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');

      rec.chevEl.dataset.dir = isFlow ? 'right' : 'down';
      rec.chevEl.dataset.open = String(isExpanded);

      const targetId = isFlow ? 'flow' : job.target || 'agy';
      if (rec.iconTarget !== targetId) {
        rec.iconBox.textContent = '';
        rec.iconBox.appendChild(svgNode(pixelIconMarkup(targetId)));
        rec.iconTarget = targetId;
      }

      const title = job.prompt_preview || (job.placeholder ? L().unknownFlow : job.id);
      setText(rec.titleEl, title);
      rec.repoPill.hidden = !state.showRepoPills || !job.workspace_root;
      if (!rec.repoPill.hidden) {
        rec.repoPill.title = job.workspace_root;
        setText(
          rec.repoPill,
          job.workspace_root.split(/[\\/]/u).filter(Boolean).pop() || job.workspace_root
        );
      }
      updateRowMeta(rec, job);
      const tip = buildMetaTooltip(job, tr);
      if (rec.tipSig !== tip) {
        rec.summary.title = tip;
        rec.tipSig = tip;
      }
      updateRowTime(rec.timeEl, job);

      const statusSig = job.status;
      if (rec.statusSig !== statusSig) {
        rec.statusEl.innerHTML = statusMarkup(job.status);

        rec.statusSig = statusSig;
      }
      const stKey = statusKey(job.status);
      rec.statusEl.title = L().state[stKey === 'attention' && isFlow ? 'blocked' : stKey] || '';

      if (!isExpanded) {
        if (rec.detail) {
          rec.detail.wrap.remove();
          rec.detail = null;
        }
        return;
      }

      if (!rec.detail) {
        rec.detail = createDetailRecord(job.id);
        rec.card.appendChild(rec.detail.wrap);
      }
      updateDetailRecord(rec.detail, job);
    }

    function renderCardById(jobId) {
      const rec = cardRecords.get(jobId);
      const job = topItem(jobId);
      if (rec && job) updateCardRecord(rec, job);
      if (state.view) renderPage();
    }

    // ───────────── flow page ─────────────
    function expSet(flowId) {
      if (!state.pageExp.has(flowId)) state.pageExp.set(flowId, new Set());
      return state.pageExp.get(flowId);
    }

    function scrollToRow(rowKey) {
      const rowNode = Array.from(pageScrollEl.querySelectorAll('.fp-job')).find(
        (n) => n.dataset.row === rowKey
      );
      if (!rowNode || typeof rowNode.getBoundingClientRect !== 'function') return;
      const r = rowNode.getBoundingClientRect();
      const s = pageScrollEl.getBoundingClientRect();
      if (r.top < s.top) pageScrollEl.scrollTop += r.top - s.top - 12;
      else if (r.bottom > s.bottom) {
        pageScrollEl.scrollTop += Math.min(r.bottom - s.bottom + 12, r.top - s.top - 12);
      }
      const btn = rowNode.querySelector('.fp-row');
      if (btn && typeof btn.focus === 'function') btn.focus({ preventScroll: true });
    }

    function toggleRow(flowId, rowKey, jobId) {
      const set = expSet(flowId);
      if (set.has(rowKey)) {
        set.delete(rowKey);
        renderPage();
        return;
      }
      whenDetailReady(jobId, `row:${flowId}|${rowKey}`, () => {
        if (state.view !== flowId || set.has(rowKey)) return;
        set.add(rowKey);
        renderPage();
      });
    }

    function revealRow(flowId, rowKey) {
      if (!rowKey) return;
      expSet(flowId).add(rowKey);
      state.reveal = rowKey;
      renderPage();
    }

    function openPage(flowId) {
      state.listScroll = scrollEl.scrollTop || 0;
      state.view = flowId;
      // A poll started before this click may omit a newly terminal flow.
      if (state.scope === 'all') {
        for (const page of state.pages.values()) {
          if (page.request && page.groups?.top.some((job) => job.id === flowId))
            void loadRepo(page, true);
        }
      }
      state.entered = new Set(
        state.groups.top.filter((j) => j.id !== flowId && j.status === 'running').map((j) => j.id)
      );
      scrollEl.hidden = true;
      pageWrap.hidden = false;
      root.dataset.view = 'page';
      pageScrollEl.scrollTop = 0;
      renderPage();
      void loadDetail(flowId, false);
      if (typeof pageWrap.focus === 'function') pageWrap.focus({ preventScroll: true });
    }

    function closePage() {
      const flowId = state.view;
      if (!flowId) return;
      state.view = null;
      state.pageDetailIds = new Set();
      mdNodes.clear();
      clearConfirm(state.stopConfirm);
      clearConfirm(state.deleteConfirm, flowId);
      pageWrap.hidden = true;
      pageScrollEl.replaceChildren();
      barEl.replaceChildren();
      flowDetailRecs.clear();
      scrollEl.hidden = false;
      root.dataset.view = 'list';
      renderAll();
      scrollEl.scrollTop = state.listScroll;
      const rec = cardRecords.get(flowId);
      if (rec && typeof rec.summary.focus === 'function')
        rec.summary.focus({ preventScroll: true });
    }

    root.addEventListener('keydown', (ev) => {
      if (!state.view) return;
      if (ev.key === 'Escape' || (ev.altKey && ev.key === 'ArrowLeft')) {
        ev.preventDefault?.();
        closePage();
      }
    });

    const timeV = (job, key) =>
      job.status === 'running' && job.started_at
        ? hv(
            'span',
            { key, class: 'cospan-time-tag is-live', data: { runningStart: job.started_at } },
            formatClockDuration(Date.now() - Date.parse(job.started_at))
          )
        : hv('span', { key, class: 'cospan-time-tag' }, formatClockDuration(job.elapsed_ms));
    const statusV = (status, size) =>
      hv('span', { class: 'cospan-status', html: statusMarkup(status, size) });
    const chevV = (open, dir) =>
      hv('span', { class: 'cospan-chevron', data: { dir, open: String(open) }, html: VEC.chevron });
    const pxV = (target) =>
      hv('span', { class: 'px-slot', html: pixelIconMarkup(target || 'agy') });
    const noteV = (text) => hv('span', { class: 'fp-note' }, text);

    function rowStatus(job) {
      if (job.verdict === 'blocked') return 'attention';
      return job.status;
    }

    function attemptsV(flowId, row, shown, label) {
      if (row.attempts.length < 2) return null;
      return hv(
        'div',
        {
          key: 'attempts',
          class: 'fp-attempts',
          attrs: { role: 'group', 'aria-label': t().runsOf(label) },
        },
        row.attempts.map((x, i) =>
          hv(
            'button',
            {
              key: x.id,
              class: 'fp-attempt',
              attrs: { type: 'button', 'aria-pressed': String(x.id === shown.id) },
              onclick: () => {
                state.attemptSel.set(`${flowId}|${row.key}`, x.id);
                renderPage();
              },
            },
            hv('span', null, L().attemptN(i + 1)),
            statusKey(x.status) === 'error'
              ? hv('span', { class: 'fp-fail' }, t().failedTag)
              : null,
            x.status === 'running' ? statusV('running', 11) : null
          )
        )
      );
    }

    function chainV(model, job) {
      const hops = job.conversation_id ? model.sessions.get(job.conversation_id) || [] : [];
      if (hops.length < 2) return null;
      const lx = L();
      return hv(
        'div',
        { key: 'chain', class: 'fp-hops' },
        hv('span', { class: 'fp-hops-label' }, t().sameSession),
        hops.map((x, i) => [
          i
            ? hv(
                'span',
                { key: `a${i}`, class: 'fp-hop-arrow', attrs: { 'aria-hidden': 'true' } },
                '›'
              )
            : null,
          x.id === job.id
            ? hv(
                'span',
                { key: x.id, class: 'fp-hop is-current', attrs: { 'aria-current': 'true' } },
                FV.whereOf(x, lx)
              )
            : hv(
                'button',
                {
                  key: x.id,
                  class: 'fp-hop',
                  attrs: { type: 'button' },
                  onclick: () => revealRow(model.flow.id, rowKeyFor(model, x)),
                },
                FV.whereOf(x, lx)
              ),
        ])
      );
    }

    function rowKeyFor(model, job) {
      for (const tier of model.tiers) {
        for (const st of tier.stages) {
          const row = st.rows.find((r) => r.attempts.some((a) => a.id === job.id));
          if (row) return row.key;
        }
      }
      return null;
    }

    function spawnedV(job) {
      if (!job.spawned.length) return null;
      return hv(
        'div',
        { key: 'spawned', class: 'fp-spawned' },
        hv('div', { class: 'fp-sec-label' }, t().spawnedJobs),
        job.spawned.map((s) =>
          hv(
            'div',
            {
              key: s.id,
              class: 'fp-spawn',
              attrs: { title: `${s.prompt_preview || ''}\n${s.id}` },
            },
            pxV(s.target),
            hv('span', { class: 'fp-spawn-text' }, s.prompt_preview || s.id),
            timeV(s, 'time'),
            statusV(s.status)
          )
        )
      );
    }

    function detailNodeFor(model, row, shown, label) {
      let rec = flowDetailRecs.get(shown.id);
      if (!rec) {
        rec = createDetailRecord(shown.id);
        flowDetailRecs.set(shown.id, rec);
        if (!state.details.has(shown.id)) void loadDetail(shown.id, false);
      }
      updateDetailRecord(rec, shown, { inFlow: true });
      const extras = [attemptsV(model.flow.id, row, shown, label), chainV(model, shown)].filter(
        Boolean
      );
      FV.patch(rec.extras, extras);
      rec.extras.hidden = extras.length === 0;
      const spawned = spawnedV(shown);
      FV.patch(rec.spawned, spawned ? [spawned] : []);
      rec.spawned.hidden = !spawned;
      state.pageDetailIds.add(shown.id);
      return rec.wrap;
    }

    function sessionOpenIn(model, conv) {
      const set = state.pageExp.get(model.flow.id);
      if (!set || !conv) return false;
      return (model.sessions.get(conv) || []).some((x) => set.has(rowKeyFor(model, x)));
    }

    function jobRowV(model, row, opts = {}) {
      const lx = L();
      const flowId = model.flow.id;
      const j = row.job;
      const open = expSet(flowId).has(row.key);
      const shown =
        row.attempts.find((x) => x.id === state.attemptSel.get(`${flowId}|${row.key}`)) || j;
      const label = opts.label || FV.jobLabel(j, lx);
      const running = j.status === 'running';
      const linked = !open && sessionOpenIn(model, j.conversation_id);
      const rowBtn = hv(
        'button',
        {
          key: 'row',
          class: 'fp-row',
          attrs: {
            type: 'button',
            'aria-expanded': String(open),
            title: `${FV.whereOf(j, lx)} · ${j.model || j.target}`,
          },
          onclick: () => toggleRow(flowId, row.key, shown.id),
        },
        pxV(j.target),
        hv(
          'span',
          { class: 'fp-line1' },
          hv('span', { class: 'fp-label' }, label),
          hv('span', { class: 'fp-model' }, shortModelLabel(j.model, j.effort)),
          row.attempts.length > 1 ? noteV(lx.attemptN(row.attempts.length)) : null,
          j.spawned.length ? noteV(lx.spawnedN(j.spawned.length)) : null
        ),
        hv(
          'span',
          { class: 'fp-side' },
          j.verdict
            ? hv(
                'span',
                { class: 'fp-verdict', data: { v: j.verdict } },
                lx.verdict[j.verdict] || j.verdict
              )
            : null,
          timeV(j, 'time'),
          statusV(rowStatus(j)),
          chevV(open, 'down')
        ),
        running && !open ? hv('span', { class: 'fp-live' }, liveLine(j, t())) : null
      );
      return hv(
        'div',
        {
          key: `job:${row.key}`,
          class: 'fp-job',
          data: { open: String(open), linked: linked ? 'true' : null, row: row.key },
        },
        rowBtn,
        open
          ? hv(
              'div',
              {
                key: 'detail',
                class: 'fp-detail',
                attrs: { role: 'region', 'aria-label': t().detailOf(FV.whereOf(j, lx)) },
              },
              { node: detailNodeFor(model, row, shown, label) }
            )
          : null
      );
    }

    function ghostRowV(agent, label, opts = {}) {
      const a = agent || {};
      return hv(
        'div',
        {
          key: `ghost:${opts.key || label}`,
          class: 'fp-job',
        },
        hv(
          'div',
          { class: 'fp-row is-ghost', attrs: { title: opts.note || L().state.predicted } },
          pxV(a.target),
          hv(
            'span',
            { class: 'fp-line1' },
            hv('span', { class: 'fp-label' }, label),
            hv('span', { class: 'fp-model' }, a.model ? shortModelLabel(a.model, a.effort) : '')
          ),
          hv('span', { class: 'fp-side' }, opts.note ? noteV(opts.note) : null)
        )
      );
    }

    const parV = (key, rows) =>
      hv(
        'div',
        { key, class: 'fp-par', attrs: { role: 'group', 'aria-label': L().parallel } },
        rows
      );

    function orchRowsV(model, st) {
      const lx = L();
      const roster = st.roster || [];
      const leadRow = st.rows.find((r) => r.job.role === 'lead');
      const order = (r) => {
        const i = roster.findIndex((w) => w.name === r.job.role);
        return i < 0 ? roster.length : i;
      };
      // Roster order first, so rows never trade places when start times tie.
      const workerRows = st.rows.filter((r) => r.job.worker).sort((a, b) => order(a) - order(b));
      const names = new Set(workerRows.map((r) => r.job.role));
      const note = st.state === 'running' ? lx.notDispatched : lx.neverDispatched;
      const ghosts =
        st.state === 'predicted' || st.state === 'skipped'
          ? roster.map((w) => ghostRowV(w.agent, w.name, { key: `w:${w.name}` }))
          : roster
              .filter((w) => !names.has(w.name))
              .map((w) => ghostRowV(w.agent, w.name, { key: `w:${w.name}`, note }));
      const roleCounts = new Map();
      for (const r of workerRows) roleCounts.set(r.job.role, (roleCounts.get(r.job.role) || 0) + 1);
      const roleSeen = new Map();
      const activeWorkers = workerRows.map((r) => {
        if ((roleCounts.get(r.job.role) || 1) <= 1) return jobRowV(model, r);
        const idx = (roleSeen.get(r.job.role) || 0) + 1;
        roleSeen.set(r.job.role, idx);
        return jobRowV(model, r, { label: `${r.job.role} #${idx}` });
      });
      const workers = [...activeWorkers, ...ghosts];
      return [
        leadRow ? jobRowV(model, leadRow) : ghostRowV(st.lead, lx.lead),
        workers.length ? parV('workers', workers) : null,
      ];
    }

    function synthRowsV(model, st) {
      const lx = L();
      const analystRows = st.rows.filter((r) => r.job.role !== 'synthesizer');
      const synthRow = st.rows.find((r) => r.job.role === 'synthesizer');
      const planned = st.analysts || [];
      const analysts = analystRows.map((r, i) => jobRowV(model, r, { label: lx.analystN(i + 1) }));
      for (let i = analystRows.length; i < planned.length; i += 1) {
        analysts.push(ghostRowV(planned[i], lx.analystN(i + 1)));
      }
      return [
        analysts.length ? parV('analysts', analysts) : null,
        synthRow ? jobRowV(model, synthRow) : ghostRowV(st.synthesizer, lx.synthesizer),
      ];
    }

    // The round that must come next in a live refine loop: a fix is always rechecked, and a
    // "revise" verdict under the cap is always fixed. Showing it early means the real row takes
    // over an existing slot instead of pushing everything below it down.
    function nextRoundV(model, st) {
      const lx = L();
      const last = st.rows.length ? st.rows[st.rows.length - 1].job : null;
      const r = last && FV.roundOf(last.stage);
      if (!r || model.flow.status !== 'running') return null;
      const lastOf = (kind) =>
        [...st.rows].reverse().find((x) => FV.roundOf(x.job.stage)?.kind === kind)?.job;
      const asAgent = (j) => j && { target: j.target, model: j.model, effort: j.effort };
      const key = `${st.name}:next`;
      if (r.kind === 'fix') {
        return ghostRowV(asAgent(lastOf('eval')) || st.evaluator, lx.recheckN(r.n), { key });
      }
      const max = Number.isFinite(st.max) ? st.max : 2;
      if (last.status === 'running' || last.verdict !== 'revise' || r.n >= max) return null;
      return ghostRowV(asAgent(lastOf('fix')) || st.fixer, lx.fixN(r.n + 1), { key });
    }

    function stageRowsV(model, st) {
      const lx = L();
      if (st.kind === 'refine') {
        return st.rows.length
          ? [...st.rows.map((r) => jobRowV(model, r)), nextRoundV(model, st)]
          : [ghostRowV(st.evaluator, lx.initialCheck)];
      }
      if (st.kind === 'orchestrate') return orchRowsV(model, st);
      if (st.kind === 'synthesize') return synthRowsV(model, st);
      if (!st.rows.length) {
        const agent = st.agent || null;
        const label =
          st.kind === 'continue'
            ? lx.continueLabel
            : lx.roles[agent && agent.role] || (agent && agent.role) || st.name;
        return [ghostRowV(agent, label)];
      }
      return st.rows.map((r) => jobRowV(model, r));
    }

    const stageCls = (s) =>
      `fp-stage${s === 'predicted' ? ' is-ghost' : ''}${s === 'skipped' ? ' is-skipped' : ''}`;
    const stageSideV = (s) =>
      s === 'predicted'
        ? hv('span', { class: 'fp-sside' }, L().predicted)
        : s === 'skipped'
          ? hv('span', { class: 'fp-sside' }, L().skipped)
          : null;

    function stageV(model, st, pending) {
      const summary = FV.stageSummary(model, st, L());
      return hv(
        'li',
        {
          key: `stage:${st.name}`,
          class: stageCls(st.state),
          data: { next: pending ? 'pending' : null, state: st.state },
        },
        hv('span', {
          class: 'fp-glyph',
          attrs: { role: 'img', 'aria-label': L().state[st.state] || st.state },
          html: stageGlyphMarkup(st.state),
        }),
        hv(
          'div',
          { class: 'fp-shead' },
          hv('span', { class: 'fp-sname' }, st.name),
          hv(
            'span',
            { class: 'fp-ssum' },
            st.kind === 'continue' && summary
              ? [hv('span', { class: 'fp-ssum-icon', html: VEC.cont }), hv('span', null, summary)]
              : summary
          ),
          stageSideV(st.state)
        ),
        st.state === 'skipped' ? null : hv('div', { class: 'fp-jobs' }, stageRowsV(model, st))
      );
    }

    // Promise.all: stages that start together share one bracket.
    function parallelTierV(model, tier, pending) {
      const rows = tier.stages.map((s) => {
        if (s.kind === 'run' && s.rows.length <= 1) {
          const row = s.rows[0];
          if (row) return jobRowV(model, row, { label: s.name });
          return ghostRowV(s.agent, s.name);
        }
        return hv('div', { key: `sub:${s.name}`, class: 'fp-subrows' }, stageRowsV(model, s));
      });
      const name = tier.stages.map((s) => s.name).join(state.lang === 'zh' ? '、' : ', ');
      return hv(
        'li',
        {
          key: `tier:${name}`,
          class: stageCls(tier.state),
          data: { next: pending ? 'pending' : null },
        },
        hv('span', {
          class: 'fp-glyph',
          attrs: { role: 'img', 'aria-label': L().state[tier.state] || tier.state },
          html: stageGlyphMarkup(tier.state),
        }),
        hv(
          'div',
          { class: 'fp-shead' },
          hv('span', { class: 'fp-sname' }, name),
          hv('span', { class: 'fp-ssum' }, L().parallel),
          stageSideV(tier.state)
        ),
        tier.state === 'skipped' ? null : hv('div', { class: 'fp-jobs' }, parV('par', rows))
      );
    }

    function stagesV(model) {
      const tiers = model.tiers;
      return hv(
        'ol',
        { key: 'stages', class: 'fp-stages', attrs: { 'aria-label': t().stagesOf(model.name) } },
        tiers.map((tier, i) => {
          const next = tiers[i + 1];
          const pending = Boolean(next) && (next.state === 'predicted' || next.state === 'skipped');
          return tier.stages.length > 1
            ? parallelTierV(model, tier, pending)
            : stageV(model, tier.stages[0], pending);
        })
      );
    }

    function stopButtonV(flow) {
      const tr = t();
      const id = flow.id;
      if (state.canceling.has(id)) {
        return hv(
          'button',
          {
            key: 'stop',
            class: 'cospan-btn is-danger fp-stop',
            attrs: { type: 'button', 'aria-disabled': 'true' },
          },
          tr.cancelingBtn
        );
      }
      const confirming = state.stopConfirm.has(id);
      return hv(
        'button',
        {
          key: 'stop',
          class: `cospan-btn is-danger fp-stop${confirming ? ' is-confirm' : ''}`,
          attrs: { type: 'button', title: confirming ? tr.stopConfirmTip : tr.stopTip },
          onclick: () =>
            armTwoStep(
              state.stopConfirm,
              id,
              () => void handleCancel(id),
              () => renderPage()
            ),
        },
        confirming ? null : hv('span', { class: 'fp-chip-icon is-stop', html: VEC.stop }),
        hv('span', null, confirming ? tr.stopConfirm : tr.stopFlow)
      );
    }

    function deleteFlowButtonV(flow) {
      if (!canDelete()) return null;
      const tr = t();
      const id = flow.id;
      if (state.deleting.has(id)) {
        return hv(
          'button',
          {
            key: 'del',
            class: 'cospan-btn is-quiet fp-stop',
            attrs: { type: 'button', 'aria-disabled': 'true' },
          },
          tr.deletingBtn
        );
      }
      const confirming = state.deleteConfirm.has(id);
      return hv(
        'button',
        {
          key: 'del',
          class: `cospan-btn is-quiet fp-stop${confirming ? ' is-confirm' : ''}`,
          attrs: {
            type: 'button',
            title: confirming ? tr.deleteFlowConfirmTip : tr.deleteTip,
          },
          onclick: () => armOrDelete(id),
        },
        confirming ? null : hv('span', { class: 'fp-chip-icon', html: VEC.trash }),
        hv('span', null, confirming ? tr.deleteConfirm : tr.deleteBtn)
      );
    }

    function pageHeadV(model) {
      const tr = t();
      const flow = model.flow;
      const running = flow.status === 'running';
      const title = flow.prompt_preview || (flow.placeholder ? L().unknownFlow : flow.id);
      const ago = formatTimeTag(flow.finished_at || flow.started_at, tr);
      const dur = formatClockDuration(flow.elapsed_ms);
      const time = running
        ? timeV(flow, 'time')
        : hv(
            'span',
            { key: 'time', class: 'fp-when' },
            ago ? hv('span', { class: 'cospan-time-tag' }, ago) : null,
            hv(
              'span',
              { class: 'cospan-dur', attrs: { title: tr.took(dur) } },
              hv('span', { class: 'cospan-dur-icon', html: VEC.clock }),
              hv('span', null, dur)
            )
          );
      return hv(
        'header',
        { key: 'head', class: 'fp-head' },
        hv('span', { class: 'fp-tile', html: pixelIconMarkup('flow') }),
        hv(
          'div',
          { class: 'fp-head-main' },
          hv('h2', { class: 'fp-title', attrs: { title } }, title),
          hv(
            'div',
            { class: 'fp-sub' },
            hv('span', { key: 'name', class: 'fp-flow-name' }, model.name),
            time,
            hv('span', {
              key: 'status',
              class: 'cospan-status',
              html: statusMarkup(model.blocked && !running ? 'attention' : flow.status),
            }),
            running ? (!flow.placeholder ? stopButtonV(flow) : null) : deleteFlowButtonV(flow)
          )
        )
      );
    }

    const mdNodes = new Map();
    function mdNodeFor(key, text) {
      const cached = mdNodes.get(key);
      if (cached && cached.text === text) return cached.node;
      const node = renderFormattedMarkdown(text);
      mdNodes.set(key, { text, node });
      return node;
    }

    // The flow page reuses the job Q/A card: same well/sheet, same single expand bar.
    function qaCardV({ key, kind, label, text, long }) {
      const tr = t();
      const blockKey = `page:${state.view}:${key}`;
      const copyKey = `copy:${blockKey}`;
      const copied = state.copiedKeys.has(copyKey);
      const isLong =
        long !== undefined
          ? long
          : kind === 'reply'
            ? isLongBlock(text, 6, 280)
            : isLongBlock(text, 3, 150);
      const open = state.expandedBlocks.has(blockKey);
      const toggle = () => {
        if (open) {
          state.expandedBlocks.delete(blockKey);
          const vp = pageScrollEl.querySelector(`[data-qa="${key}"] .cospan-qa-viewport`);
          if (vp) vp.scrollTop = 0;
        } else state.expandedBlocks.add(blockKey);
        renderPage();
      };
      const copy = () =>
        void copyTextSafe(text).then((ok) => {
          if (ok && !state.destroyed) markCopied(copyKey);
        });
      return hv(
        'section',
        { key, class: 'cospan-qa-card', data: { kind, qa: key } },
        hv(
          'div',
          { class: 'cospan-qa-head' },
          hv(
            'span',
            { class: 'cospan-qa-badge' },
            hv('span', {
              class: 'cospan-qa-glyph',
              data: { kind },
              html: kind === 'reply' ? VEC.reply : VEC.query,
            }),
            hv('span', null, label)
          ),
          hv(
            'div',
            { class: 'cospan-qa-actions' },
            hv(
              'button',
              {
                class: 'cospan-link-btn',
                data: { copied: String(copied) },
                attrs: { type: 'button' },
                onclick: copy,
              },
              copied ? tr.copiedInline : tr.copyText
            )
          )
        ),
        hv(
          'div',
          {
            key: 'vp',
            class: 'cospan-qa-viewport',
            data: { kind, state: !isLong ? 'short' : open ? 'expanded' : 'collapsed' },
          },
          { node: mdNodeFor(`${state.view}:${key}`, text) }
        ),
        isLong
          ? hv(
              'button',
              {
                key: 'bar',
                class: 'cospan-expand-bar',
                attrs: { type: 'button', 'aria-expanded': String(open) },
                onclick: toggle,
              },
              open ? `${tr.collapseText} ▴` : `${tr.expandText} ▾`
            )
          : null
      );
    }

    function pageResultV(model, detail) {
      const tr = t();
      const lx = L();
      const flow = model.flow;
      if (flow.status === 'running') return null;
      if (model.blocked) {
        const j = model.blocked;
        const key = rowKeyFor(model, j);
        return hv(
          'section',
          {
            key: 'result',
            class: 'fp-result is-blocked',
            attrs: { 'aria-label': lx.state.blocked },
          },
          hv('div', { class: 'fp-result-label' }, lx.posBlocked(FV.whereOf(j, lx))),
          j.summary ? hv('div', { class: 'fp-result-text' }, j.summary) : null,
          key
            ? hv(
                'button',
                {
                  key: 'goto',
                  class: 'fp-result-link',
                  attrs: { type: 'button' },
                  onclick: () => revealRow(flow.id, key),
                },
                hv('span', null, tr.viewJob(FV.jobLabel(j, lx))),
                hv('span', { class: 'fp-link-chev', html: VEC.chevron })
              )
            : null
        );
      }
      const failed = statusKey(flow.status) === 'error' || statusKey(flow.status) === 'canceled';
      if (failed) {
        const label = statusKey(flow.status) === 'error' ? tr.flowFailed : tr.flowStopped;
        const reason = (detail && detail.job && detail.job.reason) || flow.reason || '';
        return hv(
          'section',
          {
            key: 'result',
            class: `fp-result${statusKey(flow.status) === 'error' ? ' is-blocked' : ''}`,
          },
          hv('div', { class: 'fp-result-label' }, label),
          reason ? hv('div', { class: 'fp-result-text' }, reason) : null
        );
      }
      if (flow.placeholder) return null;
      const text = stripFlowFooter(detail && detail.result_text);
      if (!text && !detailInflight.has(flow.id)) return null;
      return qaCardV({
        key: 'result',
        kind: 'reply',
        label: tr.resultLabel,
        text: text || tr.loadingDetail,
        long: text ? undefined : false,
      });
    }

    function pageFootV(model, detail) {
      const tr = t();
      const flow = model.flow;
      const input = (detail && detail.prompt) || flow.prompt_preview || '';
      const insert = canInsert();
      const copyKey = `trace:${flow.id}`;
      const copied = state.copiedKeys.has(copyKey);
      const draft = jobActionText(flow, 'trace');
      return hv(
        'footer',
        { key: 'foot', class: 'fp-foot' },
        input ? qaCardV({ key: 'task', kind: 'query', label: tr.taskText, text: input }) : null,
        hv(
          'div',
          { key: 'meta', class: 'fp-foot-row' },
          flow.caller_match
            ? hv('span', { key: 'session', class: 'cospan-meta-chip is-session' }, tr.thisSession)
            : null,
          flow.worktree_name
            ? hv(
                'span',
                {
                  key: 'wt',
                  class: 'cospan-meta-chip is-worktree cospan-mono',
                  attrs: { title: flow.workspace_root || flow.worktree_name },
                },
                hv('span', { class: 'fp-chip-icon', html: VEC.branch }),
                hv('span', null, flow.worktree_name)
              )
            : null,
          hv(
            'span',
            { key: 'id', class: 'cospan-id-chip cospan-mono', attrs: { title: flow.id } },
            flow.id
          ),
          flow.placeholder
            ? null
            : hv(
                'button',
                {
                  key: 'copy',
                  class: 'cospan-btn',
                  data: { done: String(copied) },
                  attrs: { type: 'button', title: draft },
                  onclick: () => void triggerDraftOrCopy(draft, copyKey),
                },
                copied
                  ? insert
                    ? tr.insertedInline
                    : tr.copiedInline
                  : insert
                    ? tr.traceInsert
                    : tr.traceCopy
              )
        )
      );
    }

    function awarenessV() {
      const tr = t();
      const others = state.groups.top.filter((j) => j.id !== state.view);
      const runningN = others.filter((j) => j.status === 'running').length;
      const ended = [...state.entered]
        .map((id) => others.find((j) => j.id === id))
        .filter((j) => j && j.status !== 'running');
      const alerts = ended.filter((j) =>
        ['attention', 'error'].includes(statusKey(j.status))
      ).length;
      const calm = ended.length - alerts;
      const parts = [];
      if (runningN) parts.push(tr.othersRunning(runningN));
      if (calm) parts.push(tr.justEnded(calm));
      const sep = state.lang === 'zh' ? '，' : ', ';
      return hv(
        'span',
        { key: 'aware', class: 'fp-aware' },
        hv('span', null, parts.join(sep)),
        alerts
          ? hv('span', { class: 'is-alert' }, `${parts.length ? sep : ''}${tr.needAction(alerts)}`)
          : null
      );
    }

    function renderPage() {
      if (!state.view || state.destroyed) return;
      const flow = topItem(state.view);
      if (!flow) {
        closePage();
        return;
      }
      const doc = typeof document !== 'undefined' ? document : null;
      const hadFocus = Boolean(
        doc && doc.activeElement && pageWrap.contains && pageWrap.contains(doc.activeElement)
      );
      const detail = state.details.get(flow.id) || null;
      const model = flowModelFor(flow);
      const tr = t();
      pageErrorBanner.hidden = !state.error;
      setText(pageErrorText, state.error || '');
      state.pageDetailIds = new Set();
      FV.patch(barEl, [
        hv(
          'button',
          {
            key: 'back',
            class: 'fp-back',
            attrs: { type: 'button', title: L().backTip },
            onclick: () => closePage(),
          },
          hv('span', { class: 'fp-back-icon', html: VEC.back }),
          hv('span', null, tr.tasksTitle)
        ),
        awarenessV(),
      ]);
      FV.patch(
        pageScrollEl,
        [
          pageHeadV(model),
          pageResultV(model, detail),
          stagesV(model),
          pageFootV(model, detail),
        ].filter(Boolean)
      );
      for (const id of [...flowDetailRecs.keys()]) {
        if (!state.pageDetailIds.has(id)) flowDetailRecs.delete(id);
      }
      if (hadFocus && !pageWrap.contains(doc.activeElement)) {
        const back = barEl.querySelector('.fp-back');
        if (back && typeof back.focus === 'function') back.focus({ preventScroll: true });
      }
      if (state.reveal) {
        const key = state.reveal;
        state.reveal = null;
        scrollToRow(key);
      }
    }

    // ───────────── list ─────────────
    function renderHeaderAndCaps() {
      const tr = t();
      const insert = canInsert();
      capChevron.dataset.open = String(state.capExpanded);
      capToggle.setAttribute('aria-expanded', String(state.capExpanded));
      setText(capSub, tr.capSub);
      zhOpt.dataset.active = String(state.lang === 'zh');
      enOpt.dataset.active = String(state.lang === 'en');
      langBtn.title = tr.langTip;
      capBody.hidden = !state.capExpanded;

      if (state.capExpanded) {
        const nextCapGridSig = JSON.stringify([
          state.lang,
          insert,
          [...state.copiedKeys].filter((k) => k.startsWith('cap:')),
        ]);
        if (capGridSig !== nextCapGridSig) {
          capGridSig = nextCapGridSig;
          capGrid.textContent = '';
          const caps = ['agy', 'codex', 'claude', 'dsh', 'grok', 'acpx', 'flow'];
          for (const id of caps) {
            const cmd = `/cospan-${id}`;
            const copyKey = `cap:${id}`;
            const copied = state.copiedKeys.has(copyKey);
            const item = el('button', 'cospan-cap-item');
            item.type = 'button';
            item.dataset.copied = String(copied);
            const icon = el('span', 'cospan-cap-icon');
            icon.appendChild(svgNode(pixelIconMarkup(id)));
            const cmdRow = el('span', 'cospan-cap-cmd cospan-mono');
            cmdRow.appendChild(el('span', '', cmd));
            if (copied) {
              const doneTag = el('span', 'cospan-cap-copied');
              doneTag.append(
                svgNode(CHECK_INLINE_SVG),
                el('span', '', insert ? tr.insertedInline : tr.copiedInline)
              );
              cmdRow.appendChild(doneTag);
            }
            item.append(icon, cmdRow);
            item.addEventListener('click', () => void triggerDraftOrCopy(`${cmd} `, copyKey));
            capGrid.appendChild(item);
          }
          capHintRow.textContent = insert ? tr.capHintInsert : tr.capHintCopy;
        }
      }

      setText(sectionTitleText, tr.tasksTitle);
      setText(sessionBtnText, tr.scopeSession);
      setText(allBtnText, tr.scopeAll);
      setText(sessionCountEl, state.sessionCount);
      runningDot.hidden = !state.running;
      runningDot.setAttribute('aria-label', tr.runningCount(state.running));
      segmented.setAttribute('aria-label', tr.scopeLabel);
      const inSession = state.scope === 'session';
      sessionRoots.hidden = !inSession || state.pinned.length < 2;
      if (!sessionRoots.hidden) {
        setText(sessionRoots, `${state.pinned[0].label} (+${state.pinned.length - 1})`);
        sessionRoots.title = state.pinned.map((repo) => repo.workspace_root).join('\n');
      }
      for (const [btn, active] of [
        [sessionBtn, inSession],
        [allBtn, !inSession],
      ]) {
        btn.dataset.active = String(active);
        btn.setAttribute('aria-selected', String(active));
        btn.tabIndex = active ? 0 : -1;
      }
      listEl.setAttribute('aria-labelledby', inSession ? sessionBtn.id : allBtn.id);

      refreshBtn.dataset.refreshing = String(state.manualRefreshing);
      refreshBtn.title = tr.refreshTip;
      refreshBtn.setAttribute('aria-label', tr.refreshTip);

      const scoped = state.groups.top;
      kindTabs.setAttribute('aria-label', tr.kindFilterTip);
      for (const k of kindBtns) {
        setText(k.label, tr.kindLabels[k.kind]);
        // "All" would only repeat the scope count above it.
        k.count.hidden = k.kind === 'all' || !inSession;
        setText(k.count, k.count.hidden ? '' : scoped.filter((j) => kindOf(j) === k.kind).length);
        k.btn.tabIndex = state.kind === k.kind ? 0 : -1;
        k.btn.dataset.active = String(state.kind === k.kind);
        k.btn.setAttribute('aria-selected', String(state.kind === k.kind));
      }
      errorBanner.hidden = !state.error;
      setText(errorBanner, state.error || '');
    }

    function emptyStateV() {
      const tr = t();
      const inSession = state.scope === 'session';
      if (!state.indexReady || (inSession && !state.sessionBoard)) return [];
      let title = inSession ? tr.emptySessionTitle : tr.emptyWorkspaceTitle;
      let sub = inSession ? '' : tr.emptyWorkspaceSub;
      let button = null;
      if (state.notice) {
        title = tr.waitingSessionTitle;
        sub = state.notice;
      } else if (state.groups.top.length) {
        title = tr.emptyKindTitle(state.kind);
        sub = tr.emptyKindSub;
        button = hv(
          'button',
          {
            class: 'cospan-action-btn',
            attrs: { type: 'button' },
            onclick: () => applyKindSelection('all'),
          },
          tr.showAllKinds(state.groups.top.length)
        );
      } else if (inSession && state.pages.size) {
        button = hv(
          'button',
          {
            class: 'cospan-action-btn',
            attrs: { type: 'button' },
            onclick: () => applyScopeSelection('all'),
          },
          tr.showAllRepos
        );
      }
      return [
        hv(
          'div',
          { key: 'empty', class: 'cospan-empty-state' },
          hv('div', { class: 'cospan-empty-title' }, title),
          sub && hv('div', { class: 'cospan-empty-sub' }, sub),
          button
        ),
      ];
    }

    function cardNodes(jobs, visible) {
      const nodes = [];
      for (const job of jobs) {
        if (state.kind !== 'all' && kindOf(job) !== state.kind) continue;
        visible.add(job.id);
        let rec = cardRecords.get(job.id);
        if (!rec) {
          rec = createCardRecord(job.id);
          cardRecords.set(job.id, rec);
        }
        updateCardRecord(rec, job);
        nodes.push(hv('article', { node: rec.card }));
      }
      return nodes;
    }

    function repoV(page, visible) {
      const tr = t();
      const { workspace_root: repo, label, running, total } = page.info;
      const open = page.wanted && Boolean(page.board);
      const header = hv(
        'button',
        {
          key: 'toggle',
          class: 'cospan-repo-toggle',
          attrs: {
            type: 'button',
            title: repo,
            'aria-label': [label, running && tr.runningCount(running), tr.totalCount(total)]
              .filter(Boolean)
              .join(', '),
            'aria-expanded': String(open),
            'aria-controls': page.id,
            'aria-busy': page.waiting ? 'true' : null,
          },
          onclick: () => toggleRepo(page),
        },
        chevV(open, 'right'),
        hv('span', { key: 'name', class: 'cospan-repo-name' }, label),
        running
          ? hv(
              'span',
              {
                key: 'running',
                class: 'cospan-repo-running',
              },
              statusV('running', 12),
              hv('span', null, running)
            )
          : null,
        hv(
          'span',
          {
            key: 'total',
            class: 'cospan-repo-total',
          },
          total
        )
      );
      const body = [];
      if (open) {
        body.push(...cardNodes(page.groups.top, visible));
        if (!body.length) {
          body.push(
            hv(
              'div',
              { key: 'hint', class: 'cospan-repo-hint' },
              state.kind === 'all' || !total
                ? tr.emptyRepo
                : page.board.remaining
                  ? tr.emptyPageKind(state.kind)
                  : tr.emptyKindTitle(state.kind)
            )
          );
        }
        const pager = (key, label, extra) =>
          hv(
            'button',
            {
              key,
              class: 'cospan-repo-page',
              attrs: { type: 'button' },
              onclick: () => void loadRepo(page, true, extra),
            },
            label
          );
        if (page.board.remaining || page.extra) {
          body.push(
            hv(
              'div',
              { key: 'pager', class: 'cospan-repo-pager' },
              page.board.remaining > 0
                ? pager('more', tr.showMore(page.board.remaining), page.extra + 10)
                : null,
              page.extra > 0 ? pager('less', tr.showLess, 0) : null
            )
          );
        }
      }
      return hv(
        'section',
        { key: 'repo:' + repo, class: 'cospan-repo', data: { repo } },
        header,
        hv(
          'div',
          { key: 'body', class: 'cospan-repo-body', attrs: { id: page.id, hidden: !open } },
          body
        )
      );
    }

    function renderAll() {
      const pages = [...state.pages.values()];
      const inSession = state.scope === 'session';
      const open = inSession ? [] : pages.filter((p) => p.wanted && p.board);
      state.jobs = inSession ? state.sessionBoard?.jobs || [] : open.flatMap((p) => p.board.jobs);
      state.groups = FV.groupBoardJobs(state.jobs);
      state.showRepoPills =
        inSession && new Set(state.jobs.map((j) => j.workspace_root).filter(Boolean)).size > 1;
      renderHeaderAndCaps();
      const visible = new Set();
      const nodes = inSession ? cardNodes(state.groups.top, visible) : [];
      if (!inSession) {
        let sawOther = false;
        for (const page of pages) {
          if (!page.info.pinned && !sawOther) {
            sawOther = true;
            nodes.push(hv('div', { key: 'divider', class: 'cospan-repo-divider' }, t().otherRepos));
          }
          nodes.push(repoV(page, visible));
        }
      }
      // When a live repo moves up, preserve the nested readers even on browsers
      // that reset scroll offsets when insertBefore reparents their section.
      const offsets = [];
      for (const [id, rec] of cardRecords) {
        if (!visible.has(id)) cardRecords.delete(id);
        else if (rec.detail) {
          for (const { viewport } of [rec.detail.queryCard, rec.detail.replyCard]) {
            if (viewport.scrollTop) offsets.push([viewport, viewport.scrollTop]);
          }
        }
      }
      const focus = document.activeElement;
      FV.patch(listEl, nodes.length ? nodes : emptyStateV());
      for (const [node, top] of offsets) if (node.scrollTop !== top) node.scrollTop = top;
      if (focus && listEl.contains(focus) && focus !== document.activeElement)
        focus.focus({ preventScroll: true });
      if (state.view) renderPage();
    }

    function isVisible() {
      if (state.destroyed || !state.intersecting) return false;
      if (typeof document !== 'undefined' && document.hidden) return false;
      if ('isConnected' in container && !container.isConnected) return false;
      if (
        typeof container.getClientRects === 'function' &&
        container.getClientRects().length === 0
      ) {
        return false;
      }
      return true;
    }

    function stopTimers() {
      if (state.pollTimer) {
        clearTimeout(state.pollTimer);
        state.pollTimer = null;
      }
      if (state.tickTimer) {
        clearInterval(state.tickTimer);
        state.tickTimer = null;
      }
    }

    function scheduleNextPoll() {
      if (state.pollTimer) {
        clearTimeout(state.pollTimer);
        state.pollTimer = null;
      }
      if (!isVisible()) {
        stopTimers();
        return;
      }
      const hasRunning = state.running > 0;
      state.pollTimer = setTimeout(
        () => {
          state.pollTimer = null;
          void refresh();
        },
        hasRunning ? RUNNING_POLL_MS : IDLE_POLL_MS
      );

      if (hasRunning && !state.tickTimer) {
        state.tickTimer = setInterval(() => {
          const nodes = root.querySelectorAll('[data-running-start]');
          for (const node of nodes) {
            const started = Date.parse(node.dataset.runningStart || '');
            if (Number.isFinite(started)) {
              setText(node, formatClockDuration(Date.now() - started));
            }
          }
        }, TICK_MS);
      } else if (!hasRunning && state.tickTimer) {
        clearInterval(state.tickTimer);
        state.tickTimer = null;
      }
    }

    function refreshDetails(prevStatuses) {
      const wanted = new Set([...state.expanded].filter((id) => cardRecords.has(id)));
      if (state.view) {
        wanted.add(state.view);
        for (const id of state.pageDetailIds) wanted.add(id);
      }
      for (const id of wanted) {
        const job = findJob(id);
        if (!job || job.placeholder) {
          state.detailQueued.delete(id);
          continue;
        }
        const prev = prevStatuses.get(id);
        if (
          !state.details.has(id) ||
          job.status === 'running' ||
          prev !== job.status ||
          state.detailQueued.has(id)
        ) {
          state.detailQueued.delete(id);
          void loadDetail(id, true);
        }
      }
    }

    function invalidateRequests() {
      generation++;
      state.inFlight = false;
      state.queuedRefresh = false;
      stopTimers();
      for (const page of state.pages.values()) {
        page.request = null;
        page.waiting = false;
      }
      opening.clear();
      detailInflight.clear();
      state.detailQueued.clear();
      state.canceling.clear();
      state.deleting.clear();
      clearConfirm(state.stopConfirm);
      clearConfirm(state.deleteConfirm);
    }

    function setRepoBoard(page, board) {
      // A retired page owns no drawers or outstanding reads. In particular, an
      // old response must not open a drawer again after a quick collapse/reopen.
      if (page.board && state.scope === 'all') {
        const keep = new Set(board?.jobs.map((j) => j.id));
        const removed = page.board.jobs.filter((job) => !keep.has(job.id));
        for (const { id } of removed) {
          state.expanded.delete(id);
          state.details.delete(id);
          detailInflight.delete(id);
          state.detailQueued.delete(id);
          state.pageExp.delete(id);
          flowDetailRecs.delete(id);
          state.expandedBlocks.delete(id + ':q');
          state.expandedBlocks.delete(id + ':r');
          state.expandedBlocks.delete('files:' + id);
          clearConfirm(state.deleteConfirm, id);
          clearConfirm(state.stopConfirm, id);
          for (const [key, intent] of opening) if (intent.jobId === id) opening.delete(key);
        }
      }
      page.board = board;
      page.groups = board ? FV.groupBoardJobs(board.jobs) : null;
    }

    function collapseRepo(page) {
      page.wanted = false;
      page.request = null;
      page.waiting = false;
      setRepoBoard(page, null);
      page.extra = 0;
    }

    function toggleRepo(page) {
      page.manual = !(page.wanted && (page.board || page.request));
      if (!page.manual) {
        collapseRepo(page);
        renderAll();
      } else {
        page.wanted = true;
        void loadRepo(page, true);
      }
    }

    function updateRepoIndex(index) {
      state.sessionCount = index.session_count || 0;
      state.notice = index.notice || '';
      state.indexReady = true;
      const repos = index.repos;
      state.pinned = repos.filter((repo) => repo.pinned);
      if (state.pinned[0]?.workspace_root) state.workspace = state.pinned[0].workspace_root;
      state.running = repos.reduce((n, repo) => n + repo.running, 0);
      const next = new Map();
      for (const info of repos) {
        const page = state.pages.get(info.workspace_root) || {
          id: boardId + '-repo-' + ++repoSerial,
          extra: 0,
          manual: null,
        };
        page.info = info;
        page.initialLimit = info.pinned && !info.running && state.running ? 5 : 8;
        // Finish reading a flow or an open Q&A even if its last job just stopped.
        const reading = page.groups?.top.some(
          (j) => j.id === state.view || state.expanded.has(j.id)
        );
        page.wanted = page.manual ?? Boolean(info.pinned || info.running || reading);
        if (!page.wanted) collapseRepo(page);
        next.set(info.workspace_root, page);
      }
      for (const [repo, page] of state.pages) if (!next.has(repo)) collapseRepo(page);
      state.pages = next;
    }

    function loadRepo(page, interactive = false, extra = page.request?.extra ?? page.extra) {
      if (!page.wanted) return;
      if (!page.info.total && !page.info.running) {
        page.request = null;
        page.waiting = false;
        page.extra = 0;
        setRepoBoard(page, { jobs: [], remaining: 0 });
        if (interactive) renderAll();
        return;
      }
      const limit = page.initialLimit + extra;
      const focusId =
        state.view && page.groups?.top.some((job) => job.id === state.view) ? state.view : null;
      if (page.request?.limit === limit && page.request.focusId === focusId)
        return page.request.promise;
      const version = generation;
      const repo = page.info.workspace_root;
      const request = { limit, extra, focusId };
      page.request = request;
      const current = () =>
        isCurrent(version) &&
        state.scope === 'all' &&
        state.pages.get(repo) === page &&
        page.request === request;
      // Keep the disclosure closed until its real rows arrive. Slow local reads
      // signal busy on the existing header, without adding a loading row.
      const timer =
        !page.board &&
        setTimeout(() => {
          if (current() && isVisible()) {
            page.waiting = true;
            renderAll();
          }
        }, OPEN_WAIT_MS);
      request.promise = (async () => {
        try {
          const options = { scope: 'all', repo, limit };
          if (focusId) options.focusId = focusId;
          const board = await adapter.fetchBoard(options);
          if (current()) {
            page.extra = extra;
            setRepoBoard(page, board);
          }
        } catch (err) {
          if (current()) setError(err.message);
        } finally {
          clearTimeout(timer);
          if (current()) {
            page.waiting = false;
            page.request = null;
            if (interactive) renderAll();
          }
        }
      })();
      return request.promise;
    }

    async function refresh(refreshOpts) {
      if (state.destroyed || !adapter) return;
      if (!refreshOpts?.force && !isVisible()) {
        stopTimers();
        return;
      }
      if (state.inFlight) {
        state.queuedRefresh = true;
        return;
      }
      clearTimeout(state.pollTimer);
      state.pollTimer = null;
      state.inFlight = true;
      let version = generation;
      const prevStatuses = new Map(state.jobs.map((j) => [j.id, j.status]));
      try {
        const index = await adapter.fetchRepos();
        if (!isCurrent(version) || !isVisible()) return;
        state.error = '';
        updateRepoIndex(index);
        const defaultScope = state.sessionCount ? 'session' : 'all';
        if (!state.userPinnedScope && !state.view && state.scope !== defaultScope) {
          invalidateRequests();
          state.scope = defaultScope;
          state.inFlight = true;
          version = generation;
        }
        renderAll();
        if (state.scope === 'session') {
          const board = await adapter.fetchBoard({ scope: 'session' });
          if (!isCurrent(version)) return;
          state.sessionBoard = board;
          state.workspace = board.workspace || state.workspace;
          state.notice = board.notice || state.notice;
        } else {
          await Promise.all([...state.pages.values()].map((page) => loadRepo(page)));
        }
        if (!isCurrent(version)) return;
        renderAll();
        if (isVisible()) refreshDetails(prevStatuses);
      } catch (err) {
        if (isCurrent(version)) setError(err.message);
      } finally {
        if (isCurrent(version)) {
          state.inFlight = false;
          if (state.queuedRefresh && isVisible()) {
            state.queuedRefresh = false;
            void refresh();
          } else {
            state.queuedRefresh = false;
            scheduleNextPoll();
          }
        }
      }
    }

    async function handleManualRefresh() {
      if (state.destroyed || state.manualRefreshing) return;
      state.manualRefreshing = true;
      renderHeaderAndCaps();
      const minSpin = new Promise((resolve) => setTimeout(resolve, 560));
      try {
        await Promise.all([refresh({ force: true }), minSpin]);
      } finally {
        if (!state.destroyed) {
          state.manualRefreshing = false;
          renderHeaderAndCaps();
        }
      }
    }

    function onVisibilityChange() {
      if (state.destroyed) return;
      if (!isVisible()) {
        stopTimers();
      } else if (!state.pollTimer && !state.inFlight) {
        void refresh();
      }
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    let observer = null;
    if (typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver((entries) => {
        const last = entries && entries[entries.length - 1];
        if (!last) return;
        state.intersecting = last.isIntersecting;
        if (last.isIntersecting) onVisibilityChange();
        else stopTimers();
      });
      observer.observe(container);
    }

    const unsubscribe =
      adapter && adapter.subscribe
        ? adapter.subscribe((update) => {
            if (state.destroyed) return;
            invalidateRequests();
            if (update?.workspaceLabel !== undefined) state.workspace = update.workspaceLabel || '';
            if (update?.sessionId !== undefined && update.sessionId !== state.callerSessionId) {
              state.callerSessionId = update.sessionId || null;
              state.userPinnedScope = false;
            }
            state.pages.clear();
            state.pinned = [];
            state.sessionBoard = null;
            state.sessionCount = 0;
            state.running = 0;
            state.indexReady = false;
            state.notice = state.error = '';
            state.expanded.clear();
            state.expandedBlocks.clear();
            state.details.clear();
            state.attemptSel.clear();
            state.pageExp.clear();
            if (state.view) closePage();
            renderAll();
            if (isVisible()) void refresh();
          })
        : null;

    renderAll();
    if (isVisible()) void refresh();

    return {
      refresh,
      setScope(nextScope) {
        applyScopeSelection(nextScope);
      },
      openFlow(flowId) {
        if (topItem(flowId)) openPage(flowId);
      },
      destroy() {
        state.destroyed = true;
        stopTimers();
        clearConfirm(state.stopConfirm);
        clearConfirm(state.deleteConfirm);
        mdNodes.clear();
        if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
          document.removeEventListener('visibilitychange', onVisibilityChange);
        }
        if (observer) observer.disconnect();
        if (typeof unsubscribe === 'function') unsubscribe();
        container.textContent = '';
      },
    };
  }

  return { mount };
})();

if (typeof globalThis !== 'undefined') {
  globalThis.CospanBoard = CospanBoard;
}
