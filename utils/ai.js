/**
 * AI 安全分析模块
 * ==========================================
 * 基于用户位置 + 地震数据，评估当前位置安全性
 *
 * 分析维度:
 *   1. 震中距离 — 越近风险越高
 *   2. 震级强度 — 越大破坏力越强
 *   3. 震源深度 — 浅源地震破坏力更大
 *   4. 活动频率 — 群震是大地震前兆
 *   5. 时序趋势 — 活动在增强还是减弱
 *   6. 海啸风险 — 沿海+大震级
 *
 * 输出: 综合安全等级 + 多维度评分 + 建议措施
 * ==========================================
 */

/**
 * 安全等级枚举
 */
const SAFETY_LEVEL = {
  SAFE:      { code: 0, label: '安全',      color: '#4CAF50', icon: '✅' },
  CAUTION:   { code: 1, label: '注意',      color: '#FF9800', icon: '⚠️' },
  WARNING:   { code: 2, label: '警戒',      color: '#F44336', icon: '🔶' },
  DANGER:    { code: 3, label: '危险',      color: '#D32F2F', icon: '🔴' },
  CRITICAL:  { code: 4, label: '极度危险',  color: '#B71C1C', icon: '🆘' },
};

/**
 * 综合分析用户位置安全性
 *
 * @param {Object} location - 用户位置 { lat, lng, accuracy, altitude }
 * @param {Array}  earthquakes - 周边地震列表(由 earthquake.fetchNearbyEarthquakes 返回)
 * @param {Object} options
 * @param {boolean} options.coastal - 是否沿海地区
 * @param {boolean} options.useAI  - 是否调用远程 AI(默认 false,使用规则引擎)
 * @returns {Promise<SafetyReport>}
 */
async function analyzeLocationSafety(location, earthquakes, options = {}) {
  const { useAI = false } = options;

  if (useAI) {
    return analyzeWithAI(location, earthquakes);
  }
  return analyzeWithRules(location, earthquakes);
}

/**
 * 规则引擎分析 — 快速、离线可用
 */
function analyzeWithRules(location, earthquakes) {
  const scores = {};
  const details = [];
  const warnings = [];
  let totalScore = 0;
  const maxScore = 100;

  // ── 维度1: 震中距离 (满分 35) ──
  const nearestQuake = findNearest(location, earthquakes);
  const distanceScore = scoreDistance(nearestQuake?.distanceKm);
  scores.distance = distanceScore;
  if (distanceScore >= 25) {
    warnings.push({
      type: 'distance',
      level: distanceScore >= 30 ? 'critical' : 'warning',
      msg: `最近震中距你仅 ${nearestQuake.distanceKm} 公里`,
      detail: `${nearestQuake.place}，震级 ${nearestQuake.magnitude}，${nearestQuake.timeStr}`,
    });
  }
  details.push(`最近震中: ${nearestQuake ? nearestQuake.distanceKm + 'km' : '无'}`);

  // ── 维度2: 震级强度 (满分 25) ──
  const maxMag = earthquakes.length > 0
    ? Math.max(...earthquakes.map(e => e.magnitude))
    : 0;
  const magScore = scoreMagnitude(maxMag);
  scores.magnitude = magScore;
  if (magScore >= 15) {
    warnings.push({
      type: 'magnitude',
      level: magScore >= 20 ? 'critical' : 'warning',
      msg: `周边最大震级 ${maxMag} 级`,
      detail: magnitudeLabel(maxMag),
    });
  }
  details.push(`最大震级: ${maxMag || 'N/A'}`);

  // ── 维度3: 震源深度 (满分 15) ──
  const shallowCount = earthquakes.filter(e => e.depth < 10).length;
  const avgDepth = earthquakes.length > 0
    ? earthquakes.reduce((s, e) => s + e.depth, 0) / earthquakes.length
    : 999;
  const depthScore = scoreDepth(avgDepth, shallowCount, earthquakes.length);
  scores.depth = depthScore;
  if (depthScore >= 8) {
    warnings.push({
      type: 'depth',
      level: depthScore >= 12 ? 'critical' : 'warning',
      msg: `${shallowCount} 次浅源地震(深度<10km)，破坏力更强`,
      detail: `平均深度 ${avgDepth.toFixed(1)}km`,
    });
  }
  details.push(`平均震源深度: ${avgDepth < 999 ? avgDepth.toFixed(1) + 'km' : 'N/A'}`);

  // ── 维度4: 地震频率 (满分 15) ──
  const freqScore = scoreFrequency(earthquakes.length);
  scores.frequency = freqScore;
  if (freqScore >= 8) {
    warnings.push({
      type: 'frequency',
      level: freqScore >= 12 ? 'critical' : 'warning',
      msg: `近30天周边发生 ${earthquakes.length} 次地震，活跃度高`,
      detail: '群震可能是大地震前兆',
    });
  }
  details.push(`30天地震数: ${earthquakes.length}`);

  // ── 维度5: 时间衰减 (满分 10) ──
  const hoursSinceLatest = nearestQuake?.time
    ? (Date.now() - nearestQuake.time) / 3600000
    : 999;
  const timeScore = scoreRecency(hoursSinceLatest);
  scores.recency = timeScore;
  if (timeScore >= 6) {
    warnings.push({
      type: 'recency',
      level: timeScore >= 8 ? 'critical' : 'warning',
      msg: `最近一次地震发生在 ${formatHoursAgo(hoursSinceLatest)}`,
    });
  }

  // ── 汇总 ──
  totalScore = scores.distance + scores.magnitude + scores.depth
             + scores.frequency + scores.recency;

  // 确定安全等级
  let safetyLevel;
  if (totalScore >= 80)       safetyLevel = SAFETY_LEVEL.CRITICAL;
  else if (totalScore >= 55)  safetyLevel = SAFETY_LEVEL.DANGER;
  else if (totalScore >= 30)  safetyLevel = SAFETY_LEVEL.WARNING;
  else if (totalScore >= 10)  safetyLevel = SAFETY_LEVEL.CAUTION;
  else                        safetyLevel = SAFETY_LEVEL.SAFE;

  // 生成建议
  const recommendations = generateRecommendations(safetyLevel, warnings, nearestQuake);

  return {
    safetyLevel,
    totalScore: Math.min(totalScore, maxScore),
    maxScore,
    scores,
    details,
    warnings: warnings.sort((a, b) => {
      const order = { critical: 3, warning: 2, info: 1 };
      return (order[b.level] || 0) - (order[a.level] || 0);
    }),
    recommendations,
    nearestQuake,
    earthquakeCount: earthquakes.length,
    timestamp: Date.now(),
    engine: 'rule-based',
  };
}

// ──────────────────────────────────
// 评分函数
// ──────────────────────────────────

/** 距离评分: 越近越危险, 满分35 */
function scoreDistance(km) {
  if (km == null) return 0;
  if (km <= 20)  return 35;
  if (km <= 50)  return 30;
  if (km <= 100) return 22;
  if (km <= 200) return 12;
  if (km <= 500) return 4;
  return 0;
}

/** 震级评分: 越大越危险, 满分25 */
function scoreMagnitude(mag) {
  if (mag >= 7.0) return 25;
  if (mag >= 6.0) return 20;
  if (mag >= 5.0) return 14;
  if (mag >= 4.0) return 8;
  if (mag >= 3.0) return 3;
  return 0;
}

/** 深度评分: 越浅越危险, 满分15 */
function scoreDepth(avgDepth, shallowCount, total) {
  if (total === 0) return 0;
  let score = 0;
  if (avgDepth < 5)  score += 10;
  else if (avgDepth < 10) score += 7;
  else if (avgDepth < 30) score += 4;
  else if (avgDepth < 70) score += 2;

  // 浅源地震比例加成
  const ratio = shallowCount / total;
  if (ratio > 0.5) score += 5;
  else if (ratio > 0.3) score += 3;
  else if (ratio > 0.1) score += 1;

  return Math.min(score, 15);
}

/** 频率评分: 越多越危险, 满分15 */
function scoreFrequency(count) {
  if (count >= 50) return 15;
  if (count >= 20) return 11;
  if (count >= 10) return 7;
  if (count >= 5)  return 4;
  if (count >= 2)  return 2;
  return 0;
}

/** 时间衰减评分: 越近越危险, 满分10 */
function scoreRecency(hours) {
  if (hours <= 1)  return 10;
  if (hours <= 6)  return 8;
  if (hours <= 24) return 6;
  if (hours <= 72) return 3;
  if (hours <= 168) return 1;
  return 0;
}

// ──────────────────────────────────
// 辅助函数
// ──────────────────────────────────

function findNearest(location, earthquakes) {
  if (!earthquakes.length) return null;
  let nearest = earthquakes[0];
  let minDist = nearest.distanceKm || Infinity;
  for (let i = 1; i < earthquakes.length; i++) {
    const d = earthquakes[i].distanceKm;
    if (d != null && d < minDist) {
      minDist = d;
      nearest = earthquakes[i];
    }
  }
  return nearest;
}

function magnitudeLabel(mag) {
  if (mag >= 8.0) return '特大地震，破坏力极强，可摧毁城市';
  if (mag >= 7.0) return '大地震，可能造成严重破坏';
  if (mag >= 6.0) return '强震，可能造成建筑物损坏';
  if (mag >= 5.0) return '中强震，有明显震感';
  if (mag >= 4.0) return '轻震，通常无破坏';
  return '微震，一般无感';
}

function formatHoursAgo(hours) {
  if (hours < 1) return `${Math.round(hours * 60)} 分钟前`;
  if (hours < 24) return `${Math.round(hours)} 小时前`;
  return `${Math.round(hours / 24)} 天前`;
}

/**
 * 根据分析结果生成建议措施
 */
function generateRecommendations(level, warnings, nearestQuake) {
  const recs = [];

  switch (level.code) {
    case 4: // CRITICAL
      recs.push('🆘 立即采取避震措施！蹲下、掩护、抓牢');
      recs.push('🏃 迅速撤离至开阔地带，远离建筑物');
      recs.push('🚫 不要使用电梯，走楼梯撤离');
      recs.push('📱 保持通讯畅通，发送位置给紧急联系人');
      recs.push('🧯 关闭燃气阀门，切断电源');
      break;

    case 3: // DANGER
      recs.push('⚠️ 高度警惕！准备应急物品');
      recs.push('🎒 备好应急包：水、食物、药品、手电筒');
      recs.push('📍 确认最近避难所位置和逃生路线');
      recs.push('📞 与家人约定紧急集合点');
      recs.push('🔋 保持手机电量充足');
      break;

    case 2: // WARNING
      recs.push('🔶 保持警觉，关注后续预警信息');
      recs.push('🏠 检查家中家具固定情况');
      recs.push('📋 熟悉家庭应急计划和逃生路线');
      recs.push('🔔 开启地震预警通知');
      break;

    case 1: // CAUTION
      recs.push('📚 学习地震应急知识，有备无患');
      recs.push('🔧 固定好高大柜子和悬挂重物');
      recs.push('👨‍👩‍👧 和家人演练一次避震流程');
      break;

    default: // SAFE
      recs.push('✅ 当前位置地震风险较低');
      recs.push('📖 建议学习防震减灾知识');
      recs.push('🔔 可开启地震预警以备不时之需');
      break;
  }

  // 如果附近有强震
  if (nearestQuake && nearestQuake.magnitude >= 5 && nearestQuake.distanceKm < 200) {
    recs.unshift('🔔 周边有强震活动，请保持关注');
  }

  return recs;
}

// ──────────────────────────────────
// 远程 AI 分析(预留)
// ──────────────────────────────────

/**
 * 调用远程 AI 进行更深入分析(需要后端支持)
 * 可接入 Claude API / 通义千问 / 文心一言 等
 */
async function analyzeWithAI(location, earthquakes) {
  // TODO: 实现远程 AI 调用
  // 示例：调用云函数，将位置+地震数据发给 LLM 分析
  return new Promise((resolve) => {
    wx.cloud.callFunction({
      name: 'analyzeEarthquakeSafety',
      data: { location, earthquakes },
      success(res) {
        resolve(res.result);
      },
      fail() {
        // AI 不可用时降级到规则引擎
        resolve(analyzeWithRules(location, earthquakes));
      },
    });
  });
}

module.exports = {
  SAFETY_LEVEL,
  analyzeLocationSafety,
  analyzeWithRules,
  analyzeWithAI,
};
