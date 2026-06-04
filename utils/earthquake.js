/**
 * 地震数据 API 工具模块
 * ==========================================
 * 数据源:
 *   1. USGS Earthquake API (主) — earthquake.usgs.gov
 *   2. 中国地震台网 (辅)   — data.earthquake.cn
 *
 * USGS GeoJSON 实时推送(每分钟更新):
 *   https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/{type}_{period}.geojson
 *
 * USGS FDSN 查询接口:
 *   https://earthquake.usgs.gov/fdsnws/event/1/query
 *   参数: latitude, longitude, maxradiuskm, minmagnitude, starttime, endtime,
 *         orderby, limit, format
 * ==========================================
 */

const API = {
  // USGS — 实时地震列表(GeoJSON快照)
  USGS_FEED: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/',

  // USGS — 按位置/时间/震级查询
  USGS_QUERY: 'https://earthquake.usgs.gov/fdsnws/event/1/query',

  // 中国地震台网 — 地震列表
  CENC_LIST: 'https://data.earthquake.cn/data/earthquake_list.json',

  // 中国地震台网 — 按条件查询
  CENC_QUERY: 'https://data.earthquake.cn/data/query',
};

/**
 * 从 USGS 获取周边地震数据
 * @param {number} lat   - 纬度
 * @param {number} lng   - 经度
 * @param {Object} opts  - 可选参数
 * @param {number} opts.radiusKm  - 搜索半径(公里), 默认 500
 * @param {number} opts.minMag    - 最低震级, 默认 2.5
 * @param {number} opts.days      - 查询天数范围, 默认 30
 * @param {number} opts.limit     - 最大返回条数, 默认 50
 * @returns {Promise<Array>} 地震事件列表
 */
function fetchNearbyEarthquakes(lat, lng, opts = {}) {
  const {
    radiusKm = 500,
    minMag = 2.5,
    days = 30,
    limit = 50,
  } = opts;

  // 构造查询 URL
  const now = new Date();
  const start = new Date(now.getTime() - days * 86400000);

  const params = new URLSearchParams({
    format: 'geojson',
    latitude: String(lat),
    longitude: String(lng),
    maxradiuskm: String(radiusKm),
    minmagnitude: String(minMag),
    starttime: start.toISOString(),
    endtime: now.toISOString(),
    orderby: 'time',
    limit: String(limit),
  });

  const url = `${API.USGS_QUERY}?${params.toString()}`;

  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method: 'GET',
      timeout: 10000,
      success(res) {
        if (res.statusCode === 200 && res.data) {
          const features = res.data.features || [];
          resolve(parseUSGSFeatures(features, lat, lng));
        } else {
          reject(new Error(`USGS API 返回 ${res.statusCode}`));
        }
      },
      fail(err) {
        reject(err);
      },
    });
  });
}

/**
 * 获取全球最新地震(用于首页概览)
 * @param {string} period - all_hour / all_day / all_week / all_month
 * @param {string} type   - significant / 4.5 / 2.5 / 1.0 / all
 * @returns {Promise<Array>}
 */
function fetchLatestEarthquakes(period = 'all_day', type = '2.5') {
  const url = `${API.USGS_FEED}${type}_${period}.geojson`;

  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method: 'GET',
      timeout: 10000,
      success(res) {
        if (res.statusCode === 200 && res.data) {
          resolve(parseUSGSFeatures(res.data.features || []));
        } else {
          reject(new Error(`USGS Feed 返回 ${res.statusCode}`));
        }
      },
      fail(err) {
        reject(err);
      },
    });
  });
}

/**
 * 解析 USGS GeoJSON features 为统一格式
 * @param {Array} features - GeoJSON features
 * @param {number} refLat  - 参考纬度(用于计算距离)
 * @param {number} refLng  - 参考经度(用于计算距离)
 * @returns {Array} 统一格式的地震事件列表
 */
function parseUSGSFeatures(features, refLat, refLng) {
  return features.map((f) => {
    const props = f.properties || {};
    const geom = f.geometry || {};
    const coords = geom.coordinates || [0, 0, 0];

    const eqLat = coords[1];
    const eqLng = coords[0];
    const depth = coords[2];

    // 计算与参考点的距离
    const distance = (refLat != null && refLng != null)
      ? haversineDistance(refLat, refLng, eqLat, eqLng)
      : null;

    return {
      id: f.id || props.ids || '',
      // 震级
      magnitude: props.mag || 0,
      // 位置描述
      place: props.place || '未知位置',
      // 经纬度
      lat: eqLat,
      lng: eqLng,
      // 深度(公里)
      depth: Math.round(depth * 10) / 10,
      // 发生时间
      time: props.time || 0,
      timeStr: formatTime(props.time),
      // 距参考点距离(公里)
      distanceKm: distance != null ? Math.round(distance * 10) / 10 : null,
      // 震级类型
      magType: props.magType || '',
      // 数据来源
      source: props.net || 'usgs',
      // 是否有海啸预警
      tsunami: props.tsunami === 1,
      // 是否有警报
      alert: props.alert || 'green',
      // 事件类型
      type: props.type || 'earthquake',
      // 详情 URL
      url: props.url || '',
      // 受影响人数估算
      felt: props.felt || 0,
      // CDI (社区震感指数)
      cdi: props.cdi || 0,
      // 烈度 MMI
      mmi: props.mmi || 0,
    };
  });
}

/**
 * Haversine 公式 — 计算两点间的大圆距离
 * @returns {number} 距离(公里)
 */
function haversineDistance(lat1, lng1, lat2, lng2) {
  const R = 6371; // 地球半径 (km)
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * 格式化时间戳为可读字符串
 */
function formatTime(ts) {
  if (!ts) return '未知';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 从中国地震台网获取地震数据(备用)
 * 注: 该端点可能需根据实际接口调整
 */
function fetchCENCData() {
  return new Promise((resolve, reject) => {
    wx.request({
      url: API.CENC_LIST,
      method: 'GET',
      timeout: 10000,
      success(res) {
        if (res.statusCode === 200 && res.data) {
          // 数据字段名需根据实际响应调整
          const list = Array.isArray(res.data) ? res.data
            : (res.data.data || res.data.records || res.data.list || []);
          resolve(list);
        } else {
          reject(new Error(`中国地震台网返回 ${res.statusCode}`));
        }
      },
      fail(err) {
        reject(err);
      },
    });
  });
}

module.exports = {
  API,
  fetchNearbyEarthquakes,
  fetchLatestEarthquakes,
  fetchCENCData,
  haversineDistance,
};
