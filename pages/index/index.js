// 引入工具模块
const earthquakeAPI = require('../../utils/earthquake');
const locationUtil = require('../../utils/location');
const aiAnalyzer = require('../../utils/ai');
const aftershockAnalyzer = require('../../utils/aftershock');
const claudeAI = require('../../utils/claude');

Page({
  data: {
    // 当前预警等级：0-正常 1-注意 2-警戒 3-紧急
    alertLevel: 0,
    alertIcon: '🟢',
    alertTitle: '当前无地震预警',
    alertSubtitle: '系统监测中 · 一切正常',

    // SOS 脉动动画
    sosPulsing: true,

    // 当前激活的功能模块
    activeFeature: '',
    activeFeatureTitle: '',

    // ── 我的位置模块状态 ──
    // locStatus: 'idle' | 'loading' | 'done' | 'error'
    locStatus: 'idle',
    locError: '',
    userLocation: null,
    safetyReport: null,

    // ── 家人平安模块状态 ──
    familyName: '',
    familyAddress: '',
    familyStatus: 'idle',    // 'idle' | 'loading' | 'done' | 'error'
    familyError: '',
    familyLoading: false,
    familyGeocode: null,     // 地址解析结果
    familyReport: null,      // 安全分析报告

    // ── 避难位置模块状态 ──
    shelterStatus: 'idle',   // 'idle' | 'loading' | 'done' | 'error'
    shelterError: '',
    shelters: [],            // 避难所列表

    // ── 余震风险模块状态 ──
    aftershockStatus: 'idle',
    aftershockError: '',
    aftershockReport: null,

    // ── AI 问答模块状态 ──
    aiInput: '',
    aiLoading: false,
    aiError: '',
    aiChatHistory: [],       // [{ role: 'user'|'assistant', content, model? }]

    // 五大功能入口
    features: [
      {
        id: 'myLocation',
        icon: '📍',
        title: '我的位置',
        desc: '实时定位与震中距离',
        color: 'red'
      },
      {
        id: 'familySafe',
        icon: '👨‍👩‍👧',
        title: '家人平安',
        desc: '一键报平安 · 互查状态',
        color: 'orange'
      },
      {
        id: 'shelter',
        icon: '🏃',
        title: '避难位置',
        desc: '最近避难所导航指引',
        color: 'green'
      },
      {
        id: 'aftershock',
        icon: '⚠️',
        title: '余震风险',
        desc: '余震概率与强度预测',
        color: 'yellow'
      },
      {
        id: 'aiQnA',
        icon: '🤖',
        title: 'AI 问答',
        desc: '地震知识 · 应急指南',
        color: 'blue'
      }
    ],

    // 随机安全提示
    randomTip: '地震时请记住：伏地、遮挡、抓牢，保护头部最重要',
    tips: [
      '地震时请记住：伏地、遮挡、抓牢，保护头部最重要',
      '远离窗户、吊灯和高大家具，防止被砸伤',
      '如果正在开车，请靠边停车，避开桥梁和隧道',
      '地震后请检查燃气是否泄漏，不要使用明火',
      '准备一个应急包：水、食物、药品、手电筒',
      '震后余震可能持续数天，请保持警惕',
      '教会孩子拨打紧急电话和家庭集合点位置'
    ]
  },

  onLoad() {
    this.updateAlertStatus();
    this.randomizeTip();
  },

  onShow() {
    // 每次显示页面时更新预警状态
    this.updateAlertStatus();
  },

  // ========== 更新预警状态 ==========
  updateAlertStatus() {
    const app = getApp();
    const level = app.globalData.alertLevel || 0;

    const alertConfig = {
      0: { icon: '🟢', title: '当前无地震预警', subtitle: '系统监测中 · 一切正常' },
      1: { icon: '🟡', title: '周边有轻微地震', subtitle: '请关注后续预警信息' },
      2: { icon: '🟠', title: '注意：中等强度地震', subtitle: '请做好防护准备' },
      3: { icon: '🔴', title: '⚠️ 紧急地震预警', subtitle: '请立即采取避震措施！' }
    };

    const config = alertConfig[level] || alertConfig[0];
    this.setData({
      alertLevel: level,
      alertIcon: config.icon,
      alertTitle: config.title,
      alertSubtitle: config.subtitle
    });
  },

  // ========== 随机安全提示 ==========
  randomizeTip() {
    const tips = this.data.tips;
    const index = Math.floor(Math.random() * tips.length);
    this.setData({ randomTip: tips[index] });
  },

  // ========== SOS 紧急求救 ==========
  onSOS() {
    wx.showModal({
      title: '⚠️ 紧急求救',
      content: '将向紧急联系人发送你的当前位置，并拨打报警电话，是否继续？',
      confirmText: '立即求救',
      cancelText: '取消',
      confirmColor: '#D63031',
      success(res) {
        if (res.confirm) {
          wx.showLoading({ title: '发送求救信号...', mask: true });
          // TODO: 调用后端接口发送求救信号
          setTimeout(() => {
            wx.hideLoading();
            wx.showToast({ title: '求救信号已发送', icon: 'success' });
            // 跳转拨打 110/120
            wx.makePhoneCall({ phoneNumber: '110' });
          }, 1500);
        }
      }
    });
  },

  // ========== 功能入口点击 ==========
  onFeatureTap(e) {
    const featureId = e.currentTarget.dataset.feature;
    const feature = this.data.features.find(f => f.id === featureId);

    if (!feature) return;

    if (this.data.activeFeature === featureId) {
      // 再次点击同一功能，关闭
      this.closeFeature();
      return;
    }

    this.setData({
      activeFeature: featureId,
      activeFeatureTitle: feature.title
    });

    // 「我的位置」需要触发定位流程
    if (featureId === 'myLocation') {
      this.startLocationAnalysis();
    }

    // 「避难位置」需要触发避难所搜索
    if (featureId === 'shelter') {
      this.onShelterSearch();
    }

    // 「余震风险」需要触发分析
    if (featureId === 'aftershock') {
      this.onAftershockAnalyze();
    }

    // 滚动到功能容器
    wx.pageScrollTo({
      selector: '.feature-container',
      duration: 300
    });
  },

  // ========== 关闭功能面板 ==========
  closeFeature() {
    this.setData({
      activeFeature: '',
      activeFeatureTitle: ''
    });
  },

  // ══════════════════════════════════════
  // 「我的位置」— 定位 + 地震API + AI分析
  // ══════════════════════════════════════

  /**
   * 启动定位分析流程
   * 步骤: ①GPS定位(+高德IP降级) → ②高德逆地理编码 → ③地震API → ④AI分析
   */
  async startLocationAnalysis() {
    this.setData({ locStatus: 'loading', locError: '' });

    try {
      // ── 步骤①: 获取用户定位 (GPS优先, 失败降级到高德IP) ──
      wx.showToast({ title: '高德定位中...', icon: 'loading', duration: 2000 });

      const location = await locationUtil.getCurrentPosition({
        type: 'gcj02',       // 高德坐标系
        highAccuracy: true,
        timeout: 15000,
      });

      console.log('[我的位置] 定位成功', location);
      this.setData({ userLocation: location });

      // ── 步骤①.5: 高德逆地理编码 (坐标→地址) ──
      let addressInfo = null;
      try {
        addressInfo = await locationUtil.reverseGeocode(location.lat, location.lng);
        console.log('[我的位置] 逆地理编码', addressInfo);
        // 合并地址信息到 location
        location.address = addressInfo.address;
        location.province = addressInfo.province;
        location.city = addressInfo.city;
        location.district = addressInfo.district;
        this.setData({ userLocation: location });
      } catch (geoErr) {
        console.warn('[我的位置] 逆地理编码失败', geoErr);
      }

      // ── 步骤②: 查询周边地震数据 ──
      wx.showToast({ title: '查询地震数据...', icon: 'loading', duration: 3000 });

      let earthquakes = [];
      try {
        earthquakes = await earthquakeAPI.fetchNearbyEarthquakes(
          location.lat,
          location.lng,
          {
            radiusKm: 500,    // 500公里范围
            minMag: 2.5,      // 最低 2.5 级
            days: 30,         // 近30天
            limit: 50,
          }
        );
        console.log(`[我的位置] USGS 返回 ${earthquakes.length} 条地震数据`);
      } catch (usgsErr) {
        console.warn('[我的位置] USGS 查询失败,尝试中国地震台网', usgsErr);
        try {
          const cencData = await earthquakeAPI.fetchCENCData();
          earthquakes = cencData.map(e => ({
            ...e,
            distanceKm: earthquakeAPI.haversineDistance(
              location.lat, location.lng, e.lat, e.lng
            ),
          }));
        } catch (cencErr) {
          console.warn('[我的位置] 中国地震台网查询也失败', cencErr);
          // 无地震数据时降级：用空数组照样生成报告
        }
      }

      // ── 步骤③: AI 安全分析 ──
      wx.showToast({ title: '分析安全性...', icon: 'loading', duration: 2000 });

      const report = await aiAnalyzer.analyzeLocationSafety(location, earthquakes, {
        useAI: false,  // 使用规则引擎(离线可用); 设 true 则调用远程 AI
      });

      console.log('[我的位置] 安全分析完成', report);

      // ── 更新全局预警等级 ──
      const app = getApp();
      app.globalData.alertLevel = report.safetyLevel.code;
      app.globalData.userLocation = location;

      this.setData({
        locStatus: 'done',
        safetyReport: report,
      });

      // 同步更新顶部预警栏
      this.updateAlertStatus();

      wx.hideToast();
    } catch (err) {
      console.error('[我的位置] 定位/分析失败', err);

      let errorMsg = '定位失败，请检查GPS是否开启';
      if (err.message) {
        errorMsg = err.message;
      } else if (err.errMsg) {
        errorMsg = err.errMsg;
      }

      this.setData({
        locStatus: 'error',
        locError: errorMsg,
      });

      wx.hideToast();
    }
  },

  /**
   * 重新定位(从错误状态或结果状态)
   */
  retryLocation() {
    this.startLocationAnalysis();
  },

  // ══════════════════════════════════════
  // 「家人平安」— 地址输入 → 地理编码 → 地震查询 → 分析
  // ══════════════════════════════════════

  onFamilyNameInput(e) {
    this.setData({ familyName: e.detail.value });
  },

  onFamilyAddressInput(e) {
    this.setData({ familyAddress: e.detail.value });
  },

  /**
   * 查询家人位置安全性
   * 流程: ①地理编码(地址→坐标) → ②地震查询 → ③AI分析 → ④简洁建议
   */
  async onFamilySearch() {
    const { familyAddress, familyName } = this.data;

    // 校验输入
    if (!familyAddress.trim()) {
      wx.showToast({ title: '请输入家人地址', icon: 'none' });
      return;
    }

    this.setData({ familyStatus: 'loading', familyLoading: true, familyError: '' });

    try {
      // ── 步骤①: 高德地理编码(地址 → 坐标) ──
      wx.showToast({ title: '地址解析中...', icon: 'loading', duration: 3000 });

      const geocode = await locationUtil.geocodeAddress(familyAddress.trim());
      console.log('[家人平安] 地理编码成功', geocode);

      // ── 步骤②: 查询周边地震 ──
      wx.showToast({ title: '查询地震数据...', icon: 'loading', duration: 3000 });

      let earthquakes = [];
      try {
        earthquakes = await earthquakeAPI.fetchNearbyEarthquakes(
          geocode.lat,
          geocode.lng,
          { radiusKm: 300, minMag: 2.5, days: 30, limit: 30 }
        );
      } catch (eqErr) {
        console.warn('[家人平安] USGS 查询失败', eqErr);
      }

      // ── 步骤③: AI 安全分析 ──
      const report = await aiAnalyzer.analyzeLocationSafety(
        { lat: geocode.lat, lng: geocode.lng },
        earthquakes,
        { useAI: false }
      );

      console.log('[家人平安] 分析完成', report);

      this.setData({
        familyStatus: 'done',
        familyLoading: false,
        familyGeocode: geocode,
        familyReport: report,
      });

      wx.hideToast();
    } catch (err) {
      console.error('[家人平安] 查询失败', err);

      this.setData({
        familyStatus: 'error',
        familyLoading: false,
        familyError: err.message || '查询失败，请检查地址是否正确',
      });

      wx.hideToast();
    }
  },

  // ══════════════════════════════════════
  // 「避难位置」— 定位 → 搜索避难所 → 导航
  // ══════════════════════════════════════

  /**
   * 搜索附近避难场所
   * 如果已有用户定位则直接搜索，否则先获取定位
   */
  async onShelterSearch() {
    this.setData({ shelterStatus: 'loading', shelterError: '' });

    try {
      // 获取当前定位(如果还没有)
      let location = this.data.userLocation;
      if (!location || !location.lat) {
        wx.showToast({ title: '获取定位中...', icon: 'loading', duration: 2000 });
        location = await locationUtil.getCurrentPosition({ type: 'gcj02', timeout: 10000 });
        this.setData({ userLocation: location });
      }

      // 搜索避难所
      wx.showToast({ title: '搜索避难场所...', icon: 'loading', duration: 3000 });
      const shelters = await locationUtil.searchNearbyShelters(location.lat, location.lng, {
        keywords: '应急避难场所|避难所|人防工程|疏散基地',
        radius: 50000,
        limit: 15,
      });

      console.log(`[避难位置] 找到 ${shelters.length} 个避难场所`, shelters);
      this.setData({
        shelterStatus: 'done',
        shelters: shelters,
      });

      wx.hideToast();
    } catch (err) {
      console.error('[避难位置] 搜索失败', err);
      this.setData({
        shelterStatus: 'error',
        shelterError: err.message || '搜索失败，请检查网络和定位',
      });
      wx.hideToast();
    }
  },

  /**
   * 点击避难所卡片 → 打开微信地图导航
   */
  onShelterTap(e) {
    const shelter = e.currentTarget.dataset.shelter;
    if (!shelter) return;

    wx.showActionSheet({
      itemList: ['🗺️ 查看地图', '🧭 导航到这里', '📞 拨打电话' + (shelter.tel?.length ? '' : ' (暂无电话)')],
      success(res) {
        switch (res.tapIndex) {
          case 0:
            // 打开微信内置地图查看位置
            wx.openLocation({
              latitude: shelter.lat,
              longitude: shelter.lng,
              name: shelter.name,
              address: shelter.address,
              scale: 16,
            });
            break;
          case 1:
            // 打开导航
            wx.openLocation({
              latitude: shelter.lat,
              longitude: shelter.lng,
              name: shelter.name,
              address: shelter.address,
              scale: 16,
            });
            break;
          case 2:
            if (shelter.tel && shelter.tel.length) {
              wx.makePhoneCall({ phoneNumber: shelter.tel[0] });
            } else {
              wx.showToast({ title: '该避难所暂无电话', icon: 'none' });
            }
            break;
        }
      },
    });
  },

  // ══════════════════════════════════════
  // 「余震风险」— 地震数据 → 大森定律 → 概率预测
  // ══════════════════════════════════════

  async onAftershockAnalyze() {
    this.setData({ aftershockStatus: 'loading', aftershockError: '' });

    try {
      wx.showToast({ title: '获取地震数据...', icon: 'loading', duration: 3000 });

      // 获取用户位置
      let location = this.data.userLocation;
      if (!location || !location.lat) {
        location = await locationUtil.getCurrentPosition({ type: 'gcj02', timeout: 10000 });
        this.setData({ userLocation: location });
      }

      // 查询更大范围的地震数据 (余震分析需要更广的地震序列)
      let earthquakes = [];
      try {
        earthquakes = await earthquakeAPI.fetchNearbyEarthquakes(
          location.lat, location.lng,
          { radiusKm: 1000, minMag: 1.0, days: 90, limit: 200 }
        );
      } catch (e) {
        console.warn('[余震] USGS查询失败', e);
      }

      // 使用已有地震数据作为补充
      if (earthquakes.length === 0) {
        earthquakes = await earthquakeAPI.fetchLatestEarthquakes('all_month', '2.5');
      }

      wx.showToast({ title: '大森定律分析中...', icon: 'loading', duration: 2000 });

      // 余震分析
      const report = aftershockAnalyzer.analyzeAftershockRisk(earthquakes, location);

      console.log('[余震风险] 分析完成', report);

      this.setData({
        aftershockStatus: 'done',
        aftershockReport: report,
      });

      wx.hideToast();
    } catch (err) {
      console.error('[余震风险] 分析失败', err);
      this.setData({
        aftershockStatus: 'error',
        aftershockError: err.message || '数据获取失败，请检查网络',
      });
      wx.hideToast();
    }
  },

  // ══════════════════════════════════════
  // 「AI 问答」— 收集上下文 → Claude API → 展示回答
  // ══════════════════════════════════════

  onAIInput(e) {
    this.setData({ aiInput: e.detail.value, aiError: '' });
  },

  onQuickAsk(e) {
    const q = e.currentTarget.dataset.q;
    this.setData({ aiInput: q });
    this.onAISend();
  },

  async onAISend() {
    const input = this.data.aiInput.trim();
    if (!input || this.data.aiLoading) return;

    // 添加到对话历史
    const history = [...this.data.aiChatHistory, { role: 'user', content: input }];
    this.setData({
      aiChatHistory: history,
      aiInput: '',
      aiLoading: true,
      aiError: '',
    });

    try {
      wx.showToast({ title: 'AI 分析中...', icon: 'loading', duration: 5000 });

      // 自动收集上下文
      const context = this.collectAIContext();

      // 调用 Claude API
      const result = await claudeAI.askAI(input, context);

      // 添加 AI 回复
      this.setData({
        aiChatHistory: [...this.data.aiChatHistory, {
          role: 'assistant',
          content: result.answer,
          model: result.model,
        }],
        aiLoading: false,
      });

      wx.hideToast();
    } catch (err) {
      console.error('[AI问答] 失败', err);
      this.setData({
        aiLoading: false,
        aiError: err.message || 'AI 暂时不可用，请稍后重试',
      });
      wx.hideToast();
    }
  },

  /**
   * 自动收集当前所有可用的上下文数据
   */
  collectAIContext() {
    const ctx = {};

    // 我的位置
    if (this.data.userLocation) {
      ctx.location = this.data.userLocation;
    }

    // 我的位置安全分析
    if (this.data.safetyReport) {
      ctx.mySafety = this.data.safetyReport;
    }

    // 最近地震(从安全报告中取)
    if (this.data.safetyReport && this.data.safetyReport.nearestQuake) {
      ctx.earthquakes = [this.data.safetyReport.nearestQuake];
    }

    // 余震风险
    if (this.data.aftershockReport) {
      ctx.aftershock = this.data.aftershockReport;
    }

    // 避难所
    if (this.data.shelters && this.data.shelters.length > 0) {
      ctx.shelters = this.data.shelters.slice(0, 3);
    }

    return ctx;
  },

  // ========== 分享配置 ==========
  onShareAppMessage() {
    return {
      title: '地震应急助手 — 守护您和家人的安全',
      path: '/pages/index/index'
    };
  }
});
