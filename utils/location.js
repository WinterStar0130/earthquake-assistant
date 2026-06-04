/**
 * 位置服务工具模块
 * ==========================================
 * 定位数据源:
 *   主 — wx.getLocation (GPS/基站/WiFi, GCJ-02坐标, 兼容高德)
 */

// 哈弗辛公式 — 两点大圆距离
function haversineDistance(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180)
    * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * 定位数据源:
 *   - GPS: wx.getLocation (GCJ-02坐标, 兼容高德)
 *   - 降级: 高德 IP 定位 API
 *
 * 逆地理编码: 高德 Web Service API
 *   https://restapi.amap.com/v3/geocode/regeo
 *
 * ⚠️ 使用前请到 https://console.amap.com/ 申请 Key
 * ==========================================
 */

// ══════════════════════════════════════
// 高德 Web Service API Key
// 请替换为你自己的 Key
// ══════════════════════════════════════
const AMAP_KEY = 'YOUR_AMAP_KEY_HERE';

const AMAP_API = {
  // 逆地理编码: 坐标 → 地址
  REGEO: 'https://restapi.amap.com/v3/geocode/regeo',
  // 地理编码: 地址 → 坐标
  GEO: 'https://restapi.amap.com/v3/geocode/geo',
  // IP定位: 客户端IP → 城市级位置
  IP: 'https://restapi.amap.com/v3/ip',
  // 天气查询
  WEATHER: 'https://restapi.amap.com/v3/weather/weatherInfo',
  // 周边搜索
  AROUND: 'https://restapi.amap.com/v3/place/around',
  // 关键词搜索
  TEXT: 'https://restapi.amap.com/v3/place/text',
  // 驾车路径规划
  DRIVING: 'https://restapi.amap.com/v3/direction/driving',
};

/**
 * 获取用户当前定位 (GPS优先 + 高德IP降级)
 *
 * @param {Object} opts
 * @param {string}  opts.type         - 'wgs84' 或 'gcj02', 默认 'gcj02'(高德坐标系)
 * @param {boolean} opts.highAccuracy - 是否高精度, 默认 true
 * @param {number}  opts.timeout      - 超时(ms), 默认 15000
 * @returns {Promise<LocationResult>}
 */
function getCurrentPosition(opts = {}) {
  const {
    type = 'gcj02',
    highAccuracy = true,
    timeout = 15000,
  } = opts;

  // ── 方案A: GPS/基站/WiFi 精确定位 ──
  return new Promise((resolve) => {
    wx.getLocation({
      type,
      altitude: true,
      isHighAccuracy: highAccuracy,
      highAccuracyExpireTime: 5000,
      timeout,
      success(res) {
        resolve({
          lat: res.latitude,
          lng: res.longitude,
          accuracy: res.accuracy || 0,
          altitude: res.altitude || 0,
          horizontalAccuracy: res.horizontalAccuracy || 0,
          speed: res.speed || 0,
          locationType: 'gps',
          timestamp: Date.now(),
        });
      },
      fail() {
        // GPS 失败 → 降级到高德 IP 定位
        console.warn('[定位] GPS定位失败，尝试高德IP定位');
        resolve(getAmapIPLocation());
      },
    });
  });
}

/**
 * 方案B: 高德 IP 定位 (无需GPS, 精确到城市级别)
 * 作为 GPS 不可用时的降级方案
 */
function getAmapIPLocation() {
  return new Promise((resolve) => {
    wx.request({
      url: AMAP_API.IP,
      data: {
        key: AMAP_KEY,
        // ip 参数留空 = 自动使用客户端IP
      },
      timeout: 8000,
      success(res) {
        const data = res.data || {};
        if (data.status === '1' && data.province) {
          // IP定位成功 — 返回城市中心坐标
          const rect = data.rectangle || '';
          const [minLng, minLat] = rect ? rect.split(';')[0].split(',') : [0, 0];
          resolve({
            lat: parseFloat(minLat) || 0,
            lng: parseFloat(minLng) || 0,
            accuracy: 5000,            // IP定位精度约5km
            altitude: 0,
            horizontalAccuracy: 5000,
            speed: 0,
            locationType: 'ip',
            address: data.province + (data.city || ''),
            province: data.province || '',
            city: data.city || '',
            adcode: data.adcode || '',
            timestamp: Date.now(),
          });
        } else {
          // 彻底失败
          resolve({
            lat: 0, lng: 0, accuracy: 99999,
            altitude: 0, speed: 0,
            locationType: 'unknown',
            timestamp: Date.now(),
            error: true,
            message: '无法获取位置信息',
          });
        }
      },
      fail() {
        resolve({
          lat: 0, lng: 0, accuracy: 99999,
          altitude: 0, speed: 0,
          locationType: 'unknown',
          timestamp: Date.now(),
          error: true,
          message: '网络异常，定位服务不可用',
        });
      },
    });
  });
}

/**
 * 逆地理编码 — 高德 API (坐标 → 地址)
 *
 * @param {number} lat - 纬度 (GCJ-02)
 * @param {number} lng - 经度 (GCJ-02)
 * @returns {Promise<AddressResult>}
 */
function reverseGeocode(lat, lng) {
  return new Promise((resolve) => {
    wx.request({
      url: AMAP_API.REGEO,
      data: {
        key: AMAP_KEY,
        location: `${lng},${lat}`,   // 高德格式: lng,lat
        extensions: 'base',          // base=基本地址, all=含周边POI
        radius: 1000,
      },
      timeout: 8000,
      success(res) {
        const data = res.data || {};
        if (data.status === '1' && data.regeocode) {
          const rc = data.regeocode;
          const addr = rc.addressComponent || {};
          resolve({
            address: rc.formatted_address || '',
            province: addr.province || '',
            city: addr.city || addr.province || '',
            district: addr.district || '',
            township: addr.township || '',
            street: addr.streetNumber?.street || '',
            adcode: addr.adcode || '',
            // 周边POI(如地标建筑)
            pois: (rc.pois || []).slice(0, 3).map(p => p.name),
            // 附近道路
            roads: (rc.roads || []).slice(0, 3).map(r => r.name),
          });
        } else {
          resolve({
            address: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
            province: '', city: '', district: '',
          });
        }
      },
      fail() {
        resolve({
          address: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
          province: '', city: '', district: '',
        });
      },
    });
  });
}

/**
 * 评估定位精度等级
 */
function assessAccuracy(accuracy) {
  if (accuracy <= 10)  return { level: 'excellent', label: '高精度', color: '#4CAF50' };
  if (accuracy <= 30)  return { level: 'good',      label: '良好',   color: '#8BC34A' };
  if (accuracy <= 100) return { level: 'moderate',  label: '一般',   color: '#FFC107' };
  if (accuracy <= 5000) return { level: 'poor',     label: '精度低', color: '#FF5722' };
  return { level: 'city', label: '城市级', color: '#9E9E9E' };
}

/**
 * 查询当前位置天气 (用于防灾参考)
 */
function getWeather(adcode) {
  return new Promise((resolve) => {
    wx.request({
      url: AMAP_API.WEATHER,
      data: {
        key: AMAP_KEY,
        city: adcode,
        extensions: 'base',
      },
      timeout: 8000,
      success(res) {
        const data = res.data || {};
        if (data.status === '1' && data.lives) {
          resolve(data.lives[0] || null);
        } else {
          resolve(null);
        }
      },
      fail() { resolve(null); },
    });
  });
}

/**
 * 搜索周边避难场所 — 高德 POI 周边搜索
 *
 * @param {number} lat    - 当前纬度
 * @param {number} lng    - 当前经度
 * @param {Object} opts
 * @param {string} opts.keywords - 搜索关键词, 默认 "应急避难场所|避难所|人防工程|疏散基地"
 * @param {number} opts.radius   - 搜索半径(米), 默认 50000(50km)
 * @param {number} opts.limit    - 返回数量, 默认 20
 * @returns {Promise<Array>} 避难所列表(含距离)
 */
function searchNearbyShelters(lat, lng, opts = {}) {
  const {
    keywords = '应急避难场所|避难所|人防工程|疏散基地',
    radius = 50000,
    limit = 20,
  } = opts;

  // 并行搜索多个关键词
  const kwList = keywords.split('|');
  const searchPromises = kwList.map(kw =>
    new Promise((resolve) => {
      wx.request({
        url: AMAP_API.TEXT,
        data: {
          key: AMAP_KEY,
          keywords: kw,
          location: `${lng},${lat}`,
          radius: radius,
          offset: limit,
          page: 1,
          extensions: 'all',    // 返回详细信息(含电话、图片等)
        },
        timeout: 10000,
        success(res) {
          const data = res.data || {};
          if (data.status === '1' && data.pois) {
            resolve(data.pois.map(p => parseShelterPOI(p, lat, lng)));
          } else {
            resolve([]);
          }
        },
        fail() { resolve([]); },
      });
    })
  );

  return Promise.all(searchPromises).then(results => {
    // 合并 + 去重 + 按距离排序
    const seen = new Set();
    const merged = [];
    for (const list of results) {
      for (const s of list) {
        if (!seen.has(s.id)) {
          seen.add(s.id);
          merged.push(s);
        }
      }
    }
    merged.sort((a, b) => a.distance - b.distance);
    return merged.slice(0, limit);
  });
}

/**
 * 解析单个 POI 为避难所信息
 */
function parseShelterPOI(poi, refLat, refLng) {
  const [lng, lat] = (poi.location || '0,0').split(',').map(Number);
  const distance = haversineDistance(refLat, refLng, lat, lng);

  return {
    id: poi.id || '',
    name: poi.name || '未知避难所',
    address: poi.address || '',
    lat,
    lng,
    // 直线距离(公里)
    distance: Math.round(distance * 10) / 10,
    distanceText: distance < 1
      ? `${Math.round(distance * 1000)}m`
      : `${distance.toFixed(1)}km`,
    // 步行/驾车时间估算
    walkTime: Math.ceil(distance / 5 * 60),     // 5km/h 步行速度
    driveTime: Math.ceil(distance / 30 * 60),   // 30km/h 城市车速
    // POI 类型
    type: poi.type || '',
    typeName: poi.typecode || '',
    // 联系方式
    tel: poi.tel || [],
    // 所属区域
    province: poi.pname || '',
    city: poi.cityname || '',
    district: poi.adname || '',
    // 评级/特色
    bizExt: poi.biz_ext || {},
    // 照片
    photos: (poi.photos || []).map(p => p.url),
  };
}

/**
 * 计算两点间驾车路线距离(高德路径规划)
 * 相比直线距离更准确, 但需要额外 API 调用
 */
function getDrivingDistance(originLat, originLng, destLat, destLng) {
  return new Promise((resolve) => {
    wx.request({
      url: 'https://restapi.amap.com/v3/direction/driving',
      data: {
        key: AMAP_KEY,
        origin: `${originLng},${originLat}`,
        destination: `${destLng},${destLat}`,
        strategy: 0,     // 速度优先
      },
      timeout: 8000,
      success(res) {
        const data = res.data || {};
        if (data.status === '1' && data.route?.paths?.length) {
          const path = data.route.paths[0];
          resolve({
            distance: Math.round(path.distance / 100) / 10,   // 公里
            duration: Math.round(path.duration / 60),         // 分钟
            route: path,
          });
        } else {
          resolve(null);
        }
      },
      fail() { resolve(null); },
    });
  });
}

// ══════════════════════════════════════
// 类型定义(JS Doc)
// ══════════════════════════════════════

/**
 * @typedef {Object} LocationResult
 * @property {number} lat
 * @property {number} lng
 * @property {number} accuracy
 * @property {number} altitude
 * @property {'gps'|'ip'|'unknown'} locationType
 */

/**
 * @typedef {Object} AddressResult
 * @property {string} address
 * @property {string} province
 * @property {string} city
 * @property {string} district
 */

/**
 * 地理编码 — 高德 API (地址 → 坐标)
 *
 * @param {string} address - 详细地址，如 "北京市朝阳区建国路88号"
 * @param {string} city    - 可选，限定城市范围，提高准确度
 * @returns {Promise<GeocodeResult>}
 */
function geocodeAddress(address, city = '') {
  return new Promise((resolve, reject) => {
    wx.request({
      url: AMAP_API.GEO,
      data: {
        key: AMAP_KEY,
        address: address,
        city: city || '',       // 不传则全国搜索
        output: 'JSON',
      },
      timeout: 8000,
      success(res) {
        const data = res.data || {};
        if (data.status === '1' && data.geocodes && data.geocodes.length > 0) {
          const geo = data.geocodes[0];
          const loc = geo.location || '0,0';
          const [lng, lat] = loc.split(',').map(Number);
          resolve({
            lat,
            lng,
            address: geo.formatted_address || address,
            province: geo.province || '',
            city: geo.city || '',
            district: geo.district || '',
            adcode: geo.adcode || '',
            level: geo.level || '',     // 匹配精度: 门牌号/小区/道路/区县/城市
          });
        } else {
          reject(new Error(data.info || '地址解析失败，请检查地址是否正确'));
        }
      },
      fail(err) {
        reject(new Error('网络异常，地理编码请求失败'));
      },
    });
  });
}

module.exports = {
  AMAP_KEY,
  AMAP_API,
  getCurrentPosition,
  getAmapIPLocation,
  reverseGeocode,
  geocodeAddress,
  searchNearbyShelters,
  getDrivingDistance,
  assessAccuracy,
  getWeather,
};
