/**
 * Claude API 问答模块
 * ==========================================
 * 将地震数据上下文 + 用户问题发送给 Claude，
 * 返回专业应急建议。
 *
 * API: Anthropic Messages API
 *   POST https://api.anthropic.com/v1/messages
 *
 * ⚠️ 使用前请替换 ANTHROPIC_API_KEY
 *   申请地址: https://console.anthropic.com/
 * ==========================================
 */

// ══════════════════════════════════════
// 配置
// ══════════════════════════════════════
const ANTHROPIC_API_KEY = 'YOUR_ANTHROPIC_API_KEY_HERE';
const API_URL = 'https://api.anthropic.com/v1/messages';
const MODEL = 'claude-haiku-4-5-20251001'; // 快速响应，适合实时应急场景

/**
 * 应急专家系统提示词
 */
const SYSTEM_PROMPT = `你是一位专业的地震应急专家，拥有 20 年地震学和应急救援经验。

你的任务：
1. 根据用户提供的地震实时数据和个人情况，给出简洁、实用、可操作的建议
2. 优先保障人身安全，所有建议围绕"如何最大程度降低伤害"
3. 回答要具体，避免泛泛而谈；能给出数字的地方给出数字
4. 语气沉着冷静但不失紧迫感，像一位经验丰富的现场指挥官

回复格式要求：
- 使用简洁的分点或编号
- 每条建议不超过 2 行
- 重点内容用 **粗体** 标记
- 如果用户情况紧急，优先给出立即行动指令而非解释`;

/**
 * 调用 Claude API 进行地震应急问答
 *
 * @param {string} userInput  - 用户输入的文本问题
 * @param {Object} context    - 自动收集的上下文数据
 * @param {Object} context.location     - 用户位置 { lat, lng, address }
 * @param {Object} context.mySafety     - 我的位置安全分析报告(可选)
 * @param {Array}  context.earthquakes  - 最近地震列表(前5条)
 * @param {Object} context.aftershock   - 余震风险报告(可选)
 * @param {Array}  context.shelters     - 附近避难所(前3条)
 * @returns {Promise<{answer: string, model: string}>}
 */
async function askAI(userInput, context = {}) {
  // 构建上下文描述
  const contextText = buildContextText(context);

  // 构建消息
  const userMessage = `${contextText}

用户问题：${userInput}

请给出专业建议：`;

  // 调用 API (带降级)
  try {
    return await callClaude(SYSTEM_PROMPT, userMessage);
  } catch (err) {
    console.error('[Claude API] 调用失败:', err);

    // 降级: 使用本地规则引擎生成基础建议
    return fallbackResponse(userInput, context);
  }
}

/**
 * 实际调用 Anthropic Messages API
 */
function callClaude(systemPrompt, userMessage) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: API_URL,
      method: 'POST',
      header: {
        'Content-Type': 'application/json',
        'x-api-key': ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      timeout: 30000,
      data: {
        model: MODEL,
        max_tokens: 800,
        temperature: 0.7,
        system: systemPrompt,
        messages: [
          { role: 'user', content: userMessage },
        ],
      },
      success(res) {
        if (res.statusCode === 200) {
          const data = res.data;
          // 提取回复文本
          const content = data.content || [];
          const textBlocks = content.filter(c => c.type === 'text');
          const answer = textBlocks.map(t => t.text).join('\n');

          resolve({
            answer,
            model: data.model || MODEL,
            usage: data.usage || {},
          });
        } else {
          reject(new Error(`API 返回 ${res.statusCode}: ${JSON.stringify(res.data)}`));
        }
      },
      fail(err) {
        reject(err);
      },
    });
  });
}

/**
 * 构建上下文描述文本
 */
function buildContextText(context) {
  const parts = [];

  parts.push('=== 当前地震应急数据 ===');

  // 位置信息
  if (context.location) {
    const loc = context.location;
    parts.push(`📍 用户位置: ${loc.address || `${loc.lat?.toFixed(4)}, ${loc.lng?.toFixed(4)}`}`);
  }

  // 个人安全分析
  if (context.mySafety && context.mySafety.safetyLevel) {
    const s = context.mySafety;
    parts.push(`🛡️ 当前位置安全等级: ${s.safetyLevel.label} (评分 ${s.totalScore}/100)`);
    if (s.nearestQuake) {
      parts.push(`  - 最近震中: ${s.nearestQuake.place}, 震级 M${s.nearestQuake.magnitude}, 距离 ${s.nearestQuake.distanceKm}km`);
    }
  }

  // 最近地震列表
  if (context.earthquakes && context.earthquakes.length > 0) {
    parts.push(`🌍 最近地震 (前${Math.min(context.earthquakes.length, 5)}条):`);
    context.earthquakes.slice(0, 5).forEach((eq, i) => {
      parts.push(`  ${i + 1}. ${eq.place} — M${eq.magnitude}, 深度${eq.depth}km, ${eq.timeStr}${eq.distanceKm != null ? `, 距离${eq.distanceKm}km` : ''}`);
    });
  }

  // 余震风险
  if (context.aftershock && context.aftershock.riskLevel) {
    const a = context.aftershock;
    parts.push(`⚠️ 余震风险: ${a.riskLevel.label} (${a.riskLevel.desc})`);
    parts.push(`  - 24h余震概率: ${a.probability.next24h}%`);
    parts.push(`  - 48h余震概率: ${a.probability.next48h}%`);
    parts.push(`  - 已记录余震: ${a.statistics.totalAftershocks}次`);
  }

  // 附近避难所
  if (context.shelters && context.shelters.length > 0) {
    parts.push(`🏃 最近避难所:`);
    context.shelters.slice(0, 3).forEach((s, i) => {
      parts.push(`  ${i + 1}. ${s.name} — ${s.distanceText} (步行${s.walkTime}分钟)`);
    });
  }

  return parts.join('\n');
}

/**
 * 降级响应: Claude API 不可用时，基于规则生成回答
 */
function fallbackResponse(userInput, context) {
  const input = userInput.toLowerCase();
  let answer = '';

  // 关键词匹配
  if (input.includes('怎么办') || input.includes('措施') || input.includes('步骤')) {
    answer = `【应急行动步骤】

1. **立即避险**: 如果在室内，蹲下→找掩护→抓牢。远离窗户、镜子、吊灯
2. **震后撤离**: 摇晃停止后，走楼梯(禁用电梯)撤离到开阔地带
3. **检查安全**: 检查燃气是否泄漏(闻气味)、电路是否损坏
4. **保持通讯**: 用短信代替电话(减少网络压力)，向家人报平安
5. **警惕余震**: ${context.aftershock ? `未来24小时余震概率 ${context.aftershock.probability.next24h}%，` : ''}远离受损建筑`;
  } else if (input.includes('安全') || input.includes('危险') || input.includes('风险')) {
    answer = `【安全评估】

当前需注意的风险因素：
${context.mySafety ? `• 安全等级: ${context.mySafety.safetyLevel.label} (${context.mySafety.totalScore}/100分)` : '• 暂无安全分析数据'}
${context.aftershock ? `• 余震风险: ${context.aftershock.riskLevel.label}，建议保持警惕` : '• 余震数据待获取'}
• 远离老旧建筑、电线杆、山体边坡
• 随身携带手机、充电宝、水和食物`;
  } else if (input.includes('避难') || input.includes('逃生') || input.includes('路线')) {
    answer = `【避难指引】

${context.shelters && context.shelters.length > 0
    ? `最近避难所: ${context.shelters[0].name} (${context.shelters[0].distanceText})
• 步行约 ${context.shelters[0].walkTime} 分钟
• 地址: ${context.shelters[0].address}
• 建议沿主干道前往，避开窄巷和桥梁`
    : '• 建议前往最近的公园、广场或学校操场\n• 避开高楼密集区和加油站\n• 跟随官方指引前往指定避难场所'}`;
  } else if (input.includes('余震') || input.includes('还会震')) {
    answer = `【余震分析】

${context.aftershock
    ? `• 风险等级: ${context.aftershock.riskLevel.label}
• 24小时概率: ${context.aftershock.probability.next24h}%
• 48小时概率: ${context.aftershock.probability.next48h}%
• 7天概率: ${context.aftershock.probability.next7d}%
• 预估最大余震: M${context.aftershock.statistics.expectedMaxAftershock} (巴特定律)
• ${context.aftershock.recommendations ? context.aftershock.recommendations.slice(0, 3).join('\n• ') : ''}`
    : '• 余震分析需要主震数据，请先查看"余震风险"模块'}

**大森定律提示**: 余震频率随时间衰减。震后24小时内最频繁，之后逐渐减少。但较强余震可能在数周后仍会发生。`;
  } else if (input.includes('准备') || input.includes('应急包') || input.includes('物资')) {
    answer = `【应急物资清单】

🥤 **水**: 每人每天 4 升，储备 3 天量
🍞 **食物**: 罐头、压缩饼干、能量棒，储备 3 天量
💊 **药品**: 常用药、创可贴、碘伏、退烧药
🔦 **工具**: 手电筒(多备电池)、口哨、多功能刀
📻 **通讯**: 手摇发电收音机、充电宝(满电)
🧥 **衣物**: 保暖毯、雨衣、结实鞋子
📋 **文件**: 身份证复印件、保险单、紧急联系人列表

💡 将应急包放在门口或床边，确保震后能立即拿到。`;
  } else {
    answer = `感谢你的提问。作为地震应急助手，我可以帮你解答：

• 🔍 **"我该怎么办"** — 震后立即行动步骤
• 📊 **"这里安全吗"** — 基于实时数据的风险评估
• 🏃 **"最近的避难所在哪"** — 避难所位置和路线
• ⚠️ **"还会震吗"** — 余震概率和趋势分析
• 🎒 **"要准备什么"** — 应急物资清单

当前已收集的数据:
${context.mySafety ? `• 安全等级: ${context.mySafety.safetyLevel.label}` : '• 安全分析: 尚未进行(请先点击"我的位置")'}
${context.aftershock ? `• 余震风险: ${context.aftershock.riskLevel.label}` : '• 余震分析: 尚未进行(请先点击"余震风险")'}
${context.shelters ? `• 避难所: ${context.shelters.length}个` : '• 避难所: 尚未搜索(请先点击"避难位置")'}

⚠️ Claude API 未连接，以上为离线规则引擎回复。配置 API Key 后可获得更精准的建议。`;
  }

  return {
    answer,
    model: 'rule-based-fallback',
    usage: null,
  };
}

module.exports = {
  askAI,
  buildContextText,
  callClaude,
  fallbackResponse,
};
