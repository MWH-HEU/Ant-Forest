let { config, storage_name: _storage_name } = require('../config.js')(runtime, global)
let args = config.parseExecArgv()
let sRequire = require('../lib/SingletonRequirer.js')(runtime, global)
let automator = sRequire('Automator')
let { debugInfo, warnInfo, errorInfo, infoLog, logInfo, debugForDev } = sRequire('LogUtils')
let commonFunction = sRequire('CommonFunction')
let widgetUtils = sRequire('WidgetUtils')
let resourceMonitor = require('../lib/ResourceMonitor.js')(runtime, global)
let FloatyInstance = sRequire('FloatyUtil')
let NotificationHelper = sRequire('Notification')
let LogFloaty = sRequire('LogFloaty')
let localOcrUtil = require('../lib/LocalOcrUtil.js')
let OpenCvUtil = require('../lib/OpenCvUtil.js')
let killProcessUtil = require('../lib/KillProcessUtil.js')
let widgetInspector = require('../lib/WidgetInspector.js')(runtime, global)
let SwitchToApp = require('../lib/SwitchToApp.js')(runtime, global)

// 神奇物种 appId：68687886（与 unit/神奇物种万能卡.js 一致）

function taskLog (msg) {
  LogFloaty.pushLog(msg)
}

function killApps () {
  try {
    let success = killProcessUtil.kill(config.package_name || 'com.eg.android.AlipayGphone')
    taskLog('支付宝 → ' + (success ? '✓ 已杀掉' : '✗ 失败'))
  } catch (e) {
    taskLog('kill进程失败: ' + e)
  }
}

let runningQueueDispatcher = sRequire('RunningQueueDispatcher')
runningQueueDispatcher.addRunningTask()

if (!FloatyInstance.init()) {
  toastLog('初始化悬浮窗失败')
  exit()
}
FloatyInstance.enableLog()
if (!commonFunction.ensureAccessibilityEnabled()) {
  errorInfo('获取无障碍权限失败')
  exit()
}
config.show_debug_log = true
commonFunction.autoSetUpBangOffset(true)

let executeByTimeTask = args.executeByTimeTask
if (executeByTimeTask) {
  // 注册自动移除运行中任务
  commonFunction.registerOnEngineRemoved(function () {
    config.resetBrightness && config.resetBrightness()
    runningQueueDispatcher.removeRunningTask(true, true,
      () => {
        config.isRunning = false
      }
    )
  }, 'main')
}

// 音量上键退出脚本（在独立线程中轮询检测）
infoLog('运行中可按音量上键关闭', true)
threads.start(function () {
  events.observeKey()
  events.on('key_down', function (keyCode, event) {
    if (keyCode === 24) {
      toastLog('用户按音量上键，退出脚本')
      killApps()
      runningQueueDispatcher.removeRunningTask()
      exit()
    }
  })
})

// ============================================================
// 核心逻辑：神奇物种
// ============================================================

// 遍历所有控件，正则匹配文本并点击（参考限时道具兑换 findAndClickByText）
function findAndClickByText (pattern) {
  let result = widgetInspector.detectAllNodes()
  for (let node of result.nodes) {
    if (pattern.test(node.text)) {
      let bd = node.bounds
      if (bd && bd.centerX() >= 0 && bd.centerX() <= config.device_width
          && bd.centerY() >= 0 && bd.centerY() <= config.device_height) {
        taskLog('找到"' + node.text + '"，点击: (' + bd.centerX() + ', ' + bd.centerY() + ')')
        automator.click(bd.centerX(), bd.centerY())
        return true
      }
    }
  }
  return false
}

// 遍历可见区域内的控件，正则匹配文本并点击（参考限时道具兑换 findAndClickByTextVisible）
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

// 判断当前可见控件中是否存在匹配文本
function hasTextVisible (pattern) {
  let result = widgetInspector.detectAllNodesVisible()
  for (let node of result.nodes) {
    if (node.text && pattern.test(node.text)) {
      return true
    }
  }
  return false
}

// 返回上一页
function goBack () {
  back()
  sleep(4000)
}

// 打开进入神奇物种的函数
function openMagicSpecies () {
  taskLog('进入神奇物种')

  home()
  sleep(1000)

  // 先杀掉支付宝进程，强制冷启动进入神奇物种主页面（避免停留在好友的卡等子页面）
  killApps()
  sleep(2000)

  app.startActivity({
    action: 'VIEW',
    data: 'alipays://platformapi/startapp?appId=68687886',
    packageName: config.package_name
  })

  // 处理"打开"确认弹窗
  let confirm = widgetUtils.widgetGetOne(/^打开$/, 3000)
  if (confirm) {
    automator.clickCenter(confirm)
  }


  // 每天第一次进入会自动抽取一张卡片，点击"收下"（可能不是第一次进入，无"收下"则跳过，不退出）
  collectFirstCard()

  // 等待进入神奇物种页面
  sleep(4000)

  if (!isOnMagicSpeciesPage()) {
    LogFloaty.pushErrorLog('不在神奇物种页面，退出脚本')
    return false
  }
  taskLog('进入神奇物种成功')
  return true
}

// 判断是否在神奇物种的函数（需全部匹配："领抽卡机会 抽好友卡片 抽卡截止日期"）
function isOnMagicSpeciesPage () {
  let texts = ['领抽卡机会', '抽好友卡片', '抽卡截止日期.*']
  for (let i = 0; i < texts.length; i++) {
    let result = widgetUtils.widgetWaiting('^' + texts[i] + '$', texts[i], 4000)
    if (!result) {
      taskLog('未检测到"' + texts[i] + '"，不在神奇物种界面')
      return false
    }
    taskLog('检测到"' + texts[i] + '"')
  }
  sleep(4000) // 等待界面加载完成
  taskLog('已确认在神奇物种界面')
  return true
}

// 判断是否在新版好友的卡页面（任一文本匹配即视为成功："好友的卡" "你帮他抽的卡" "更多好友"）
function isOnFriendCardPage () {
  let texts = ['好友的卡', '你帮他抽的卡', '更多好友']
  for (let i = 0; i < texts.length; i++) {
    let result = widgetUtils.widgetWaiting('^' + texts[i] + '$', texts[i], 4000)
    if (result) {
      taskLog('检测到"' + texts[i] + '"，确认在好友的卡页面')
      sleep(4000) // 等待界面加载完成
      return true
    }
  }
  taskLog('未检测到"好友的卡 你帮他抽的卡 更多好友"任一文本，不在好友的卡页面')
  return false
}

// 判断是否在旧版好友的卡页面（任一文本匹配："好友的卡" "点击抽卡" "今日次数"），供帮好友抽卡任务使用
function isOnOldFriendCardPage () {
  let texts = ['好友的卡', '点击抽卡', '今日次数.*']
  for (let i = 0; i < texts.length; i++) {
    let result = widgetUtils.widgetWaiting('^' + texts[i] + '$', texts[i], 4000)
    if (result) {
      taskLog('检测到"' + texts[i] + '"，确认在旧版好友的卡页面')
      sleep(4000) // 等待界面加载完成
      return true
    }
  }
  taskLog('未检测到"好友的卡 点击抽卡 今日次数"任一文本，不在旧版好友的卡页面')
  return false
}

// ============ OCR 识别辅助（新版页面多为图片/无文本控件） ============

// 截屏并OCR识别全部文本，返回 [{label, bounds}]
// 传入 pattern 时限时重试，直到识别到匹配文本（或超时）
function ocrScanAll (pattern, timeout) {
  if (!localOcrUtil.enabled) {
    taskLog('OCR未启用，无法识别')
    return []
  }
  let deadline = new Date().getTime() + (timeout || 0)
  while (true) {
    commonFunction.requestScreenCaptureOrRestart()
    sleep(1000)
    let results = []
    let screen = commonFunction.captureScreen()
    if (screen) {
      results = localOcrUtil.recognizeWithBounds(screen, null) || []
      screen.recycle()
    } else {
      taskLog('截屏失败')
    }

    if (!pattern) return results
    for (let i = 0; i < results.length; i++) {
      if (pattern.test(results[i].label || '')) return results
    }
    if (new Date().getTime() >= deadline) {
      taskLog('OCR重试超时，未识别到目标文本')
      return results
    }
    sleep(1000)
  }
}

// OCR 判断抽卡结果：'notOwned' | 'owned' | null（限时重试等待弹窗）
function getCardResultType () {
  let results = ocrScanAll(/未拥有|已拥有/, 10000)
  if (!results.length) {
    taskLog('OCR未识别到任何文本')
    return null
  }
  let notOwned = false
  let owned = false
  for (let i = 0; i < results.length; i++) {
    let label = results[i].label || ''
    if (/未拥有/.test(label)) {
      notOwned = true
    } else if (/已拥有/.test(label)) {
      owned = true
    }
  }
  if (notOwned) {
    taskLog('OCR识别到"未拥有"')
    return 'notOwned'
  }
  if (owned) {
    taskLog('OCR识别到"已拥有"')
    return 'owned'
  }
  taskLog('OCR未识别到"未拥有"或"已拥有"')
  return null
}

// 点击锚点文本下方、屏幕水平居中的 OCR 关键词
// keywordRegexes 按顺序尝试；锚点找不到时以屏幕 70% 高度作为锚点
function clickOcrBelowAnchor (keywordRegexes, anchorRegex) {
  // 限时重试，直到目标关键词出现
  let combinedRegex = new RegExp(keywordRegexes.map(function (r) { return r.source }).join('|'))
  let results = ocrScanAll(combinedRegex, 4000)
  if (!results.length) {
    taskLog('OCR未识别到任何文本')
    return false
  }

  let anchorY = null
  for (let i = 0; i < results.length; i++) {
    if (results[i].bounds && anchorRegex.test(results[i].label)) {
      anchorY = results[i].bounds.centerY()
      taskLog('OCR锚点"' + results[i].label + '" Y=' + anchorY)
      break
    }
  }
  if (anchorY === null) {
    anchorY = Math.round(config.device_height * 0.7)
    taskLog('OCR未找到锚点，按屏幕70%高度 Y=' + anchorY)
  }

  for (let k = 0; k < keywordRegexes.length; k++) {
    let best = null
    for (let i = 0; i < results.length; i++) {
      let r = results[i]
      if (!r.bounds) continue
      if (r.bounds.centerY() <= anchorY) continue
      if (!keywordRegexes[k].test(r.label)) continue
      if (!best || r.bounds.centerY() < best.bounds.centerY()) best = r
    }
    if (best) {
      let x = Math.round(config.device_width / 2)
      let y = Math.round(best.bounds.centerY())
      taskLog('OCR找到"' + best.label + '"，点击: (' + x + ', ' + y + ')')
      automator.click(x, y)
      return true
    }
  }
  taskLog('OCR未找到锚点下方的目标关键词')
  return false
}

// ============ 空文本 Button 辅助（新版交换页按钮无文本） ============

// OCR 识别文本并点击其中心（可选点击/空按钮兜底用）
function clickOcrText (keywordRegex, timeout) {
  let results = ocrScanAll(keywordRegex, timeout)
  if (!results.length) {
    taskLog('OCR兜底未识别到任何文本')
    return false
  }
  for (let i = 0; i < results.length; i++) {
    let r = results[i]
    if (!r.bounds) continue
    if (!keywordRegex.test(r.label || '')) continue
    let x = Math.round(r.bounds.centerX())
    let y = Math.round(r.bounds.centerY())
    taskLog('OCR兜底找到"' + r.label + '"，点击: (' + x + ', ' + y + ')')
    automator.click(x, y)
    sleep(1000)
    return true
  }
  taskLog('OCR兜底未找到目标文本')
  return false
}

// 获取空文本的可点击 Button，默认排除全屏蒙层
function getEmptyButtons (includeFullScreen) {
  let buttons = []
  try {
    let nodes = className('android.widget.Button').clickable().find()
    for (let i = 0; i < nodes.size(); i++) {
      let node = nodes.get(i)
      let text = ''
      let desc = ''
      try { text = node.text() || '' } catch (e) {}
      try { desc = node.desc() || '' } catch (e) {}
      if (text || desc) continue
      let bounds = null
      try { bounds = node.bounds() } catch (e) {}
      if (!bounds) continue
      let fullScreen = (bounds.right - bounds.left) >= config.device_width * 0.9 && (bounds.bottom - bounds.top) >= config.device_height * 0.9
      if (!includeFullScreen && fullScreen) continue
      buttons.push({ node: node, bounds: bounds, centerX: bounds.centerX(), centerY: bounds.centerY(), fullScreen: fullScreen })
    }
  } catch (e) {
    taskLog('获取空按钮异常: ' + e)
  }
  return buttons
}

// 点击"交换"：交换页两个空按钮 y 相同，x 大的是交换
function clickExchangeButton () {
  let buttons = getEmptyButtons(false)
  if (!buttons.length) {
    taskLog('未找到空按钮（交换），改用OCR兜底')
    return clickOcrText(/交换/, 4000)
  }
  let target = buttons[0]
  for (let i = 1; i < buttons.length; i++) {
    if (buttons[i].centerX > target.centerX) target = buttons[i]
  }
  taskLog('点击"交换"空按钮 (' + target.centerX + ', ' + target.centerY + ')，空按钮共' + buttons.length + '个')
  automator.click(target.centerX, target.centerY)
  sleep(4000)
  return true
}

// 点击"好的"：确认交换页4个空按钮，下方一对中 y 小的是好的
function clickGoodButton () {
  let buttons = getEmptyButtons(false)
  if (buttons.length < 2) {
    taskLog('空按钮不足（好的），改用OCR兜底')
    return clickOcrText(/好的/, 4000)
  }
  buttons.sort(function (a, b) { return a.centerY - b.centerY })
  let target = buttons[buttons.length - 2] // 最下方两个中 y 较小的
  taskLog('点击"好的"空按钮 (' + target.centerX + ', ' + target.centerY + ')，空按钮共' + buttons.length + '个')
  automator.click(target.centerX, target.centerY)
  sleep(4000)
  return true
}

// 点击"继续抽卡"：排除全屏蒙层后，y 小的是继续抽卡
function clickContinueDrawButton () {
  let buttons = getEmptyButtons(false)
  if (!buttons.length) {
    taskLog('未找到空按钮（继续抽卡），改用OCR兜底')
    return clickOcrText(/继续抽卡/, 4000)
  }
  buttons.sort(function (a, b) { return a.centerY - b.centerY })
  let target = buttons[0]
  taskLog('点击"继续抽卡"空按钮 (' + target.centerX + ', ' + target.centerY + ')，空按钮共' + buttons.length + '个')
  automator.click(target.centerX, target.centerY)
  sleep(4000)
  return true
}

// 循环尝试点击多个关键词：命中任意一个即返回 true（用于“通知好友|获得交换机会”等多选一场景）
function findAndClickAny (patterns) {
  for (let i = 0; i < patterns.length; i++) {
    if (findAndClickByTextVisible(patterns[i])) {
      return true
    }
  }
  return false
}

// 点击屏幕宽度20%、高度65%处（仅用于送好友卡片时的兜底选择）
function clickExchangeCardByPosition () {
  let x = parseInt(config.device_width * 0.2)
  let y = parseInt(config.device_height * 0.65)
  taskLog('送好友卡片兜底：点击屏幕(' + x + ', ' + y + ')')
  automator.click(x, y)
  sleep(4000)
  return true
}

// 全屏识别纯数字控件，点击最大的数字（必须大于1）；onlyBelowTop 为 true 时要求数字中心 Y 大于 0.3 屏幕高度
function clickExchangeCardByMaxNumber (onlyBelowTop) {
  let result = widgetInspector.detectAllNodesVisible()

  // 找所有纯数字控件，记录数字最大的
  let maxNum = -1
  let maxNode = null
  let minY = onlyBelowTop ? config.device_height * 0.3 : 0
  for (let n of result.nodes) {
    if (!n.text || !n.bounds) continue
    if (n.bounds.centerY() <= minY) continue
    let cx = n.bounds.centerX()
    let cy = n.bounds.centerY()
    // 过滤中心点位于屏幕上下边缘的节点（半露出卡片点击会报“点击区域超出屏幕外”）
    if (cx <= 0 || cy <= config.device_height * 0.05 || cx >= config.device_width || cy >= config.device_height * 0.95) {
      if (n.text.match(/^\d+$/)) {
        taskLog('跳过超出屏幕的节点"' + n.text + '": (' + cx + ', ' + cy + ')')
      }
      continue
    }
    let m = n.text.match(/^\d+$/)
    if (m) {
      let num = parseInt(m[0], 10)
      if (num > maxNum) {
        maxNum = num
        maxNode = n
      }
    }
  }

  if (maxNode && maxNum > 1) {
    taskLog('点击最大数字 ' + maxNum + '，位置：(' + maxNode.bounds.centerX() + ', ' + maxNode.bounds.centerY() + ')')
    automator.click(maxNode.bounds.centerX(), maxNode.bounds.centerY())
    sleep(4000)
    return true
  }

  taskLog('未找到大于1的数字卡片')
  return false
}

// 旧版交换流程（供帮好友抽卡任务沿用）：OCR 识别"通知/交换"后选卡、交换
function doExchangeFlow () {
  taskLog('=== 执行旧版交换流程 ===')

  // OCR 点击"通知"或"交换"（锚点下方，屏幕水平居中），然后点击发送
  if (!clickOcrBelowAnchor([/通知/, /交换/], /未拥有/)) {
    LogFloaty.pushErrorLog('未找到"通知"或"交换"')
    return false
  }
  sleep(4000)

  // 点击发送（新版仍是文本，无需修改）
  if (!findAndClickByTextVisible(/^发送$/)) {
    LogFloaty.pushErrorLog('未找到"发送"')
    return false
  }
  sleep(4000)

  // 选择交换卡片：必须存在大于1的卡片，否则跳过本次交换
  if (!clickExchangeCardByMaxNumber()) {
    taskLog('无大于1的卡，跳过本次交换')
    goBack()
    return true
  }

  // 点击"交换"（两个空按钮中 x 大的）
  if (!clickExchangeButton()) {
    LogFloaty.pushErrorLog('未找到"交换"按钮')
    return false
  }

  // 点击"好的"（相当于旧版"确认交换"）
  if (!clickGoodButton()) {
    LogFloaty.pushErrorLog('未找到"好的"按钮')
    return false
  }
  sleep(4000)

  // 交换完成后不再点击"继续抽卡"（实测点击后仍停留原页面），直接返回好友的卡页面
  goBack()
  return true
}

// 处理"已拥有"的放弃流程（新版"放弃"改用OCR识别）
function doGiveUpFlow () {
  taskLog('=== OCR检测到"已拥有"，执行放弃流程 ===')

  // OCR 点击"放弃"（锚点"已拥有"下方，屏幕水平居中）
  if (!clickOcrBelowAnchor([/放弃/], /已拥有/)) {
    LogFloaty.pushErrorLog('未找到"放弃"')
    return false
  }
  sleep(4000)

  // 点击"确定放弃"
  if (!findAndClickByTextVisible(/^确定放弃$/)) {
    LogFloaty.pushErrorLog('未找到"确定放弃"')
    return false
  }
  sleep(4000)
  return true
}

// 判断剩余次数是否为0（匹配"剩余 N次"，允许中间空格）
function isTodayCountZero () {
  let result = widgetInspector.detectAllNodesVisible()
  for (let n of result.nodes) {
    if (n.text && /^剩余\s*\d+\s*次$/.test(n.text)) {
      let m = n.text.match(/^剩余\s*(\d+)\s*次$/)
      if (m && parseInt(m[1], 10) === 0) {
        taskLog('检测到"' + n.text + '"，剩余次数为0')
        return true
      }
    }
  }
  return false
}

// 每天第一次进入神奇物种会自动抽取一张卡片，需手动点击"收下"，再点"继续抽卡"；等待5s后点击（控件失败则OCR兜底），返回 false 不退出（可能不是第一次进入，无"收下"可点）
function collectFirstCard () {
  sleep(5000)
  if (!findAndClickByTextVisible(/^收下$/)) {
    // 控件未识别到时 OCR 兜底
    clickOcrText(/^收下$/, 2000)
  }
  sleep(2000)
  if (!findAndClickByTextVisible(/^继续抽卡$/)) {
    // 控件未识别到时 OCR 兜底
    clickOcrText(/^继续抽卡$/, 2000)
  }
  return false
}

// 集齐卡片后合成勋章：已进入合成界面，取截止日期 y 触发合成
function synthesizeMedal () {
  // 已进入合成界面：点击 0.1 屏幕宽度，y 取"抽卡截止日期.*"的 y
  let dateY = null
  let pageResult = widgetInspector.detectAllNodesVisible()
  for (let n of pageResult.nodes) {
    if (n.text && /抽卡截止日期.*/.test(n.text) && n.bounds) {
      dateY = n.bounds.centerY()
      break
    }
  }
  if (dateY === null) {
    LogFloaty.pushErrorLog('未找到"抽卡截止日期.*"的 y，无法继续合成')
    return false
  }

  let x = parseInt(config.device_width * 0.1)
  let y = parseInt(dateY)
  taskLog('合成界面点击 0.1 屏幕宽度: (' + x + ', ' + y + ')')
  automator.click(x, y)
  sleep(4000)

  // 后续流程：等待"点击合成勋章"出现，超时4s，等待后sleep 4s
  widgetUtils.widgetWaiting('^点击合成勋章$', '点击合成勋章', 4000)
  sleep(4000)

  if (!findAndClickByTextVisible(/^点击合成勋章$/)) {
    taskLog('未找到"点击合成勋章"，说明已合成，正常返回')
    return true
  }

  // 等待2s后点击"确认"（可能已勾选"下次不提示确认"，弹窗未出现则跳过）
  sleep(2000)
  findAndClickByTextVisible(/^确认$/)

  // 等待"关闭"出现（合成完成），超时4s，完全匹配，等待后sleep 4s
  widgetUtils.widgetWaiting('^关闭$', '关闭', 4000)
  sleep(4000)

  if (!findAndClickByTextVisible(/^关闭$/)) {
    LogFloaty.pushErrorLog('未找到"关闭"，异常退出')
    exitScript()
    return false
  }

  sleep(4000)
  taskLog('合成勋章完成，任务结束')
  return true
}

// 判断是否已集齐卡片：遍历"收集进度"文本，存在"数字/数字"且两数相等则已集齐；已集齐后合成勋章
function checkCardCollected () {
  let result = widgetInspector.detectAllNodesVisible()

  for (let n of result.nodes) {
    if (!n.text || !n.bounds || !/收集进度/.test(n.text)) continue
    let m = n.text.match(/(\d+)\s*[\/／]\s*(\d+)/)
    if (!m) continue
    let a = parseInt(m[1], 10)
    let b = parseInt(m[2], 10)
    taskLog('收集进度"' + n.text + '": ' + a + '/' + b)
    if (a === b) {
      taskLog('已集齐卡片（' + a + '/' + b + '），任务完成')
      // 点击"收集进度"文本进入合成界面，等待1s
      taskLog('点击"收集进度"文本进入合成界面: "' + n.text + '" (' + n.bounds.centerX() + ', ' + n.bounds.centerY() + ')')
      automator.click(n.bounds.centerX(), n.bounds.centerY())
      sleep(1000)
      // 合成勋章
      synthesizeMedal()
      return true
    }
  }

  taskLog('未检测到已集齐的收集进度')
  return false
}

// 刮卡：抽卡流程后重新进入首页，点击"(数字)"入口（无则点固定点），再执行刮卡领奖
function doScratchCards () {
  taskLog('=== 检查并刮卡 ===')

  // 重新打开神奇物种，回到首页
  if (!openMagicSpecies()) {
    LogFloaty.pushErrorLog('重新进入神奇物种失败，跳过刮卡')
    return false
  }

  // 收集所有"(数字)"节点（如"(2)"、"（3）"）
  let nodes = widgetInspector.detectAllNodesVisible().nodes
  let targets = []
  for (let n of nodes) {
    if (n.text && /[（(]\d+[)）]/.test(n.text) && n.bounds) {
      targets.push({ text: n.text, x: n.bounds.centerX(), y: n.bounds.centerY() })
    }
  }

  if (targets.length > 0) {
    taskLog('检测到' + targets.length + '个"(数字)"，逐个点击')
    for (let i = 0; i < targets.length; i++) {
      taskLog('点击"' + targets[i].text + '": (' + targets[i].x + ', ' + targets[i].y + ')')
      automator.click(targets[i].x, targets[i].y)
      sleep(1000)
    }
  } else {
    taskLog('未检测到"(数字)"，无需刮卡')
    return true
  }

  // 存在"刮卡领奖"说明可以刮卡领奖
  if (!hasTextVisible(/^刮卡领奖$/)) {
    taskLog('未检测到"刮卡领奖"，无需刮卡')
    return true
  }

  let maxRounds = 30 // 防御死循环
  while (maxRounds-- > 0) {
    let hasClaim = hasTextVisible(/^刮卡领奖$/)
    let hasNext = hasTextVisible(/^刮下一张$/)

    // 既无「刮下一张」也无「刮卡领奖」才结束
    if (!hasClaim && !hasNext) {
      taskLog('既无"刮下一张"也无"刮卡领奖"，刮卡结束')
      break
    }

    // 先点击「刮卡领奖」
    if (hasClaim) {
      if (!findAndClickByTextVisible(/^刮卡领奖$/)) {
        taskLog('点击"刮卡领奖"失败')
        break
      }
      sleep(2000)
    }

    // 有「刮下一张」则继续下一张
    if (findAndClickByTextVisible(/^刮下一张$/)) {
      taskLog('点击"刮下一张"')
      sleep(2000)
      continue
    }
  }
  taskLog('=== 刮卡结束 ===')
  return true
}

// ============ 任务流程 ============

const TASK_BUTTONS = ['去完成', '去逛逛', '去送卡']
const TASK_SPECIALS = ['送好友卡片', '帮好友抽卡']
const TASK_SKIP_KEYWORDS = [] // 无排除项
const ROW_TOLERANCE = 100

// 判断是否在任务页面：需匹配"任务奖励"和"我的道具"，且存在"去完成/去逛逛/去送卡/已完成"任一
function isOnTaskPage () {
  if (!widgetUtils.widgetWaiting('^任务奖励$', '任务奖励', 4000)) {
    taskLog('未检测到"任务奖励"，不在任务页面')
    return false
  }
  if (!widgetUtils.widgetWaiting('^我的道具$', '我的道具', 4000)) {
    taskLog('未检测到"我的道具"，不在任务页面')
    return false
  }
  let result = widgetInspector.detectAllNodesVisible()
  for (let n of result.nodes) {
    if (n.text && /^(去完成|去逛逛|去送卡|已完成)$/.test(n.text)) {
      taskLog('检测到"' + n.text + '"，确认在任务页面')
      return true
    }
  }
  taskLog('未检测到"去完成/去逛逛/去送卡/已完成"，不在任务页面')
  return false
}

// 进入任务页面：重新进入神奇物种后点击"领抽卡机会"
function openTaskPage () {
  taskLog('进入任务页面')
  if (!openMagicSpecies()) {
    LogFloaty.pushErrorLog('进入神奇物种失败')
    return false
  }
  if (!findAndClickByTextVisible(/^领抽卡机会$/)) {
    LogFloaty.pushErrorLog('未找到"领抽卡机会"')
    return false
  }
  sleep(4000)
  if (!isOnTaskPage()) {
    LogFloaty.pushErrorLog('未进入任务页面')
    return false
  }
  return true
}

// 领取当前页面所有奖励：循环点击"立即领取"直到没有
function claimAllRewards () {
  let count = 0
  while (count < 20 && findAndClickByTextVisible(/^立即领取$/)) {
    count++
    taskLog('领取奖励，第' + count + '次')
    sleep(2000)
  }
  if (count > 0) taskLog('共领取奖励 ' + count + ' 次')
}

// 在指定行（±100px）查找关键词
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

// 获取同行任务耗时秒数（支持 s/S/秒），无则返回 0
function getTaskSecondsInSameRow (allNodes, centerY) {
  for (let node of allNodes) {
    let text = node.text
    if (!text || !node.bounds) continue
    if (Math.abs(node.bounds.centerY() - centerY) > ROW_TOLERANCE) continue
    let m = text.match(/(\d+)\s*[sS秒]/)
    if (m) {
      return parseInt(m[1], 10)
    }
  }
  return 0
}

// 任务页下滑（初版参数：起点40%~60%，距离20%~30%；使用 gestureDown）
function scrollDownForTask () {
  let h = config.device_height
  let dist = (0.20 + Math.random() * 0.10) * h
  let startY = Math.round(h * (0.40 + Math.random() * 0.20))
  let endY = Math.round(startY + dist)
  automator.gestureDown(startY, endY, 100 + Math.round(Math.random() * 300))
  sleep(2000)
}

// 特殊任务：送好友卡片
function doGiftCardTask () {
  taskLog('=== 送好友卡片 ===')
  sleep(4000)

  // 判断是否在"我的图鉴"页面：三个文本都要匹配
  if (!widgetUtils.widgetWaiting('^全部图鉴$', '全部图鉴', 4000) ||
      !widgetUtils.widgetWaiting('^发现物种$', '发现物种', 4000) ||
      !widgetUtils.widgetWaiting('^我的勋章$', '我的勋章', 4000)) {
    LogFloaty.pushErrorLog('未进入"我的图鉴"页面')
    return false
  }
  taskLog('已进入我的图鉴页面')

  // 选择卡片：优先点击大于1且在 0.3 屏幕高度以下的最大数字，最多下滑10次
  let clicked = false
  for (let i = 0; i < 10; i++) {
    if (clickExchangeCardByMaxNumber(true)) {
      clicked = true
      break
    }
    taskLog('未找到大于1的数字，下滑第' + (i + 1) + '次')
    scrollDownForTask()
  }
  if (!clicked) {
    taskLog('下滑10次仍未找到大于1的数字，点击固定点')
    clickExchangeCardByPosition()
  }

  // 判断卡片页面：赠送、保存都要匹配
  if (!widgetUtils.widgetWaiting('^赠送$', '赠送', 4000) ||
      !widgetUtils.widgetWaiting('^保存$', '保存', 4000)) {
    LogFloaty.pushErrorLog('未进入卡片页面（赠送/保存）')
    return false
  }

  if (!findAndClickByTextVisible(/^赠送$/)) {
    LogFloaty.pushErrorLog('未找到"赠送"')
    return false
  }
  sleep(2000)
  taskLog('送好友卡片完成')
  return true
}

// 特殊任务：帮好友抽卡（执行一次抽卡，无论是否交换）
function doHelpFriendDrawTask () {
  taskLog('=== 帮好友抽卡 ===')
  sleep(4000)
  if (!isOnOldFriendCardPage()) {
    LogFloaty.pushErrorLog('未进入旧版好友的卡页面')
    return false
  }

  if (!findAndClickByTextVisible(/^点击抽卡$/)) {
    LogFloaty.pushErrorLog('未找到"点击抽卡"')
    return false
  }
  sleep(6000)

  // 旧版任务：无论结果如何都进行交换
  if (!doExchangeFlow()) {
    taskLog('交换流程失败，帮抽任务视为完成')
  }
  taskLog('帮好友抽卡完成')
  return true
}

// 任务完成后返回任务页面（最多 back 5 次）
function waitForTaskComplete () {
  taskLog('任务完成，返回任务页面')
  sleep(2000)

  let pkg = config.package_name || 'com.eg.android.AlipayGphone'
  if (currentPackage() !== pkg) {
    taskLog('当前不在支付宝，切入支付宝')
    let switched = SwitchToApp.switchToApp({
      pkg: pkg,
      cardText: '支付宝',
      onLog: taskLog
    })
    if (!switched) {
      taskLog('切入支付宝失败，重新进入任务页面')
      commonFunction.minimize()
      sleep(1000)
      return openTaskPage()
    }
    sleep(4000)
  }

  for (let i = 0; i < 5; i++) {
    if (isOnTaskPage()) {
      taskLog('已回到任务页面')
      return true
    }
    taskLog('第' + (i + 1) + '次back')
    goBack()
    sleep(2000)
  }

  taskLog('back 5 次仍未回到任务页面，重新进入')
  commonFunction.minimize()
  sleep(1000)
  return openTaskPage()
}

// 执行一个任务，成功执行返回 true
function executeOneTask () {
  let allNodes = widgetInspector.detectAllNodesVisible().nodes
  for (let node of allNodes) {
    let text = node.text
    if (!text || !node.bounds) continue
    if (TASK_BUTTONS.indexOf(text) < 0) continue

    let centerY = node.bounds.centerY()

    // 排除项（当前无）
    if (findKeywordInSameRow(allNodes, centerY, TASK_SKIP_KEYWORDS)) {
      continue
    }

    // 特殊任务
    let special = findKeywordInSameRow(allNodes, centerY, TASK_SPECIALS)
    if (special) {
      taskLog('发现特殊任务: ' + special)
      automator.click(node.bounds.centerX(), node.bounds.centerY())
      sleep(2000)
      let ok = false
      if (special === '送好友卡片') {
        ok = doGiftCardTask()
      } else if (special === '帮好友抽卡') {
        ok = doHelpFriendDrawTask()
      }
      if (!ok) {
        taskLog('特殊任务执行失败: ' + special)
      }
      waitForTaskComplete()
      return true
    }

    // 普通任务：只执行匹配到 \d+s 的任务
    let sec = getTaskSecondsInSameRow(allNodes, centerY)
    if (sec <= 0) {
      taskLog('同行未识别到耗时，跳过按钮: ' + text)
      continue
    }

    taskLog('执行普通任务: ' + text + '，等待 ' + (sec + 5) + 's')
    automator.click(node.bounds.centerX(), node.bounds.centerY())
    sleep((sec + 5) * 1000)
    waitForTaskComplete()
    return true
  }
  taskLog('未找到可执行的任务')
  return false
}

// 查找并点击"使用"按钮，跳过同行（±100px）存在"万能卡道具"文本的使用
function findAndClickUseExcludingUniversalCard () {
  let nodes = widgetInspector.detectAllNodesVisible().nodes
  for (let n of nodes) {
    if (!n.text || !n.bounds || !/^使用$/.test(n.text)) continue
    let y = n.bounds.centerY()

    // 同行是否存在"万能卡道具"（|deltaY| < 100）
    let isUniversal = false
    for (let m of nodes) {
      if (m.text && /万能卡道具/.test(m.text) && m.bounds &&
          Math.abs(m.bounds.centerY() - y) < 100) {
        isUniversal = true
        break
      }
    }
    if (isUniversal) {
      taskLog('跳过"万能卡道具"同行的"使用"')
      continue
    }

    taskLog('点击"使用": (' + n.bounds.centerX() + ', ' + y + ')')
    automator.click(n.bounds.centerX(), n.bounds.centerY())
    return true
  }
  return false
}

// 使用道具：点击"我的道具"，循环使用直到没有"使用"（跳过万能卡道具同行的使用）
function useAllItems () {
  taskLog('=== 使用道具 ===')

  if (!findAndClickByTextVisible(/^我的道具$/)) {
    taskLog('未找到"我的道具"，跳过道具使用')
    return false
  }
  sleep(4000)

  let maxRounds = 20
  while (maxRounds-- > 0) {
    if (!findAndClickUseExcludingUniversalCard()) {
      taskLog('没有可用的"使用"按钮（或仅剩万能卡），道具使用结束')
      break
    }
    sleep(2000)

    // 下次不再提醒
    if (findAndClickByTextVisible(/^下次不再提醒$/)) {
      sleep(1000)
    }

    // 点击与"再想想"同行且 x 小于屏幕宽度75%的"使用"
    let nodes = widgetInspector.detectAllNodesVisible().nodes
    let thinkAgainY = null
    for (let n of nodes) {
      if (n.text && /^再想想$/.test(n.text) && n.bounds) {
        thinkAgainY = n.bounds.centerY()
        break
      }
    }
    if (thinkAgainY !== null) {
      for (let n of nodes) {
        if (n.text && /^使用$/.test(n.text) && n.bounds &&
            n.bounds.centerX() < config.device_width * 0.75 &&
            Math.abs(n.bounds.centerY() - thinkAgainY) <= ROW_TOLERANCE) {
          taskLog('点击确认弹窗中的"使用"')
          automator.click(n.bounds.centerX(), n.bounds.centerY())
          sleep(4000)
          break
        }
      }
    }

    // OCR 识别"收下"（可选）
    clickOcrText(/^收下$/, 2000)
  }
  taskLog('=== 道具使用结束 ===')
  return true
}

// 任务流程：每轮先领奖，再执行一个任务，直到没有任务；最后使用道具
function doTaskPage () {
  taskLog('=== 任务流程开始 ===')

  if (!openTaskPage()) {
    LogFloaty.pushErrorLog('进入任务页面失败')
    return false
  }

  let maxRounds = 30 // 防御死循环
  while (maxRounds-- > 0) {
    // 每轮开头先领取所有奖励
    claimAllRewards()

    if (!executeOneTask()) {
      taskLog('没有可执行的任务，任务流程结束')
      break
    }
  }

  // 所有任务结束后使用道具
  useAllItems()

  taskLog('=== 任务流程结束 ===')
  return true
}

// ============ 抽卡流程（新版页面） ============

// 新版抽卡/确认交换按钮：无文本 android.widget.Button 中 x 最小的
function clickEmptyButtonMinX (label) {
  let buttons = getEmptyButtons(false)
  if (!buttons.length) {
    taskLog('未找到无文本的' + label + '按钮')
    return false
  }
  let target = buttons[0]
  for (let i = 1; i < buttons.length; i++) {
    if (buttons[i].centerX < target.centerX) target = buttons[i]
  }
  taskLog('点击' + label + '按钮: (' + target.centerX + ', ' + target.centerY + ')')
  automator.click(target.centerX, target.centerY)
  return true
}

// 新版交换页面判断：存在可点击文本"放弃交换"
function isOnNewExchangePage () {
  let result = widgetInspector.detectAllNodesVisible()
  for (let n of result.nodes) {
    if (n.text && /^放弃交换$/.test(n.text)) {
      return true
    }
  }
  return false
}

// 查找"更多好友"节点
function findMoreFriendsNode (nodes) {
  for (let n of nodes) {
    if (n.text && /^更多好友$/.test(n.text) && n.bounds) return n
  }
  return null
}

// 获取与"更多好友"同行（|Δy|≤50）的好友昵称节点，按 x 升序
function getFriendNodes (nodes, moreFriends) {
  let list = []
  if (!moreFriends || !moreFriends.bounds) return list
  let moreY = moreFriends.bounds.centerY()
  let minX = config.device_width * 0.05
  let maxX = config.device_width * 0.80
  for (let n of nodes) {
    if (!n.text || !n.bounds) continue
    if (/^更多好友$/.test(n.text)) continue
    if (n.className !== 'android.widget.TextView') continue
    if (n.clickable) continue
    if (Math.abs(n.bounds.centerY() - moreY) > 50) continue
    let cx = n.bounds.centerX()
    if (cx <= minX || cx >= maxX) continue
    list.push(n)
  }
  list.sort(function (a, b) { return a.bounds.centerX() - b.bounds.centerX() })
  return list
}

// 新版交换流程：选卡后点击"确认交换"
function doNewExchangeFlow () {
  taskLog('=== 新版交换流程 ===')

  let buttons = getEmptyButtons(false)
  let confirmBtn = null
  for (let i = 0; i < buttons.length; i++) {
    if (!confirmBtn || buttons[i].centerX < confirmBtn.centerX) confirmBtn = buttons[i]
  }
  if (!confirmBtn) {
    LogFloaty.pushErrorLog('未找到"确认交换"按钮')
    return false
  }
  taskLog('确认交换按钮: (' + confirmBtn.centerX + ', ' + confirmBtn.centerY + ')')

  let nodes = widgetInspector.detectAllNodesVisible().nodes

  // 情况A：60%屏高以下、5%W<x<70%W、数值>1的纯数字
  let selected = false
  for (let n of nodes) {
    if (!n.text || !n.bounds) continue
    let m = n.text.match(/^\d+$/)
    if (!m) continue
    if (parseInt(m[0], 10) <= 1) continue
    let cx = n.bounds.centerX()
    let cy = n.bounds.centerY()
    if (cy <= config.device_height * 0.6) continue
    if (cx <= config.device_width * 0.05 || cx >= config.device_width * 0.70) continue
    if (cx >= config.device_width || cy >= config.device_height) continue
    taskLog('选择卡片数字"' + n.text + '": (' + cx + ', ' + cy + ')')
    automator.click(cx, cy)
    sleep(2000)
    selected = true
    break
  }

  if (!selected) {
    // 情况B：取 60%H 以下、确认交换上方的可点击文本，算平均 y，点击 (0.95W, avgY)
    let ys = []
    for (let n of nodes) {
      if (!n.text || !n.bounds) continue
      if (!n.clickable) continue
      let cy = n.bounds.centerY()
      if (cy <= config.device_height * 0.6) continue
      if (cy >= confirmBtn.centerY) continue
      ys.push(cy)
    }
    if (ys.length > 0) {
      let sum = 0
      for (let i = 0; i < ys.length; i++) sum += ys[i]
      let avgY = Math.round(sum / ys.length)
      let x = Math.round(config.device_width * 0.95)
      taskLog('点击固定点选卡: (' + x + ', ' + avgY + ')')
      automator.click(x, avgY)
      sleep(2000)
    } else {
      taskLog('未找到可点击文本簇，跳过固定点')
    }
    // 0.3屏高以下、>1 的纯数字
    clickExchangeCardByMaxNumber(true)
  }

  // 始终点击"确认交换"
  taskLog('点击确认交换: (' + confirmBtn.centerX + ', ' + confirmBtn.centerY + ')')
  automator.click(confirmBtn.centerX, confirmBtn.centerY)
  sleep(6000)
  return true
}

// 抽卡：进入新版好友的卡页面，循环抽卡与交换，剩余次数为0结束
function doDrawCards () {
  taskLog('=== 抽卡流程开始 ===')

  // 每次执行前重新进入神奇物种
  if (!openMagicSpecies()) {
    LogFloaty.pushErrorLog('无法进入神奇物种')
    return false
  }

  if (!findAndClickByTextVisible(/^抽好友卡片$/)) {
    LogFloaty.pushErrorLog('未找到"抽好友卡片"')
    return false
  }
  sleep(4000)

  while (true) {
    if (!isOnFriendCardPage()) {
      taskLog('不在好友的卡页面，返回重进')
      goBack()
      if (!isOnMagicSpeciesPage()) {
        taskLog('返回后不在神奇物种页面，重新进入')
        if (!openMagicSpecies()) {
          return false
        }
      }
      sleep(2000)
      if (!findAndClickByTextVisible(/^抽好友卡片$/)) {
        LogFloaty.pushErrorLog('重进后未找到"抽好友卡片"')
        return false
      }
      sleep(2000)
      if (!isOnFriendCardPage()) {
        LogFloaty.pushErrorLog('重进后仍未进入好友的卡页面')
        return false
      }
    }

    if (isTodayCountZero()) {
      taskLog('剩余次数为0，退出循环')
      break
    }

    // 默认从第一个好友开始抽卡
    if (!clickEmptyButtonMinX('抽卡')) {
      LogFloaty.pushErrorLog('未找到抽卡按钮')
      return false
    }
    sleep(6000)

    // 未进入交换页时切换好友重试，最多 6 次
    let currentFriendName = null
    let switchCount = 0
    while (!isOnNewExchangePage()) {
      if (switchCount >= 6) {
        taskLog('6次好友切换均未进入交换页面，结束抽卡任务')
        return true
      }
      switchCount++
      taskLog('未进入交换页面，切换好友（第' + switchCount + '次）')

      // 重新获取控件（好友栏可能已左滑）
      let nodes = widgetInspector.detectAllNodesVisible().nodes
      let moreFriends = findMoreFriendsNode(nodes)
      let friends = getFriendNodes(nodes, moreFriends)
      if (!friends.length) {
        taskLog('未找到可切换的好友')
        break
      }

      let current = null
      if (currentFriendName === null) {
        current = friends[0]
      } else {
        for (let i = 0; i < friends.length; i++) {
          if (friends[i].text === currentFriendName) {
            current = friends[i]
            break
          }
        }
        if (!current) current = friends[0]
      }
      currentFriendName = current.text

      // 取右侧最接近当前、且在"更多好友"左侧的好友
      let target = null
      for (let i = 0; i < friends.length; i++) {
        let f = friends[i]
        if (f.bounds.centerX() > current.bounds.centerX() &&
            f.bounds.centerX() < moreFriends.bounds.centerX()) {
          target = f
          break
        }
      }
      if (!target) {
        taskLog('没有可切换的下一个好友')
        break
      }

      currentFriendName = target.text
      let avatarX = target.bounds.centerX()
      let avatarY = target.bounds.centerY() - 100
      taskLog('切换好友"' + target.text + '"，点击头像: (' + avatarX + ', ' + avatarY + ')')
      automator.click(avatarX, avatarY)
      sleep(1000)

      if (!clickEmptyButtonMinX('抽卡')) {
        LogFloaty.pushErrorLog('未找到抽卡按钮')
        return false
      }
      sleep(6000)
    }

    if (!isOnNewExchangePage()) {
      taskLog('未能进入交换页面，结束抽卡任务')
      return true
    }

    // 进入交换页：选卡并确认交换
    doNewExchangeFlow()

    // 交换后 goBack，判断是否在首页，重进抽好友卡片
    goBack()
    if (!isOnMagicSpeciesPage()) {
      taskLog('回来后不在神奇物种首页，重新打开')
      if (!openMagicSpecies()) {
        return false
      }
    }
    if (!findAndClickByTextVisible(/^抽好友卡片$/)) {
      LogFloaty.pushErrorLog('未找到"抽好友卡片"')
      return false
    }
    sleep(4000)
  }

  taskLog('=== 抽卡流程结束 ===')
  return true
}

// 主流程
function main () {
  taskLog('========== 神奇物种 开始 ==========')

  // 进入神奇物种，判断是否已集齐（集齐则合成勋章）
  if (!openMagicSpecies()) {
    LogFloaty.pushErrorLog('无法进入神奇物种')
    return false
  }
  let collected = checkCardCollected()
  if (collected) {
    taskLog('已集齐卡片，跳过抽卡')
  }

  // 任务流程（内部会重新进入神奇物种）
  doTaskPage()

  // 抽卡流程（未集齐才执行，内部会重新进入）
  if (!collected) {
    doDrawCards()
  }

  // 刮卡流程（必定执行，内部会重新进入）
  doScratchCards()

  taskLog('========== 神奇物种 完成 ==========')
  return true
}

// 退出脚本：返回桌面并清理运行状态
function exitScript () {
  commonFunction.minimize()
  sleep(1000)
  killApps()
  sleep(1000)
  runningQueueDispatcher.removeRunningTask()
  exit()
}

// ============================================================
// 执行入口
// ============================================================

if (executeByTimeTask) {
  // 自动模式
  taskLog('自动模式：开始神奇物种')
  main()
  taskLog('任务完成')
  exitScript()
} else {
  // 手动模式：直接执行
  commonFunction.registerOnEngineRemoved(function () {
    runningQueueDispatcher.removeRunningTask()
  })
  main()
  taskLog('任务完成')
  exitScript()
}
