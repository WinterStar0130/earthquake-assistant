/**
 * 余震风险分析模块
 * ==========================================
 * 核心模型:
 *   1. 大森定律 (Omori's Law) — 余震频率随时间衰减: n(t) = K / (c + t)^p
 *   2. 巴特定律 (Båth's Law) — 最大余震 ≈ 主震 - 1.2 级
 *   3. 古登堡-里克特 (Gutenberg-Richter) — log10(N) = a - b*M
 *
 * 分析维度:
 *   - 主震识别 (序列中最强震)
 *   - 24h / 48h / 7天 余震概率
 *   - 预估最大余震震级
 *   - 衰减曲线参数
 *   - 综合风险等级 + 分阶段建议
 * ==========================================
 */

/**
 * 余震风险等级
 */
const AFTERSHOCK_LEVEL = {
  LOW:      { code: 0, label: '低风险',    color: '#4CAF50', icon: '🟢', desc: '余震活动趋于平稳' },
  MODERATE: { code: 1, label: '中等风险',  color: '#FF9800', icon: '🟡', desc: '仍可能发生有感余震' },
  HIGH:     { code: 2, label: '高风险',    color: '#F44336', icon: '🟠', desc: '强余震概率较高，需警惕' },
  CRITICAL: { code: 3, label: '极高风险',  color: '#B71C1C', icon: '🔴', desc: '可能发生破坏性余震！' },
};

/**
 * 综合分析余震风险
 *
 * @param {Array} earthquakes - 地震列表 (由 earthquake.fetchNearbyEarthquakes 返回)
 * @param {Object} location    - 用户位置 { lat, lng }
 * @returns {AftershockReport}
 */
function analyzeAftershockRisk(earthquakes, location) {
  if (!earthquakes.length) {
    return emptyReport();
  }

  // ── 1. 识别主震 ──
  const sorted = [...earthquakes].sort((a, b) => b.magnitude - a.magnitude);
  const mainshock = sorted[0];

  const isMainshockRecent = (Date.now() - mainshock.time) < 30 * 86400000; // 30天内
  const effectiveMainshock = isMainshockRecent ? mainshock : sorted[0];

  // ── 2. 识别余震序列 ──
  // 余震 = 主震后发生的、震级小于主震的地震
  const aftershocks = earthquakes.filter(e =>
    e.time > effectiveMainshock.time && e.magnitude < effectiveMainshock.magnitude
  );

  // ── 3. 统计指标 ──
  const hoursSinceMainshock = (Date.now() - effectiveMainshock.time) / 3600000;
  const daysSinceMainshock = hoursSinceMainshock / 24;
  const aftershockCount24h = aftershocks.filter(e =>
    (Date.now() - e.time) < 24 * 3600000
  ).length;
  const aftershockCount7d = aftershocks.length;

  // ── 4. 大森定律参数估算 ──
  const omoriParams = estimateOmoriParams(effectiveMainshock, aftershocks, hoursSinceMainshock);

  // ── 5. 概率计算 ──
  const probability24h = calcAftershockProbability(omoriParams, effectiveMainshock.magnitude, 24, aftershocks);
  const probability48h = calcAftershockProbability(omoriParams, effectiveMainshock.magnitude, 48, aftershocks);
  const probability7d = calcAftershockProbability(omoriParams, effectiveMainshock.magnitude, 168, aftershocks);

  // ── 6. 预估最大余震 (巴特定律) ──
  const expectedMaxAftershock = Math.max(0, effectiveMainshock.magnitude - 1.2);
  const maxAftershockObserved = aftershocks.length > 0
    ? Math.max(...aftershocks.map(e => e.magnitude))
    : 0;

  // ── 7. 综合风险评分 ──
  const riskScore = calcRiskScore(
    effectiveMainshock, hoursSinceMainshock,
    aftershockCount24h, probability24h
  );

  // ── 8. 风险等级 ──
  let riskLevel;
  if (riskScore >= 70)       riskLevel = AFTERSHOCK_LEVEL.CRITICAL;
  else if (riskScore >= 45)  riskLevel = AFTERSHOCK_LEVEL.HIGH;
  else if (riskScore >= 20)  riskLevel = AFTERSHOCK_LEVEL.MODERATE;
  else                       riskLevel = AFTERSHOCK_LEVEL.LOW;

  // ── 9. 生成建议 ──
  const recommendations = generateAftershockAdvice(riskLevel, effectiveMainshock, probability24h, daysSinceMainshock);

  // ── 10. 衰减曲线数据点 (用于可视化) ──
  const decayCurve = generateDecayCurve(omoriParams, 168); // 未来7天

  return {
    riskLevel,
    riskScore,
    mainshock: {
      magnitude: effectiveMainshock.magnitude,
      depth: effectiveMainshock.depth,
      place: effectiveMainshock.place,
      time: effectiveMainshock.time,
      timeStr: effectiveMainshock.timeStr,
      distanceKm: effectiveMainshock.distanceKm,
    },
    statistics: {
      hoursSinceMainshock: Math.round(hoursSinceMainshock * 10) / 10,
      daysSinceMainshock: Math.round(daysSinceMainshock * 10) / 10,
      totalAftershocks: aftershockCount7d,
      aftershocks24h: aftershockCount24h,
      maxAftershockObserved: Math.round(maxAftershockObserved * 10) / 10,
      expectedMaxAftershock: Math.round(expectedMaxAftershock * 10) / 10,
    },
    probability: {
      next24h: Math.min(probability24h, 99),
      next48h: Math.min(probability48h, 99),
      next7d: Math.min(probability7d, 99),
    },
    omoriParams,
    decayCurve,
    recommendations,
    updatedAt: Date.now(),
  };
}

// ══════════════════════════════════════
// 大森定律 (Omori's Law)
// ══════════════════════════════════════

/**
 * 估算大森定律参数
 * n(t) = K / (c + t)^p
 *
 * K: 初始余震率 (与主震震级正相关)
 * c: 时间偏移常数 (通常 0.01-1 小时)
 * p: 衰减指数 (通常 0.8-1.5, 标准值 1.0)
 */
function estimateOmoriParams(mainshock, aftershocks, hoursElapsed) {
  // K 值与主震震级正相关
  const K = Math.exp(1.5 * mainshock.magnitude - 3) * 24; // 每天余震数

  // c 值: 小震级主震 c 较大
  const c = Math.max(0.01, 2.0 - 0.3 * mainshock.magnitude);

  // p 值: 浅源地震 p 值偏小(衰减慢,余震持续久)
  const p = mainshock.depth < 10 ? 0.85 : (mainshock.depth < 30 ? 1.0 : 1.15);

  // 根据实际余震数据微调 K
  let adjustedK = K;
  if (aftershocks.length > 0 && hoursElapsed > 0) {
    const expectedCount = K / ((1 - p) * (Math.pow(c + hoursElapsed, 1 - p) - Math.pow(c, 1 - p)));
    if (expectedCount > 0 && aftershocks.length > 0) {
      const ratio = aftershocks.length / Math.max(expectedCount, 0.1);
      adjustedK = K * Math.min(Math.max(ratio, 0.3), 3.0); // 限制调整范围
    }
  }

  return { K: adjustedK, c, p };
}

/**
 * 计算指定时间窗口内的余震概率
 *
 * 基于大森定律积分 + 泊松模型:
 * P(at least 1 aftershock ≥ M_threshold in Δt) = 1 - exp(-λ * Δt)
 *
 * λ = 余震发生率(从大森定律推导)
 */
function calcAftershockProbability(params, mainshockMag, hours, aftershocks) {
  const { K, c, p } = params;
  const t0 = Math.max(0, c);        // 当前已过时间 (小时)
  const t1 = t0 + hours;            // 预测窗口结束时间

  // 大森定律积分: N(t1) - N(t0) = 预期余震数量
  let expectedCount;
  if (Math.abs(p - 1) < 0.01) {
    expectedCount = K * (Math.log(c + t1) - Math.log(c + t0));
  } else {
    expectedCount = K / (1 - p) * (
      Math.pow(c + t1, 1 - p) - Math.pow(c + t0, 1 - p)
    );
  }

  // 震级过滤因子 (古登堡-里克特)
  // 只有震级 ≥ M_threshold 的余震才被感知
  const M_threshold = 3.0; // 最小有感震级
  const bValue = 1.0;      // G-R b值
  const magFilter = Math.pow(10, -bValue * (M_threshold - (mainshockMag - 4.5)));
  const effectiveRate = expectedCount * Math.min(magFilter, 1.0);

  // 泊松模型: P(≥1) = 1 - e^(-λ)
  const probability = (1 - Math.exp(-effectiveRate)) * 100;

  // 如果实际已有很多余震，概率加权调整
  const recentRate = aftershocks.filter(e =>
    (Date.now() - e.time) < 48 * 3600000
  ).length;

  let adjustedProb = probability;
  if (recentRate > 5) {
    adjustedProb += 10; // 近期活跃加成
  } else if (recentRate === 0 && hours > 48) {
    adjustedProb *= 0.5; // 近期平静折扣
  }

  return Math.round(adjustedProb);
}

// ══════════════════════════════════════
// 风险评分
// ══════════════════════════════════════

function calcRiskScore(mainshock, hoursElapsed, recentCount, prob24h) {
  let score = 0;

  // 主震震级贡献 (0-35)
  if (mainshock.magnitude >= 7.5)      score += 35;
  else if (mainshock.magnitude >= 6.5) score += 28;
  else if (mainshock.magnitude >= 5.5) score += 20;
  else if (mainshock.magnitude >= 4.5) score += 12;
  else if (mainshock.magnitude >= 3.5) score += 5;
  else                                 score += 2;

  // 时间衰减 (0-25)
  if (hoursElapsed <= 6)        score += 25;
  else if (hoursElapsed <= 24)  score += 20;
  else if (hoursElapsed <= 72)  score += 14;
  else if (hoursElapsed <= 168) score += 8;
  else if (hoursElapsed <= 720) score += 3;

  // 近期活跃度 (0-20)
  if (recentCount >= 10)        score += 20;
  else if (recentCount >= 5)    score += 15;
  else if (recentCount >= 3)    score += 10;
  else if (recentCount >= 1)    score += 5;

  // 概率贡献 (0-20)
  if (prob24h >= 80)      score += 20;
  else if (prob24h >= 50) score += 15;
  else if (prob24h >= 30) score += 10;
  else if (prob24h >= 15) score += 5;

  return Math.min(score, 100);
}

// ══════════════════════════════════════
// 衰减曲线 (用于可视化)
// ══════════════════════════════════════

function generateDecayCurve(params, totalHours) {
  const { K, c, p } = params;
  const points = [];
  const steps = 24; // 24个数据点

  for (let i = 0; i <= steps; i++) {
    const t = (totalHours / steps) * i;
    const rate = K / Math.pow(c + Math.max(t, 0.01), p);
    points.push({
      hour: Math.round(t),
      rate: Math.round(rate * 100) / 100,  // 余震/天
    });
  }

  return points;
}

// ══════════════════════════════════════
// 建议生成
// ══════════════════════════════════════

function generateAftershockAdvice(level, mainshock, prob24h, daysSince) {
  const advices = [];

  // 通用建议
  advices.push('📻 持续关注官方地震预警信息');

  switch (level.code) {
    case 3: // CRITICAL
      advices.push('🚫 严禁返回受损建筑物，余震可能引发二次坍塌');
      advices.push('🏕️ 在开阔地带搭建临时住所，远离建筑物和电线杆');
      advices.push('🧯 关闭燃气总阀，断电，防止火灾');
      advices.push('📱 保持通讯畅通，每小时向家人报平安');
      advices.push('💧 储备至少 3 天的饮用水和食物');
      advices.push('🏥 就近确认医疗救助点位置');
      break;

    case 2: // HIGH
      advices.push('⚠️ 避免进入老旧房屋和不稳定结构');
      advices.push('🎒 备好应急包放于门口: 水、食物、药品、手电、口哨');
      advices.push('🛏️ 夜间睡觉时穿好衣物鞋子，便于随时撤离');
      advices.push('📞 与家人约定紧急集合点');
      advices.push('🔋 保持手机和充电宝满电状态');
      break;

    case 1: // MODERATE
      advices.push('🏠 检查房屋结构安全，固定高大柜子');
      advices.push('📋 复习家庭应急预案和逃生路线');
      advices.push('🔔 打开手机地震预警通知');
      advices.push('💪 适当储备应急物资，但不必过度恐慌');
      break;

    case 0: // LOW
      advices.push('✅ 当前余震风险较低');
      advices.push('📖 可利用这段时间学习防震知识');
      advices.push('🔧 检查家中设施固定情况');
      break;
  }

  // 基于震级的额外建议
  if (mainshock.magnitude >= 7.0) {
    advices.push('🌊 注意海啸预警，远离海岸线至少 2 公里');
  }
  if (mainshock.depth < 10) {
    advices.push('🕳️ 浅源地震余震较多，未来一周保持警惕');
  }
  if (prob24h > 70) {
    advices.push('🔴 未来 24 小时内余震概率极高，今晚请勿返回室内');
  }

  return advices;
}

// ══════════════════════════════════════
// 辅助
// ══════════════════════════════════════

function emptyReport() {
  return {
    riskLevel: AFTERSHOCK_LEVEL.LOW,
    riskScore: 0,
    mainshock: null,
    statistics: {
      hoursSinceMainshock: 0,
      daysSinceMainshock: 0,
      totalAftershocks: 0,
      aftershocks24h: 0,
      maxAftershockObserved: 0,
      expectedMaxAftershock: 0,
    },
    probability: { next24h: 0, next48h: 0, next7d: 0 },
    omoriParams: { K: 0, c: 0.5, p: 1.0 },
    decayCurve: [],
    recommendations: [
      '📻 持续关注官方地震预警信息',
      '✅ 当前无活跃余震序列，风险较低',
      '📖 可利用这段时间学习防震知识',
    ],
    updatedAt: Date.now(),
  };
}

module.exports = {
  AFTERSHOCK_LEVEL,
  analyzeAftershockRisk,
};
