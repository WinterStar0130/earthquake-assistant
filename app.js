App({
  onLaunch() {
    // 获取系统信息，适配不同机型
    const systemInfo = wx.getSystemInfoSync();
    this.globalData.systemInfo = systemInfo;
    this.globalData.statusBarHeight = systemInfo.statusBarHeight;
  },

  globalData: {
    systemInfo: null,
    statusBarHeight: 0,
    // 地震预警状态
    alertLevel: 0,        // 0=正常, 1=注意, 2=警戒, 3=紧急
    userLocation: null,   // 用户位置
  }
});
