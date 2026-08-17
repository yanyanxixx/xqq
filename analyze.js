'use strict';
/*
 * 客服工单趋势分析工具
 * 用法：node analyze.js
 * 输入：task5_tickets.json（同目录）
 * 输出：analysis_result.json / report.md / dashboard.html（同目录）
 * 零依赖，仅使用 Node 内置模块。所有路径均基于脚本所在目录（相对、可移植）。
 */
const fs = require('fs');
const path = require('path');

const DIR = __dirname;
const read = (name) => fs.readFileSync(path.join(DIR, name), 'utf8');
const write = (name, content) => fs.writeFileSync(path.join(DIR, name), content, 'utf8');

/* ---------------- 加载与解析 ---------------- */
const tickets = JSON.parse(read('task5_tickets.json'));
tickets.forEach((t) => {
  t._date = t.created_at.slice(0, 10);       // YYYY-MM-DD
  t._dt = new Date(t.created_at.replace(' ', 'T'));
  t._hour = +t.created_at.slice(11, 13);
  t._weekday = t._dt.getDay();               // 0=周日
});
tickets.sort((a, b) => a.created_at.localeCompare(b.created_at));

const DAY_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/* ---------------- 通用工具 ---------------- */
const sum = (arr) => arr.reduce((s, x) => s + x, 0);
const avg = (arr) => (arr.length ? sum(arr) / arr.length : 0);
const median = (arr) => {
  const a = [...arr].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;
const pct = (a, b) => (b ? (a / b) * 100 : 0);
const pearson = (xs, ys) => {
  const n = xs.length;
  if (n < 2) return 0;
  const mx = avg(xs), my = avg(ys);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  if (!sxx || !syy) return 0;
  return sxy / Math.sqrt(sxx * syy);
};

/* ============================================================
 * 维度 1：时间趋势
 * ============================================================ */
const dates = [...new Set(tickets.map((t) => t._date))].sort();
const daily = dates.map((d) => {
  const dayTickets = tickets.filter((t) => t._date === d);
  return {
    date: d,
    weekday: DAY_CN[dayTickets[0]._weekday],
    count: dayTickets.length,
    payment: dayTickets.filter((t) => t.category === '支付问题').length,
    refund: dayTickets.filter((t) => t.category === '退款退货').length,
    highPriority: dayTickets.filter((t) => t.priority === '高').length,
    avgSat: r2(avg(dayTickets.map((t) => t.satisfaction))),
  };
});
const firstHalf = daily.slice(0, Math.ceil(daily.length / 2));
const secondHalf = daily.slice(Math.ceil(daily.length / 2));
const dailyTrend = {
  totalDays: daily.length,
  total: tickets.length,
  avgDaily: r2(tickets.length / daily.length),
  peak: daily.reduce((a, b) => (b.count > a.count ? b : a)),
  firstHalfAvg: r2(avg(firstHalf.map((d) => d.count))),
  secondHalfAvg: r2(avg(secondHalf.map((d) => d.count))),
  secondHalfPayment: sum(secondHalf.map((d) => d.payment)),
  firstHalfPayment: sum(firstHalf.map((d) => d.payment)),
};

/* ============================================================
 * 维度 2：分类分布
 * ============================================================ */
const categories = [...new Set(tickets.map((t) => t.category))];
const catStats = categories
  .map((c) => {
    const ts = tickets.filter((t) => t.category === c);
    return {
      category: c,
      count: ts.length,
      share: r2(pct(ts.length, tickets.length)),
      avgResolution: r2(avg(ts.map((t) => t.resolution_time_hours))),
      medianResolution: r2(median(ts.map((t) => t.resolution_time_hours))),
      avgSatisfaction: r2(avg(ts.map((t) => t.satisfaction))),
      unresolved: ts.filter((t) => !t.is_resolved).length,
      highPriority: ts.filter((t) => t.priority === '高').length,
    };
  })
  .sort((a, b) => b.count - a.count);

/* ============================================================
 * 维度 3：优先级 / 渠道 / 满意度分布
 * ============================================================ */
const priorityStats = ['高', '中', '低'].map((p) => {
  const ts = tickets.filter((t) => t.priority === p);
  return {
    priority: p,
    count: ts.length,
    share: r2(pct(ts.length, tickets.length)),
    avgSatisfaction: r2(avg(ts.map((t) => t.satisfaction))),
    avgResolution: r2(avg(ts.map((t) => t.resolution_time_hours))),
  };
});

const channelStats = [...new Set(tickets.map((t) => t.channel))]
  .map((c) => {
    const ts = tickets.filter((t) => t.channel === c);
    return {
      channel: c,
      count: ts.length,
      share: r2(pct(ts.length, tickets.length)),
      avgSatisfaction: r2(avg(ts.map((t) => t.satisfaction))),
      avgResolution: r2(avg(ts.map((t) => t.resolution_time_hours))),
    };
  })
  .sort((a, b) => b.count - a.count);

const satDist = [5, 4, 3, 2, 1].map((s) => ({
  score: s,
  count: tickets.filter((t) => t.satisfaction === s).length,
}));

/* 处理时长分桶 */
const resBuckets = [
  { label: '≤1小时', min: 0, max: 1 },
  { label: '1–6小时', min: 1, max: 6 },
  { label: '6–24小时', min: 6, max: 24 },
  { label: '24–72小时', min: 24, max: 72 },
  { label: '>72小时', min: 72, max: Infinity },
].map((b) => ({
  ...b,
  count: tickets.filter((t) => t.resolution_time_hours >= b.min && t.resolution_time_hours < b.max).length,
}));
resBuckets[resBuckets.length - 1].count = tickets.filter((t) => t.resolution_time_hours >= 72).length;

/* ============================================================
 * 维度 4：整体概览 KPI
 * ============================================================ */
const allSat = tickets.map((t) => t.satisfaction);
const allRes = tickets.map((t) => t.resolution_time_hours);
const unresolved = tickets.filter((t) => !t.is_resolved);
const overview = {
  total: tickets.length,
  dateFrom: dates[0],
  dateTo: dates[dates.length - 1],
  avgSatisfaction: r2(avg(allSat)),
  medianSatisfaction: median(allSat),
  avgResolution: r2(avg(allRes)),
  medianResolution: r2(median(allRes)),
  unresolvedCount: unresolved.length,
  unresolvedRate: r2(pct(unresolved.length, tickets.length)),
  highPriorityCount: tickets.filter((t) => t.priority === '高').length,
  highPriorityRate: r2(pct(tickets.filter((t) => t.priority === '高').length, tickets.length)),
  categoriesCount: categories.length,
};

/* ============================================================
 * 维度 5：关联关系
 * ============================================================ */
const correlation = {
  resolutionVsSatisfaction: r2(pearson(allRes, allSat)),
  // 按处理时长分组的平均满意度（观察单调性）
  byBucket: resBuckets.map((b) => {
    const ts = tickets.filter((t) => t.resolution_time_hours >= b.min && t.resolution_time_hours < b.max);
    return { label: b.label, avgSatisfaction: r2(avg(ts.map((t) => t.satisfaction))), count: ts.length };
  }),
  unresolvedAvgSat: r2(avg(unresolved.map((t) => t.satisfaction))),
  resolvedAvgSat: r2(avg(tickets.filter((t) => t.is_resolved).map((t) => t.satisfaction))),
};

/* ============================================================
 * 维度 6：异常检测（规则 + 关键词聚类）
 * ============================================================ */
// 反复出现的问题簇（正则聚类）
const clusters = [
  {
    key: '重复/多扣款',
    test: /重复扣款|扣了两次|扣了两|两个都扣|多扣了|又出现重复/,
    scope: (t) => t.category === '支付问题',
  },
  {
    key: '支付成功但订单异常',
    test: /(扣款|支付|付款)成功/,
    scope: (t) => /订单|未支付|没生成|待支付|没成功|取消|没收到订单/.test(t.description),
  },
  {
    key: '退款/退运费迟迟未到账',
    test: /还没退|未退|还在.*处理|审核中|没退|没给|一周|一星期|还没收到/,
    scope: (t) => t.category === '退款退货',
  },
  {
    key: '物流长时间无更新/未发货',
    test: /没.*更新|未发货|没发货|三天|四天|五天|没收到|被退回/,
    scope: (t) => t.category === '物流查询',
  },
  {
    key: '机器人/客服体验差',
    test: /机器人|客服态度|等了\d+分钟|问了三遍|重复回复|同样的话/,
    scope: (t) => t.category === '投诉' || t.category === '退款退货',
  },
].map((c) => {
  const matched = tickets.filter((t) => c.test.test(t.description) && c.scope(t));
  return {
    ...c,
    count: matched.length,
    tickets: matched.map((t) => t.ticket_id),
    avgSatisfaction: r2(avg(matched.map((t) => t.satisfaction))),
  };
});

const anomalies = [];

// 异常 1：支付问题激增且集中爆发
{
  const pay = catStats.find((c) => c.category === '支付问题');
  const payDup = clusters.find((c) => c.key === '重复/多扣款');
  const payMismatch = clusters.find((c) => c.key === '支付成功但订单异常');
  if (pay && pay.share >= 25 && dailyTrend.secondHalfPayment > dailyTrend.firstHalfPayment) {
    anomalies.push({
      id: 'A1',
      severity: 'critical',
      title: '支付问题高发且持续恶化',
      category: '支付问题',
      evidence: [
        `支付问题共 ${pay.count} 单，占比 ${pay.share}%（全部分类第一）`,
        `后半段（${secondHalf[0].date} 起）支付类共 ${dailyTrend.secondHalfPayment} 单，较前半段 ${dailyTrend.firstHalfPayment} 单明显上升`,
        `6/11 单日支付类达 ${daily[daily.length - 1].payment} 单，为分析期峰值`,
        `其中“重复/多扣款”反复出现 ${payDup.count} 次（${payDup.tickets.join('、')}），T046 明确提到“上个月也有过”`,
      ],
      basis: '分类占比超 25% 且后半段数量较前半段翻倍式增长，重复扣款类问题跨多日反复出现、并在 T046 中显式指向“历史反复”，符合“某类工单突然增多+反复出现”的双重异常特征。',
      suggestion: '优先排查支付网关对账与回调幂等逻辑，重点处理“重复扣款/扣款成功但订单未生成”两类缺陷；建议临时增设支付专项客服队列。',
    });
  }
}

// 异常 2：退款退货处理时长异常偏高
{
  const refund = catStats.find((c) => c.category === '退款退货');
  if (refund && refund.avgResolution > overview.avgResolution * 1.5) {
    anomalies.push({
      id: 'A2',
      severity: 'critical',
      title: '退款退货处理时长显著超标',
      category: '退款退货',
      evidence: [
        `退款退货平均处理 ${refund.avgResolution} 小时，是整体均值 ${overview.avgResolution} 小时的 ${r2(refund.avgResolution / overview.avgResolution)} 倍`,
        `单案最高达 ${Math.max(...tickets.filter((t) => t.category === '退款退货').map((t) => t.resolution_time_hours))} 小时（T031 运费垫付未退）`,
        `该分类未解决 ${refund.unresolved} 单，占全部未解决工单的 ${r2(pct(refund.unresolved, overview.unresolvedCount))}%`,
      ],
      basis: '平均处理时长超整体均值 1.5 倍阈值，且退款类未解决工单高度集中，说明退款链路存在系统性阻塞而非偶发。',
      suggestion: '梳理退款审核、运费报销的审批节点与超时 SLA，对超过 48 小时的退款单自动升级督办。',
    });
  }
}

// 异常 3：未解决工单集中，满意度极低
{
  if (overview.unresolvedRate >= 15) {
    const byCat = catStats.filter((c) => c.unresolved > 0).sort((a, b) => b.unresolved - a.unresolved);
    anomalies.push({
      id: 'A3',
      severity: 'serious',
      title: '未解决工单占比偏高且满意度塌陷',
      category: '跨分类',
      evidence: [
        `未解决 ${overview.unresolvedCount} 单，占比 ${overview.unresolvedRate}%`,
        `未解决工单平均满意度仅 ${correlation.unresolvedAvgSat}，远低于已解决工单的 ${correlation.resolvedAvgSat}`,
        `未解决集中在：${byCat.map((c) => `${c.category}(${c.unresolved})`).join('、')}`,
      ],
      basis: '未解决率超 15% 阈值；未解决与已解决工单的满意度差达 1 分以上，说明“拖着不解决”是满意度流失的主因之一。',
      suggestion: '建立未解决工单的 24h 复访机制，对退款、物流两类挂起单明确责任人与关闭时限。',
    });
  }
}

// 异常 4：满意度两极分化
{
  const worst = [...catStats].sort((a, b) => a.avgSatisfaction - b.avgSatisfaction)[0];
  const best = [...catStats].sort((a, b) => b.avgSatisfaction - a.avgSatisfaction)[0];
  if (worst && best && best.avgSatisfaction - worst.avgSatisfaction >= 1.5) {
    anomalies.push({
      id: 'A4',
      severity: 'serious',
      title: '满意度两极分化，问题集中在特定流程',
      category: '服务质量',
      evidence: [
        `最低 ${worst.category} 平均 ${worst.avgSatisfaction} 分，最高 ${best.category} 平均 ${best.avgSatisfaction} 分，极差 ${r2(best.avgSatisfaction - worst.avgSatisfaction)} 分`,
        `低分分类：${catStats.filter((c) => c.avgSatisfaction < 3).map((c) => `${c.category}(${c.avgSatisfaction})`).join('、')}`,
        `高分分类：${catStats.filter((c) => c.avgSatisfaction >= 3.5).map((c) => `${c.category}(${c.avgSatisfaction})`).join('、')}`,
      ],
      basis: '高分与低分分类极差超 1.5 分，说明问题并非整体服务质量差，而是退款、支付、物流等特定链路体验塌陷，具备明确的定向改进空间。',
      suggestion: '把满意度作为流程健康度指标，对低分分类（退款/支付/物流）设置专项提升目标，而非泛化培训。',
    });
  }
}

// 异常 5：客服自动化体验差（机器人/响应）
{
  const robot = clusters.find((c) => c.key === '机器人/客服体验差');
  if (robot && robot.count >= 3) {
    anomalies.push({
      id: 'A5',
      severity: 'warning',
      title: '客服机器人与响应体验引发投诉',
      category: '投诉',
      evidence: [
        `涉及机器人/客服态度的工单 ${robot.count} 单（${robot.tickets.join('、')}）`,
        `该类工单平均满意度仅 ${robot.avgSatisfaction} 分`,
        `典型：T026“客服机器人一直让我重新描述问题”、T034“等了40分钟才有客服接”、T044“机器人一直回复同样的话”`,
      ],
      basis: '机器人/客服体验类工单 ≥3 单且满意度极低，用户抱怨集中在“机器人答非所问”和“人工响应慢”，是可复现的服务体验缺陷。',
      suggestion: '优化机器人转人工的触发条件，补充“退款/支付”场景的兜底转人工；监控人工首响时长。',
    });
  }
}

// 处理时长与满意度负相关
const corrFinding = {
  r: correlation.resolutionVsSatisfaction,
  strong: Math.abs(correlation.resolutionVsSatisfaction) >= 0.3,
  note: correlation.resolutionVsSatisfaction <= -0.3
    ? '处理时长与满意度呈明显负相关：拖得越久，满意度越低'
    : correlation.resolutionVsSatisfaction < 0
      ? '处理时长与满意度呈弱负相关'
      : '处理时长与满意度无明显相关性',
};

/* ============================================================
 * 输出 1：analysis_result.json
 * ============================================================ */
const result = {
  generated_at: new Date().toISOString(),
  meta: { source: 'task5_tickets.json', total: tickets.length, date_range: `${overview.dateFrom} ~ ${overview.dateTo}` },
  overview,
  dimensions: {
    timeTrend: { daily, summary: dailyTrend },
    category: catStats,
    priority: priorityStats,
    channel: channelStats,
    satisfaction: { distribution: satDist, overall: overview.avgSatisfaction },
    resolution: { buckets: resBuckets, overallAvg: overview.avgResolution, median: overview.medianResolution },
    correlation: { ...correlation, note: corrFinding.note },
  },
  anomalies,
  recurring_clusters: clusters.map(({ key, count, tickets, avgSatisfaction }) => ({ key, count, tickets, avgSatisfaction })),
};
write('analysis_result.json', JSON.stringify(result, null, 2));

/* ============================================================
 * 输出 2：report.md
 * ============================================================ */
const bar = (label, count, max, width = 30) => {
  const n = Math.round((count / max) * width);
  return `${label.padEnd(8)} ${'█'.repeat(n)}${'░'.repeat(width - n)} ${count}`;
};

const reportLines = [];
reportLines.push('# 客服工单趋势分析报告');
reportLines.push('');
reportLines.push(`> 分析周期：${overview.dateFrom} ~ ${overview.dateTo}（${dailyTrend.totalDays} 天）　·　样本量：${overview.total} 条　·　生成时间：${new Date().toLocaleString('zh-CN')}`);
reportLines.push('');

reportLines.push('## 一、核心结论（一句话）');
reportLines.push('');
reportLines.push(`本期共 ${overview.total} 单工单，**支付问题（${catStats[0].count} 单，${catStats[0].share}%）与退款退货（${catStats[1].count} 单，${catStats[1].share}%）** 是两大主因；平均满意度 ${overview.avgSatisfaction} 分、未解决率 ${overview.unresolvedRate}%，核心矛盾集中在**支付链路缺陷**与**退款处理慢**两条线上。`);
reportLines.push('');

reportLines.push('## 二、关键指标（KPI）');
reportLines.push('');
reportLines.push('| 指标 | 数值 | 备注 |');
reportLines.push('|------|------|------|');
reportLines.push(`| 工单总量 | ${overview.total} | ${overview.dateFrom} ~ ${overview.dateTo} |`);
reportLines.push(`| 平均满意度 | ${overview.avgSatisfaction} / 5 | 中位数 ${overview.medianSatisfaction} |`);
reportLines.push(`| 平均处理时长 | ${overview.avgResolution} h | 中位数 ${overview.medianResolution} h |`);
reportLines.push(`| 未解决 | ${overview.unresolvedCount}（${overview.unresolvedRate}%） | 集中在退款/物流 |`);
reportLines.push(`| 高优先级占比 | ${overview.highPriorityRate}% | ${overview.highPriorityCount} 单 |`);
reportLines.push('');

reportLines.push('## 三、分析维度与发现');
reportLines.push('');

reportLines.push('### 维度 1：时间趋势 —— 何时爆发、是否在恶化');
reportLines.push('');
reportLines.push('**决策价值**：识别突发问题与持续恶化趋势，决定是否需要紧急干预、排班与资源调度。');
reportLines.push('');
reportLines.push('```text');
daily.forEach((d) => {
  reportLines.push(`  ${d.date}(${d.weekday})  ${bar('总量', d.count, Math.max(...daily.map((x) => x.count)))}  支付:${d.payment} 退款:${d.refund}`);
});
reportLines.push('```');
reportLines.push('');
reportLines.push(`- 工单量从 6/1 的 3 单逐步爬升至 6/10 的 ${dailyTrend.peak.count} 单，后半段日均 ${dailyTrend.secondHalfAvg} 单 > 前半段 ${dailyTrend.firstHalfAvg} 单，呈温和上升。`);
reportLines.push(`- **支付类工单从 6/6 起密集出现**，后半段 ${dailyTrend.secondHalfPayment} 单 vs 前半段 ${dailyTrend.firstHalfPayment} 单，是本周期最值得警惕的时间性信号。`);
reportLines.push('');

reportLines.push('### 维度 2：分类分布 —— 钱花在哪个问题上');
reportLines.push('');
reportLines.push('**决策价值**：定位高发问题类型，决定根因修复与资源投放的优先级。');
reportLines.push('');
reportLines.push('| 分类 | 数量 | 占比 | 平均满意度 | 平均处理时长 | 未解决 |');
reportLines.push('|------|------|------|-----------|-------------|--------|');
catStats.forEach((c) => {
  reportLines.push(`| ${c.category} | ${c.count} | ${c.share}% | ${c.avgSatisfaction} | ${c.avgResolution}h | ${c.unresolved} |`);
});
reportLines.push('');
reportLines.push(`> 支付问题、退款退货合计 ${catStats[0].count + catStats[1].count} 单、占比 ${r2(catStats[0].share + catStats[1].share)}%，是绝对大头。`);
reportLines.push('');

reportLines.push('### 维度 3：优先级与渠道 —— 压力与触点');
reportLines.push('');
reportLines.push('**决策价值**：高优占比反映工作压力；渠道分布与各渠道满意度反映触点资源配置。');
reportLines.push('');
reportLines.push('| 优先级 | 数量 | 占比 | 平均满意度 | 平均处理时长 |');
reportLines.push('|--------|------|------|-----------|-------------|');
priorityStats.forEach((p) => {
  reportLines.push(`| ${p.priority} | ${p.count} | ${p.share}% | ${p.avgSatisfaction} | ${p.avgResolution}h |`);
});
reportLines.push('');
reportLines.push('| 渠道 | 数量 | 占比 | 平均满意度 | 平均处理时长 |');
reportLines.push('|------|------|------|-----------|-------------|');
channelStats.forEach((c) => {
  reportLines.push(`| ${c.channel} | ${c.count} | ${c.share}% | ${c.avgSatisfaction} | ${c.avgResolution}h |`);
});
reportLines.push('');

reportLines.push('### 维度 4：处理时长 —— 慢在哪、拖多久');
reportLines.push('');
reportLines.push('**决策价值**：处理时长是满意度下降的根因，识别处理慢的类型与超时单。');
reportLines.push('');
reportLines.push('| 时长区间 | 工单数 |');
reportLines.push('|----------|--------|');
resBuckets.forEach((b) => {
  reportLines.push(`| ${b.label} | ${b.count} |`);
});
reportLines.push('');

reportLines.push('### 维度 5：满意度 —— 服务温度计');
reportLines.push('');
reportLines.push('**决策价值**：整体与分维度的满意度定位最不满意的触点。');
reportLines.push('');
reportLines.push('```text');
const maxSatCount = Math.max(...satDist.map((s) => s.count));
satDist.forEach((s) => {
  reportLines.push(`  ${bar(s.score + '分', s.count, maxSatCount)}`);
});
reportLines.push('```');
reportLines.push('');

reportLines.push('### 维度 6：关联关系 —— 因果链');
reportLines.push('');
reportLines.push('**决策价值**：找到“什么导致不满意”，把改进资源投在真正的影响因子上。');
reportLines.push('');
reportLines.push(`- **处理时长 ↔ 满意度**：Pearson 相关系数 r = ${correlation.resolutionVsSatisfaction}，${corrFinding.note}。`);
reportLines.push('  | 时长区间 | 平均满意度 |');
reportLines.push('  |----------|-----------|');
correlation.byBucket.forEach((b) => {
  reportLines.push(`  | ${b.label} | ${b.avgSatisfaction} |`);
});
reportLines.push(`- **是否解决 ↔ 满意度**：未解决工单平均 ${correlation.unresolvedAvgSat} 分，已解决 ${correlation.resolvedAvgSat} 分。`);
reportLines.push('');

reportLines.push('## 四、异常信号（需主管关注）');
reportLines.push('');
reportLines.push('| 级别 | 异常 | 判断依据 | 建议 |');
reportLines.push('|------|------|---------|------|');
anomalies.forEach((a) => {
  const sev = { critical: '🔴 严重', serious: '🟠 关注', warning: '🟡 提示' }[a.severity] || a.severity;
  reportLines.push(`| ${sev} | **${a.title}** | ${a.basis} | ${a.suggestion} |`);
});
reportLines.push('');
reportLines.push('### 反复出现的问题簇');
reportLines.push('');
reportLines.push('| 问题簇 | 次数 | 涉及工单 | 平均满意度 |');
reportLines.push('|--------|------|---------|-----------|');
clusters.forEach((c) => {
  reportLines.push(`| ${c.key} | ${c.count} | ${c.tickets.join('、')} | ${c.avgSatisfaction} |`);
});
reportLines.push('');

reportLines.push('## 五、改进建议（按优先级）');
reportLines.push('');
reportLines.push('1. **修支付链路缺陷（最高优先）**：重复扣款、扣款成功但订单未生成反复出现，建议排查支付网关幂等与对账回调，建立支付异常实时告警。');
reportLines.push('2. **治理退款慢**：退款/退运费平均处理时长超整体 1.5 倍，对超 48h 退款单自动升级，明确审批 SLA。');
reportLines.push('3. **挂起单闭环**：未解决率 16% 且满意度塌陷，建立 24h 复访与责任人机制。');
reportLines.push('4. **优化客服机器人**：退款/支付场景增加兜底转人工，监控首响时长。');
reportLines.push('');

const reportMd = reportLines.join('\n');
write('report.md', reportMd);

/* ============================================================
 * 输出 3：dashboard.html（自包含，含内联 SVG 图表 + 数据表）
 * ============================================================ */
const C = {
  surface: '#fcfcfb', page: '#f9f9f7', ink: '#0b0b0b', ink2: '#52514e',
  muted: '#898781', grid: '#e1e0d9', axis: '#c3c2b7', border: 'rgba(11,11,11,0.10)',
  blue: '#2a78d6', blueLight: '#cde2fb', blueDark: '#1c5cab',
  orange: '#eb6834', aqua: '#1baf7a', yellow: '#eda100',
  magenta: '#e87ba4', green: '#008300', violet: '#4a3aa7', red: '#e34948',
  good: '#0ca30c', warning: '#fab219', serious: '#ec835a', critical: '#d03b3b',
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* --- 折线/面积图（双序列：总量 + 支付）--- */
function trendChart(daily) {
  const w = 900, h = 260, padL = 34, padR = 20, padT = 16, padB = 30;
  const plotW = w - padL - padR, plotH = h - padT - padB;
  const maxVal = Math.max(6, ...daily.map((d) => Math.max(d.count, d.payment)));
  const x = (i) => padL + (i / (daily.length - 1)) * plotW;
  const y = (v) => padT + (1 - v / maxVal) * plotH;
  let g = '';
  // 网格 + y 轴刻度
  for (let t = 0; t <= maxVal; t += 2) {
    const yy = y(t);
    g += `<line x1="${padL}" y1="${yy}" x2="${w - padR}" y2="${yy}" stroke="${C.grid}" stroke-width="1"/>`;
    g += `<text x="${padL - 8}" y="${yy + 4}" text-anchor="end" font-size="11" fill="${C.muted}">${t}</text>`;
  }
  // 总量面积 + 线
  const pts = daily.map((d, i) => `${x(i)},${y(d.count)}`);
  const area = `M ${x(0)},${y(0)} L ${pts.map((p) => p.replace(',', ' ')).join(' L ')} L ${x(daily.length - 1)},${y(0)} Z`;
  g += `<path d="${area}" fill="${C.blue}" fill-opacity="0.10"/>`;
  g += `<polyline points="${pts.join(' ')}" fill="none" stroke="${C.blue}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  // 支付线
  const ppts = daily.map((d, i) => `${x(i)},${y(d.payment)}`);
  g += `<polyline points="${ppts.join(' ')}" fill="none" stroke="${C.orange}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  // 数据点
  daily.forEach((d, i) => {
    g += `<circle cx="${x(i)}" cy="${y(d.count)}" r="3.5" fill="${C.blue}" stroke="${C.surface}" stroke-width="2"><title>${d.date} 总量 ${d.count} 单</title></circle>`;
    g += `<circle cx="${x(i)}" cy="${y(d.payment)}" r="3.5" fill="${C.orange}" stroke="${C.surface}" stroke-width="2"><title>${d.date} 支付 ${d.payment} 单</title></circle>`;
  });
  // 末端标注
  const last = daily[daily.length - 1];
  g += `<text x="${x(daily.length - 1) + 6}" y="${y(last.count)}" font-size="11" fill="${C.ink2}">总量 ${last.count}</text>`;
  g += `<text x="${x(daily.length - 1) + 6}" y="${y(last.payment) - 6}" font-size="11" fill="${C.ink2}">支付 ${last.payment}</text>`;
  // x 轴标签
  daily.forEach((d, i) => {
    g += `<text x="${x(i)}" y="${h - 8}" text-anchor="middle" font-size="10" fill="${C.muted}">${d.date.slice(5)}</text>`;
  });
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="每日工单量趋势">${g}</svg>`;
}

/* --- 横向条形图（单序列）--- */
function hbar(items, opts = {}) {
  const { color = C.blue, max, unit = '单', valueLabel = true } = opts;
  const mx = max || Math.max(...items.map((i) => i.value));
  const rows = items
    .map((i) => {
      const w = Math.max((i.value / mx) * 100, 1);
      return `<div class="hbar">
        <div class="hbar-label">${esc(i.label)}</div>
        <div class="hbar-track">
          <div class="hbar-fill" style="width:${w.toFixed(1)}%;background:${color}" title="${esc(i.label)}：${i.value}${unit}"></div>
        </div>
        <div class="hbar-val">${valueLabel ? i.value : ''}</div>
      </div>`;
    })
    .join('');
  return `<div class="hbar-list">${rows}</div>`;
}

/* --- 环形图（donut）--- */
function donut(segments, opts = {}) {
  const size = opts.size || 160, inner = 0.72;
  const total = segments.reduce((s, d) => s + d.value, 0);
  const cx = size / 2, cy = size / 2, rO = size / 2 - 2, rI = rO * inner;
  const polar = (r, deg) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
  };
  let angle = 0, g = '';
  segments.forEach((s) => {
    if (s.value === 0) return;
    const sweep = (s.value / total) * 360;
    const a0 = angle, a1 = angle + sweep;
    const [x0o, y0o] = polar(rO, a0);
    const [x1o, y1o] = polar(rO, a1);
    const [x1i, y1i] = polar(rI, a1);
    const [x0i, y0i] = polar(rI, a0);
    const large = sweep > 180 ? 1 : 0;
    g += `<path d="M ${x0o.toFixed(2)} ${y0o.toFixed(2)} A ${rO} ${rO} 0 ${large} 1 ${x1o.toFixed(2)} ${y1o.toFixed(2)} L ${x1i.toFixed(2)} ${y1i.toFixed(2)} A ${rI} ${rI} 0 ${large} 0 ${x0i.toFixed(2)} ${y0i.toFixed(2)} Z" fill="${s.color}" stroke="${C.surface}" stroke-width="2"><title>${esc(s.label)}：${s.value}（${r1((s.value / total) * 100)}%）</title></path>`;
    angle = a1;
  });
  g += `<text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="22" font-weight="600" fill="${C.ink}">${total}</text>`;
  g += `<text x="${cx}" y="${cy + 16}" text-anchor="middle" font-size="11" fill="${C.muted}">${opts.centerLabel || '合计'}</text>`;
  const legend = segments
    .filter((s) => s.value > 0)
    .map(
      (s) =>
        `<span class="legend"><i style="background:${s.color}"></i>${esc(s.label)} ${r1((s.value / total) * 100)}%</span>`
    )
    .join('');
  return `<div class="donut-wrap"><svg viewBox="0 0 ${size} ${size}" width="${size}" role="img" aria-label="占比环形图">${g}</svg><div class="legend-row">${legend}</div></div>`;
}

/* --- 散点图（处理时长 vs 满意度，未解决高亮）--- */
function scatter(tickets) {
  const w = 560, h = 300, padL = 40, padR = 20, padT = 20, padB = 36;
  const plotW = w - padL - padR, plotH = h - padT - padB;
  const maxX = Math.max(...tickets.map((t) => t.resolution_time_hours), 10);
  const x = (v) => padL + (v / maxX) * plotW;
  const y = (v) => padT + (1 - (v - 1) / 4) * plotH;
  let g = '';
  // 中性线 y=3
  g += `<line x1="${padL}" y1="${y(3)}" x2="${w - padR}" y2="${y(3)}" stroke="${C.axis}" stroke-width="1"/>`;
  g += `<text x="${w - padR}" y="${y(3) - 5}" text-anchor="end" font-size="10" fill="${C.muted}">中性 3 分</text>`;
  for (let s = 1; s <= 5; s++) {
    g += `<text x="${padL - 8}" y="${y(s) + 4}" text-anchor="end" font-size="10" fill="${C.muted}">${s}</text>`;
  }
  g += `<text x="${padL}" y="${h - 6}" font-size="10" fill="${C.muted}">处理时长（小时，对数不适用）</text>`;
  tickets.forEach((t) => {
    const col = t.is_resolved ? C.blue : C.critical;
    g += `<circle cx="${x(t.resolution_time_hours).toFixed(1)}" cy="${y(t.satisfaction).toFixed(1)}" r="4.5" fill="${col}" fill-opacity="0.85" stroke="${C.surface}" stroke-width="2"><title>${t.ticket_id}｜${t.category}｜${t.resolution_time_hours}h｜${t.satisfaction}分｜${t.is_resolved ? '已解决' : '未解决'}</title></circle>`;
  });
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="处理时长与满意度散点图">${g}</svg>`;
}

/* --- 组块：渠道 / 优先级环形图 --- */
const catColor = [C.blue, C.orange, C.aqua, C.yellow, C.magenta, C.green, C.violet, C.red];
const priorityDonut = donut(
  priorityStats.map((p, i) => ({ label: p.priority + '优先级', value: p.count, color: catColor[i] })),
  { centerLabel: '优先级', size: 150 }
);
const channelDonut = donut(
  channelStats.map((c, i) => ({ label: c.channel, value: c.count, color: catColor[i] })),
  { centerLabel: '渠道', size: 150 }
);

/* --- 分类满意度 / 处理时长条形图 --- */
const satBars = hbar(
  catStats.map((c) => ({ label: c.category, value: c.avgSatisfaction })),
  { color: C.blue, max: 5, unit: '分', valueLabel: true }
);
const resBars = hbar(
  catStats.map((c) => ({ label: c.category, value: c.avgResolution })),
  { color: C.orange, max: Math.max(...catStats.map((c) => c.avgResolution)), unit: 'h', valueLabel: true }
);
const countBars = hbar(
  catStats.map((c) => ({ label: c.category, value: c.count })),
  { color: C.blue, max: Math.max(...catStats.map((c) => c.count)), unit: '单', valueLabel: true }
);

/* --- 异常卡片 --- */
const sevMeta = {
  critical: { color: C.critical, label: '严重' },
  serious: { color: C.serious, label: '关注' },
  warning: { color: C.warning, label: '提示' },
};
const anomalyCards = anomalies
  .map((a) => {
    const s = sevMeta[a.severity];
    const ev = a.evidence.map((e) => `<li>${esc(e)}</li>`).join('');
    return `<div class="anomaly" style="border-left-color:${s.color}">
      <div class="anomaly-head">
        <span class="sev-badge" style="background:${s.color}">${s.label}</span>
        <span class="anomaly-title">${esc(a.title)}</span>
      </div>
      <ul class="anomaly-ev">${ev}</ul>
      <div class="anomaly-basis"><b>判断依据：</b>${esc(a.basis)}</div>
      <div class="anomaly-sug"><b>建议：</b>${esc(a.suggestion)}</div>
    </div>`;
  })
  .join('');

/* --- 数据表 --- */
const tableRows = tickets
  .map(
    (t) =>
      `<tr>
        <td>${t.ticket_id}</td>
        <td>${esc(t.created_at)}</td>
        <td>${esc(t.category)}</td>
        <td class="${t.priority === '高' ? 'p-high' : ''}">${t.priority}</td>
        <td>${t.resolution_time_hours}</td>
        <td>${t.satisfaction}</td>
        <td>${esc(t.channel)}</td>
        <td>${t.is_resolved ? '✅' : '⏳ 未解决'}</td>
        <td class="desc">${esc(t.description)}</td>
      </tr>`
  )
  .join('');

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>客服工单趋势分析 Dashboard</title>
<style>
  :root{
    --surface:${C.surface}; --page:${C.page}; --ink:${C.ink}; --ink2:${C.ink2};
    --muted:${C.muted}; --grid:${C.grid}; --axis:${C.axis}; --border:${C.border};
    --blue:${C.blue}; --orange:${C.orange};
  }
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;background:var(--page);color:var(--ink);line-height:1.55;-webkit-font-smoothing:antialiased}
  .wrap{max-width:1180px;margin:0 auto;padding:28px 24px 60px}
  header{margin-bottom:22px}
  h1{font-size:24px;font-weight:700;letter-spacing:-0.01em}
  .subtitle{color:var(--ink2);font-size:13px;margin-top:6px}
  .kpi-row{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin-bottom:20px}
  @media(max-width:800px){.kpi-row{grid-template-columns:repeat(2,1fr)}}
  .kpi{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:16px 18px}
  .kpi .lbl{font-size:12px;color:var(--muted)}
  .kpi .val{font-size:30px;font-weight:700;margin-top:4px;font-variant-numeric:tabular-nums}
  .kpi .sub{font-size:11px;color:var(--ink2);margin-top:2px}
  .kpi .val.hl{color:var(--blue)}
  .kpi .val.warn{color:${C.critical}}
  .card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:18px 20px;margin-bottom:16px}
  .card h2{font-size:14px;font-weight:600;margin-bottom:4px}
  .card .desc{font-size:12px;color:var(--muted);margin-bottom:12px}
  .grid-2{display:grid;grid-template-columns:1fr 1fr;gap:16px}
  @media(max-width:800px){.grid-2{grid-template-columns:1fr}}
  .hbar-list{display:flex;flex-direction:column;gap:8px}
  .hbar{display:grid;grid-template-columns:72px 1fr 44px;align-items:center;gap:10px}
  .hbar-label{font-size:12px;color:var(--ink2);text-align:right;white-space:nowrap}
  .hbar-track{background:var(--page);border-radius:4px;height:18px;overflow:hidden}
  .hbar-fill{height:100%;border-radius:4px 0 0 4px;transition:width .3s}
  .hbar-val{font-size:12px;color:var(--ink);font-weight:600;font-variant-numeric:tabular-nums}
  .donut-wrap{display:flex;flex-direction:column;align-items:center;gap:10px}
  .legend-row{display:flex;flex-wrap:wrap;gap:6px 14px;justify-content:center;font-size:12px;color:var(--ink2)}
  .legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:-1px}
  .legend-dots{display:flex;gap:16px;font-size:12px;color:var(--ink2);margin-bottom:8px}
  .legend-dots i{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:5px;vertical-align:-1px}
  .anomaly{border-left:4px solid;background:var(--surface);border:1px solid var(--border);border-left-width:4px;border-radius:10px;padding:14px 16px;margin-bottom:12px}
  .anomaly-head{display:flex;align-items:center;gap:10px;margin-bottom:8px}
  .sev-badge{color:#fff;font-size:11px;font-weight:600;padding:2px 8px;border-radius:20px}
  .anomaly-title{font-size:14px;font-weight:600}
  .anomaly-ev{font-size:12px;color:var(--ink2);margin:0 0 8px 18px}
  .anomaly-basis,.anomaly-sug{font-size:12px;color:var(--ink2);margin-top:4px}
  .anomaly-sug b{color:var(--blue)}
  table{width:100%;border-collapse:collapse;font-size:12px}
  th,td{padding:7px 8px;border-bottom:1px solid var(--grid);text-align:left;vertical-align:top}
  th{color:var(--muted);font-weight:600;position:sticky;top:0;background:var(--surface)}
  td.desc{color:var(--ink2);max-width:340px}
  td.p-high{color:${C.critical};font-weight:600}
  .table-wrap{max-height:480px;overflow:auto;border:1px solid var(--border);border-radius:8px}
  .muted{color:var(--muted)}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>客服工单趋势分析 Dashboard</h1>
    <div class="subtitle">分析周期 ${overview.dateFrom} ~ ${overview.dateTo} · 样本 ${overview.total} 条 · 生成于 ${new Date().toLocaleString('zh-CN')} · 数据源 task5_tickets.json</div>
  </header>

  <div class="kpi-row">
    <div class="kpi"><div class="lbl">工单总量</div><div class="val hl">${overview.total}</div><div class="sub">${overview.dateFrom} ~ ${overview.dateTo}</div></div>
    <div class="kpi"><div class="lbl">平均满意度</div><div class="val ${overview.avgSatisfaction < 3 ? 'warn' : ''}">${overview.avgSatisfaction} / 5</div><div class="sub">中位数 ${overview.medianSatisfaction}</div></div>
    <div class="kpi"><div class="lbl">平均处理时长</div><div class="val">${overview.avgResolution}h</div><div class="sub">中位数 ${overview.medianResolution}h</div></div>
    <div class="kpi"><div class="lbl">未解决</div><div class="val warn">${overview.unresolvedCount}<span style="font-size:14px">（${overview.unresolvedRate}%）</span></div><div class="sub">集中在退款 / 物流</div></div>
    <div class="kpi"><div class="lbl">高优先级占比</div><div class="val">${overview.highPriorityRate}%</div><div class="sub">${overview.highPriorityCount} 单</div></div>
  </div>

  <div class="card">
    <h2>每日工单量趋势（总量 vs 支付问题）</h2>
    <div class="desc">支付类工单 6/6 起密集出现，是本周期最值得警惕的时间性信号。</div>
    <div class="legend-dots"><span><i style="background:${C.blue}"></i>总量</span><span><i style="background:${C.orange}"></i>支付问题</span></div>
    ${trendChart(daily)}
  </div>

  <div class="grid-2">
    <div class="card">
      <h2>问题分类分布</h2>
      <div class="desc">支付 + 退款退货合计占比 ${r2(catStats[0].share + catStats[1].share)}%，是绝对大头。</div>
      ${countBars}
    </div>
    <div class="card">
      <h2>优先级 &amp; 渠道构成</h2>
      <div class="desc">高优占比 ${overview.highPriorityRate}%，渠道集中于在线与电话。</div>
      <div style="display:flex;gap:20px;flex-wrap:wrap;justify-content:space-around">
        ${priorityDonut}
        ${channelDonut}
      </div>
    </div>
  </div>

  <div class="grid-2">
    <div class="card">
      <h2>各分类平均满意度（满分 5）</h2>
      <div class="desc">退款 / 支付 / 物流明显低于中性 3 分。</div>
      ${satBars}
    </div>
    <div class="card">
      <h2>各分类平均处理时长（小时）</h2>
      <div class="desc">退款退货处理时长显著高于整体。</div>
      ${resBars}
    </div>
  </div>

  <div class="card">
    <h2>处理时长 vs 满意度（散点，未解决高亮）</h2>
    <div class="desc">处理时长与满意度相关系数 r = ${correlation.resolutionVsSatisfaction}，${corrFinding.note}。</div>
    <div class="legend-dots"><span><i style="background:${C.blue}"></i>已解决</span><span><i style="background:${C.critical}"></i>未解决</span></div>
    ${scatter(tickets)}
  </div>

  <div class="card">
    <h2>异常信号（需主管关注）</h2>
    <div class="desc">共识别 ${anomalies.length} 条异常信号，按严重度排序。</div>
    ${anomalyCards}
  </div>

  <div class="card">
    <h2>原始工单明细（${overview.total} 条）</h2>
    <div class="desc">供核查与下钻，含全部字段。</div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>编号</th><th>创建时间</th><th>分类</th><th>优先级</th><th>时长(h)</th><th>满意度</th><th>渠道</th><th>状态</th><th>问题描述</th></tr></thead>
        <tbody>${tableRows}</tbody>
      </table>
    </div>
  </div>

  <footer style="text-align:center;color:var(--muted);font-size:12px;margin-top:24px">
    客服工单趋势分析 · 由 analyze.js 自动生成 · 相对路径 · 零依赖
  </footer>
</div>
</body>
</html>`;

write('dashboard.html', html);

console.log('✅ 分析完成，已生成：');
console.log('  - analysis_result.json  （结构化结果）');
console.log('  - report.md             （Markdown 趋势报告）');
console.log('  - dashboard.html        （可视化 Dashboard）');
console.log(`  工单 ${overview.total} 条 | 平均满意度 ${overview.avgSatisfaction} | 异常信号 ${anomalies.length} 条`);
