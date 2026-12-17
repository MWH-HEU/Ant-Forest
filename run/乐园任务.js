/*
 * 自动执行乐园任务
 * 1. enterLimitedBenefitPage进入限时福利页面（打开蚂蚁森林 → 进入乐园 → 进入限时福利）
 * 2. 限时福利页面：循环领取所有能量 → 循环执行任务（特殊任务优先，普通任务仅限玩一玩）
 * 3. 玩一玩任务完成后退出页面（直接切入支付宝 → 切入失败或不在限时福利页面则重新打开限时福利继续）
 * 4. 特殊任务完成后退出重置（最小化+杀掉支付宝）再重新进入限时福利页面
 */
let { config, storage_name: _storage_name } = require('../config.js')(runtime, global)
let args = config.parseExecArgv()
let sRequire = require('../lib/SingletonRequirer.js')(runtime, global)
let automator = sRequire('Automator')
let { debugInfo, warnInfo, errorInfo, infoLog, logInfo, debugForDev } = sRequire('LogUtils')
let commonFunction = sRequire('CommonFunction')
let widgetUtils = sRequire('WidgetUtils')
let FloatyInstance = sRequire('FloatyUtil')
let LogFloaty = sRequire('LogFloaty')
let runningQueueDispatcher = sRequire('RunningQueueDispatcher')
let localOcrUtil = require('../lib/LocalOcrUtil.js')
let OpenCvUtil = require('../lib/OpenCvUtil.js')
let FileUtils = require('../lib/prototype/FileUtils.js')
let killProcessUtil = require('../lib/KillProcessUtil.js')
let widgetInspector = require('../lib/WidgetInspector.js')(runtime, global)
let SwitchToApp = require('../lib/SwitchToApp.js')(runtime, global)

function killApps () {
  try {
    let killSuccess = killProcessUtil.kill(config.package_name || 'com.eg.android.AlipayGphone')
    taskLog('支付宝 → ' + (killSuccess ? '✓ 已杀掉' : '✗ 失败'))
  } catch (e) {
    taskLog('支付宝 → ✗ 失败: ' + e)
  }
}

function exitScript () {
  commonFunction.minimize()
  sleep(1000)
  killApps()
  sleep(1000)
  runningQueueDispatcher.removeRunningTask()
  exit()
}

runningQueueDispatcher.addRunningTask()

// 调试日志（仅悬浮窗显示，不写入文件）
function taskLog (msg) {
  LogFloaty.pushLog(msg)
}

if (!commonFunction.ensureAccessibilityEnabled()) {
  errorInfo('获取无障碍权限失败')
  exit()
}

// 音量由父脚本控制

// ============ 工具函数 ============

function openAntForest () {
  taskLog('进入蚂蚁森林')

  home()
  sleep(1000)
  app.startActivity({
    action: 'VIEW',
    data: 'alipays://platformapi/startapp?appId=60000002',
    packageName: config.package_name
  })

  let confirm = widgetUtils.widgetGetOne(/^打开$/, 3000)
  if (confirm) {
    automator.clickCenter(confirm)
  }


  // 等待进入首页
  let waitCount = 0
  while (!widgetUtils.homePageWaiting() && waitCount++ < 6) {
    sleep(2000)
  }

  // while 退出后，waitCount >= 6 说明超时未进入首页
  if (waitCount >= 6) {
    errorInfo('进入蚂蚁森林失败')
    return false
  }
  sleep(4000)
  return true
}

/**
 * 通用OCR识别并点击指定关键字（带重试）
 */
function clickByOcr (keyword, timeout) {
  if (!localOcrUtil.enabled) return false
  let deadline = new Date().getTime() + (timeout || 5000)
  while (new Date().getTime() < deadline) {
    commonFunction.requestScreenCaptureOrRestart()
    sleep(1000)
    let screen = commonFunction.captureScreen()
    if (screen) {
      let results = localOcrUtil.recognizeWithBounds(screen, null, keyword)
      screen.recycle()
      if (results && results.length > 0) {
        let match = results[0]
        taskLog('OCR找到"' + keyword + '"，点击: (' + match.bounds.centerX() + ', ' + match.bounds.centerY() + ')')
        automator.click(match.bounds.centerX(), match.bounds.centerY())
        sleep(1000)
        return true
      }
    }
    sleep(1000)
  }
  return false
}

/**
 * 通用点击指定入口：优先模板图片匹配（templateKey），失败回退到OCR识别
 * 参考神奇鱼塘 clickGetEnergy 的模板优先+OCR兜底策略（均只执行一次，不带超时重试）
 * @param {string} keyword - OCR识别用的关键字
 * @param {string} templateKey - config.image_config 中的模板图片key
 * @returns {boolean} 是否成功点击
 */
function clickByTemplateFirst (keyword, templateKey) {
  // 方案1：模板图片匹配（优先）
  if (config.image_config && config.image_config[templateKey]) {
    try {
      let screen = commonFunction.captureScreen()
      if (screen) {
        let match = OpenCvUtil.findByGrayBase64(screen, config.image_config[templateKey], false)
        screen.recycle()
        if (match) {
          let centerX = Math.round(match.centerX())
          let centerY = Math.round(match.centerY())
          taskLog('模板匹配找到"' + keyword + '": 点击: (' + centerX + ', ' + centerY + ')')
          automator.click(centerX, centerY)
          sleep(1000)
          return true
        }
        taskLog('模板匹配未找到"' + keyword + '"，回退到OCR')
      } else {
        taskLog('截屏失败，回退到OCR')
      }
    } catch (e) {
      taskLog('模板匹配异常: ' + e + '，回退到OCR')
    }
  } else {
    taskLog('未配置' + templateKey + '模板，使用OCR')
  }

  // 方案2：OCR识别（兜底，只执行一次）
  if (clickByOcr(keyword, 5000)) return true
  return false
}

/**
 * 遍历可见控件，匹配文本并点击
 * @param {RegExp} pattern - 匹配文本的正则（如 /^领取$/）
 * @returns {boolean} 是否找到并点击成功
 */
function findAndClickByTextVisible (pattern) {
  let result = widgetInspector.detectAllNodesVisible()
  for (let node of result.nodes) {
    if (pattern.test(node.text)) {
      let bd = node.bounds
      if (bd) {
        taskLog('找到"' + node.text + '"，点击: (' + bd.centerX() + ', ' + bd.centerY() + ')')
        automator.click(bd.centerX(), bd.centerY())
        return true
      }
    }
  }
  return false
}

// ============ 任务流程 ============

const TASK_BUTTONS = ['去完成']
const TASK_SPECIALS = ['玩任意一款游戏']
const TASK_SKIP_KEYWORDS = []
const ROW_TOLERANCE = 100
let taskFailed = false

/**
 * 在指定行（±ROW_TOLERANCE px）查找关键词
 * @returns {string|null} 命中的关键词
 */
function findKeywordInSameRow (allNodes, centerY, keywords, matchMode) {
  matchMode = matchMode || 'indexOf'
  for (let node of allNodes) {
    let text = node.text
    if (!text || !node.bounds) continue
    for (let kw of keywords) {
      let matched = (matchMode === 'exact') ? (text === kw) : (text.indexOf(kw) >= 0)
      if (matched && Math.abs(node.bounds.centerY() - centerY) <= ROW_TOLERANCE) {
        return kw
      }
    }
  }
  return null
}

/**
 * 查找并执行任务：特殊任务优先，普通任务仅限同行带"玩一玩"
 * @returns {boolean} 是否找到并执行了任务
 */
function executeOneTask () {
  let allNodes = widgetInspector.detectAllNodesVisible().nodes
  if (!allNodes || allNodes.length === 0) return false

  for (let node of allNodes) {
    let text = node.text
    if (!text || !node.bounds) continue
    if (TASK_BUTTONS.indexOf(text) < 0) continue

    let centerY = node.bounds.centerY()

    // 排除项（当前为空）
    if (findKeywordInSameRow(allNodes, centerY, TASK_SKIP_KEYWORDS)) continue

    // 特殊任务
    if (findKeywordInSameRow(allNodes, centerY, TASK_SPECIALS)) {
      let special = classifySpecialTask(allNodes, centerY)
      if (!special.matched) {
        taskLog('特殊任务未识别到时长，跳过')
        continue
      }
      taskLog('找到特殊任务按钮: "' + text + '" 点击: (' + node.bounds.centerX() + ', ' + node.bounds.centerY() + ')，任务时长 ' + special.seconds + 's')
      automator.click(node.bounds.centerX(), node.bounds.centerY())
      sleep(10000)

      // 检查"秒玩"/"玩游戏得骰子"/"去游戏领取礼品"，控件优先、OCR兜底；没有则下滑一次再判断，最多 5 次
      let clicked = false
      for (let i = 0; i < 5; i++) {
        clicked = findAndClickByTextVisible(/玩游戏得骰子|去游戏领取礼品/)
        if (!clicked) clicked = clickByOcr('秒玩|玩游戏得骰子|去游戏领取礼品', 5000)
        if (clicked) break

        taskLog('未找到"秒玩"/"玩游戏得骰子"/"去游戏领取礼品"，下滑一次（第 ' + (i + 1) + ' 次）')
        let h = config.device_height
        // 随机滑动：从65%-75%高度开始，随机下滑15%-25%距离，延时100-400ms随机
        let startY = h * (0.65 + Math.random() * 0.10)
        let endY = startY - h * (0.15 + Math.random() * 0.10)
        let duration = 100 + Math.random() * 300
        automator.gestureDown(Math.round(startY), Math.round(endY), duration)
        sleep(2000)
      }
      if (!clicked) taskLog('下滑 5 次仍未找到"秒玩"/"玩游戏得骰子"/"去游戏领取礼品"')

      // 等待秒数+5s
      taskLog('等待 ' + special.seconds + 's 任务，实际等待 ' + (special.seconds + 5) + 's')
      sleep((special.seconds + 5) * 1000)

      // 退出重置（最小化+杀掉支付宝，不退出脚本），再重新进入限时福利页面
      taskLog('特殊任务执行完毕，退出重置后重新进入限时福利页面')
      commonFunction.minimize()
      sleep(1000)
      killApps()
      sleep(1000)
      enterLimitedBenefitPage()
      return true
    }

    // 普通任务：同行必须带"玩一玩"
    if (!findKeywordInSameRow(allNodes, centerY, ['玩一玩'])) continue

    taskLog('找到玩一玩任务按钮: "' + text + '" 点击: (' + node.bounds.centerX() + ', ' + node.bounds.centerY() + ')')
    automator.click(node.bounds.centerX(), node.bounds.centerY())
    sleep(4000)
    if (!waitForGameComplete()) taskFailed = true
    return true
  }

  taskLog('未找到可执行的任务')
  return false
}

/**
 * 任务流程：循环领能量 + 执行任务
 */
function doTaskPage () {
  taskLog('开始执行限时福利任务')

  let maxRounds = 30
  while (maxRounds-- > 0) {
    claimAllEnergy()
    if (!executeOneTask()) {
      taskLog('没有可执行的任务，任务流程结束')
      break
    }
    if (taskFailed) break
  }
}

/**
 * 判断同行是否为特殊任务：匹配 "玩任意一款游戏\d+s"，返回是否匹配及秒数
 * @returns {{matched: boolean, seconds: number}}
 */
function classifySpecialTask (allNodes, centerY) {
  for (let node of allNodes) {
    let text = node.text
    if (!text) continue
    if (!node.bounds) continue
    if (Math.abs(node.bounds.centerY() - centerY) >= 100) continue
    let m = text.match(/玩任意一款游戏(\d+)s/)
    if (m) return { matched: true, seconds: parseInt(m[1]) }
  }
  return { matched: false, seconds: 0 }
}

/**
 * 判断是否在蚂蚁森林首页（需同时找到"蚂蚁森林"和"森林广场"）
 * @returns {boolean}
 */
function isOnAntForestPage () {
  let result = widgetUtils.widgetWaiting('蚂蚁森林', '蚂蚁森林首页', 10000)
  if (!result) {
    taskLog('未检测到"蚂蚁森林"，不在蚂蚁森林界面')
    return false
  }
  let squareResult = widgetUtils.widgetWaiting('森林广场', '蚂蚁森林首页', 10000)
  if (!squareResult) {
    taskLog('未检测到"森林广场"，不在蚂蚁森林界面')
    return false
  }
  taskLog('检测到"蚂蚁森林"和"森林广场"，确认在蚂蚁森林界面')
  return true
}

/**
 * 判断是否在乐园页面（检测"每日领取上限"或"开宝箱...绿色能量"或"今日已开绿洲宝箱"）
 * 限时福利是浮层，打开时乐园控件仍存在，需先排除限时福利浮层
 * @returns {boolean}
 */
function isOnParkPage () {
  // 限时福利浮层打开时，乐园控件仍存在，先排除
  if (isOnLimitedBenefitPage()) return false
  // textMatches为全文匹配，需用.*通配匹配包含关键字的完整文本
  let result = widgetUtils.widgetWaiting('.*每日领取上限.*|.*开宝箱.*绿色能量.*|.*今日已开绿洲宝箱.*', '乐园页面', 10000)
  if (!result) {
    taskLog('未检测到乐园页面特征控件，不在乐园页面')
    return false
  }
  taskLog('检测到乐园页面特征控件，确认在乐园页面')
  return true
}

/**
 * 判断是否在限时福利页面（完全匹配"每日签到"或"开10个乐园宝箱"）
 * @returns {boolean}
 */
function isOnLimitedBenefitPage () {
  // 限时福利是浮层，widgetWaiting的findOne可能找不到浮层控件，改用detectAllNodesVisible
  // 先等待页面加载完成
  sleep(4000)
  let allNodes = widgetInspector.detectAllNodesVisible().nodes
  for (let node of allNodes) {
    // 完全匹配"每日签到"或"开10个乐园宝箱"
    if (node.text === '每日签到' || node.text === '开10个乐园宝箱') {
      taskLog('检测到"每日签到/开10个乐园宝箱"，确认在限时福利页面')
      sleep(2000)
      return true
    }
  }
  taskLog('未检测到"每日签到/开10个乐园宝箱"，不在限时福利页面')
  return false
}

/**
 * 确保在限时福利页面
 * 1. 已在限时福利页面 → 返回true
 * 2. 不在乐园页面 → 返回false
 * 3. 在乐园页面 → 模板优先/OCR兜底进入限时福利 → 再检测一次
 * @returns {boolean} 是否成功确保在限时福利页面
 */
function ensureOnLimitedBenefitPage () {
  // 1. 已在限时福利页面
  if (isOnLimitedBenefitPage()) return true
  // 2. 不在乐园页面 → 失败
  if (!isOnParkPage()) return false
  // 3. 在乐园页面，模板优先/OCR兜底进入限时福利
  taskLog('在乐园页面，进入限时福利')
  if (!clickByTemplateFirst('限时福利', 'limited_time_welfare')) return false
  sleep(4000)
  return isOnLimitedBenefitPage()
}

/**
 * 重新进入限时福利页面
 * 打开蚂蚁森林 → 模板优先/OCR兜底进入乐园 → 进入限时福利
 * 单次执行，失败返回false
 * @returns {boolean} 是否成功进入限时福利页面
 */
function enterLimitedBenefitPage () {
  taskLog('尝试进入限时福利页面')
  if (!openAntForest()) {
    taskLog('进入蚂蚁森林失败')
    return false
  }
  // 调用乐园界面之前，判断是否在蚂蚁森林首页
  if (!isOnAntForestPage()) {
    taskLog('不在蚂蚁森林首页')
    return false
  }
  sleep(4000)

  taskLog('查找乐园入口')
  if (!clickByTemplateFirst('乐园', 'paradise_icon')) {
    taskLog('未找到乐园入口')
    return false
  }
  sleep(4000)

  // 确保在限时福利页面（已在则直接成功，在乐园则模板优先/OCR兜底进入，否则失败）
  if (ensureOnLimitedBenefitPage()) {
    taskLog('成功进入限时福利页面')
    return true
  }
  taskLog('未进入限时福利页面')
  return false
}

/**
 * 遍历点击所有"领取"按钮（重复直到找不到）
 */
function claimAllEnergy () {
  while (findAndClickByTextVisible(/^领取$/)) {
    sleep(4000)
  }
}

/**
 * 等待玩一玩任务完成
 * 1. 每轮等待"已完成"最多10秒（最多36次）
 * 2. 退出玩一玩页面：直接切入支付宝 → 切入失败或不在限时福利页面则重新打开限时福利页面
 * @returns {boolean} 是否成功回到限时福利页面
 */
function waitForGameComplete () {
  taskLog('进入玩一玩页面，等待"已完成"状态，最多检查36次')

  let maxChecks = 36
  for (let check = 0; check < maxChecks; check++) {
    let completed = widgetUtils.widgetGetOne('已完成', 10000)
    if (completed) {
      taskLog('检测到已完成')
      break
    }
  }

  // 退出玩一玩页面，与每日任务waitForTaskComplete一致
  taskLog('任务完成，退出页面')
  sleep(1000)

  let pkg = config.package_name || 'com.eg.android.AlipayGphone'

  // 1. 直接切入支付宝（不做包名检查）
  taskLog('切入支付宝')
  let switched = SwitchToApp.switchToApp({
    pkg: pkg,
    cardText: '支付宝',
    onLog: taskLog
  })
  sleep(2000)

  // 2. 切入失败或切入后不在限时福利页面，重新打开限时福利页面
  if (!switched || !isOnLimitedBenefitPage()) {
    taskLog('切入失败或不在限时福利页面，重新打开限时福利页面')
    return enterLimitedBenefitPage()
  }
  taskLog('已回到限时福利页面')
  return true
}

// ============ 主流程 ============

function main () {
  // 音量上键退出脚本（在独立线程中轮询检测）
  infoLog('运行中可按音量上键关闭', true)
  threads.start(function () {
    events.observeKey()
    events.on("key_down", function (keyCode, event) {
      if (keyCode === 24) {
        toastLog('用户按音量上键，退出脚本')
        exitScript()
      }
    })
  })

  // 1. 进入限时福利页面（打开蚂蚁森林 → 进入乐园 → 进入限时福利，单次执行，失败则退出）
  if (!enterLimitedBenefitPage()) {
    errorInfo('进入限时福利页面失败，结束乐园任务')
    exitScript()
  }

  // 2. 限时福利页面：循环领能量 + 执行任务
  doTaskPage()

  // 3. 任务完成
  if (taskFailed) {
    taskLog('任务异常结束，退出脚本')
  } else {
    taskLog('所有任务已完成，返回原页面')
  }
  exitScript()
}

main()
