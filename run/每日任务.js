/*
 * 自动执行每日任务
 * 1. 打开蚂蚁森林 → 点击"领奖励"（优先模板匹配 sign_reward_icon，OCR 兜底）
 * 2. 判断是否在领奖励页面（isOnRewardPage：任一匹配"我的活力值"或"关闭奖励弹窗"即视为在）
 *    不在则重新打开蚂蚁森林进入领奖励页面，最多尝试3次，否则失败
 * 3. 领奖励与去抽奖采用 findAndClickByTextVisible 点击，不限制次数，去抽奖有额外抽奖操作
 * 4. 探索任务：widgetInspector.detectAllNodesVisible 匹配所有控件
 *    完全匹配探索任务按钮（EXPLORE_BUTTONS，含特殊任务按钮），且按钮右边缘x需大于屏幕宽度90%才点击
 *    任务标题已无法从控件树读取，SKIP_KEYWORDS/SPECIAL_TASKS/LONG_WAIT_KEYWORDS 改用 OCR 文本节点（getOcrTextNodes）同行匹配
 *    SPECIAL_TASKS 的 keywords 为数组，任一词命中即视为该任务
 *    检查排除项（SKIP_KEYWORDS）同行则跳过
 *    判断是否为特殊任务（SPECIAL_TASKS），走对应分支；否则走普通任务分支
 *    特殊任务按 waitTime 等待，普通任务按同行关键词等待（默认2s，长等待15s）
 *    特殊任务 clickTarget 分支：控件优先识别，OCR 兜底
 *    特殊任务 inviteHelp 分支：每天仅执行一次（每日存储判断），点击前跳过已完成
 *    任务完成后类似 waitForTaskComplete：先检测当前包，不在支付宝则切入，再先检测后back
 *    失败则重新进入蚂蚁森林-领奖励-继续执行任务
 * 5. 主循环：无任务可执行时滑动屏幕继续查找，直到命中 PAGE_END_KEYWORDS（包含匹配）或滑动达上限（maxScrolls）退出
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
let FileUtils = require('../lib/prototype/FileUtils.js')
let killProcessUtil = require('../lib/KillProcessUtil.js')
let widgetInspector = require('../lib/WidgetInspector.js')(runtime, global)
let SwitchToApp = require('../lib/SwitchToApp.js')(runtime, global)
let OpenCvUtil = require('../lib/OpenCvUtil.js')

function killApps () {
  try {
    killProcessUtil.killMultiple([
      { pkg: config.package_name || 'com.eg.android.AlipayGphone', name: '支付宝' },
      { pkg: 'com.taobao.taobao', name: '淘宝' },
      { pkg: 'com.sankuai.meituan', name: '美团' },
      { pkg: 'com.taobao.idlefish', name: '闲鱼' },
      { pkg: 'com.taobao.etao', name: '一淘' },
      { pkg: 'com.taobao.trip', name: '飞猪' },
      { pkg: 'com.autonavi.minimap', name: '高德地图' },
      { pkg: 'com.taobao.live', name: '点淘' },
      { pkg: 'com.baidu.searchbox.lite', name: '百度极速版' },
      { pkg: 'com.jifen.qukan', name: '趣头条' },
      { pkg: 'com.shuqi.controller', name: '书旗小说' },
      { pkg: 'com.antgroup.leopard.android', name: '灵光' },
      { pkg: 'com.greenpoint.Android.mc10086.activity', name: '中国移动' }
    ], function(name, success) {
      taskLog(name + ' → ' + (success ? '✓ 已杀掉' : '✗ 失败'))
    })
  } catch (e) {
    taskLog('kill进程失败: ' + e)
  }
}

runningQueueDispatcher.addRunningTask()

function taskLog (msg) {
  LogFloaty.pushLog(msg)
}

/**
 * 结束每日任务：返回原页面并清理（与乐园任务 exitScript 一致）
 */
function exitScript () {
  commonFunction.minimize()
  sleep(1000)
  killApps()
  sleep(1000)
  runningQueueDispatcher.removeRunningTask()
  exit()
}

if (!commonFunction.ensureAccessibilityEnabled()) {
  errorInfo('获取无障碍权限失败')
  exitScript()
}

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

function goBack () {
  back()
  sleep(1000)
}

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

function clickImmediateLottery () {
  taskLog('查找"立即抽奖"按钮')
  sleep(4000)
  // OCR优先识别（复用clickByOcr，带重试）
  if (clickByOcr('立即抽奖', 5000)) {
    sleep(4000)
    return true
  }
  // 控件兜底
  if (findAndClickByTextVisible(/^立即抽奖$/)) {
    sleep(4000)
    return true
  }
  // 返回false有两种情况：1.真的没有弹窗（纯领取完成）2.有弹窗但OCR/控件都没识别到（弹窗残留）
  taskLog('未找到"立即抽奖"，可能无弹窗或识别失败')
  return false
}

function clickCollectReward () {
  taskLog('查找"收下奖励"按钮')
  sleep(2000)
  // OCR优先识别（复用clickByOcr，带重试）
  if (clickByOcr('收下奖励', 5000)) {
    sleep(4000)
    return true
  }
  // 控件兜底
  if (findAndClickByTextVisible(/^收下奖励$/)) {
    sleep(4000)
    return true
  }
  // 返回false有两种情况：1.真的没有收下奖励 2.有但OCR/控件都没识别到
  taskLog('未找到"收下奖励"')
  return false
}

function claimAllRewards () {
  while (findAndClickByTextVisible(/^立即领取$/)) {
    sleep(2000)
    if (clickImmediateLottery()) {
      sleep(2000)
      clickCollectReward()
    } else {
      taskLog('立即领取完成（纯领取，无弹窗）')
    }
  }
}

function claimAllLotteries () {
  while (findAndClickByTextVisible(/^去抽奖$/)) {
    sleep(2000)
    if (clickImmediateLottery()) {
      sleep(2000)
      clickCollectReward()
    }
  }
}

// 判断是否在领奖励页面（参考 isOnMagicSpeciesPage，任一文本匹配即视为成功："我的活力值" "关闭奖励弹窗"）
function isOnRewardPage () {
  let texts = ['我的活力值', '关闭奖励弹窗']
  for (let i = 0; i < texts.length; i++) {
    let result = widgetUtils.widgetWaiting('^' + texts[i] + '$', texts[i], 3000)
    if (result) {
      taskLog('检测到"' + texts[i] + '"，确认在领奖励页面')
      return true
    }
  }
  taskLog('未检测到"我的活力值 关闭奖励弹窗"任一文本，不在领奖励页面')
  return false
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
 * 进入领奖励页面
 * 最多尝试3次，每次重新打开蚂蚁森林
 */
function enterRewardPage () {
  for (let attempt = 0; attempt < 3; attempt++) {
    taskLog('尝试进入领奖励页面，第' + (attempt + 1) + '次')
    if (!openAntForest()) {
      taskLog('进入蚂蚁森林失败')
      continue
    }
    // 进入蚂蚁森林后，先判断是否在蚂蚁森林首页，然后等待2s
    if (!isOnAntForestPage()) {
      taskLog('不在蚂蚁森林首页')
      continue
    }
    sleep(2000)
    taskLog('查找领奖励入口')
    if (!clickSignReward()) {
      taskLog('未找到领奖励入口')
      continue
    }
    sleep(2000)
    if (isOnRewardPage()) {
      taskLog('成功进入领奖励页面')
      sleep(2000)
      return true
    }
    taskLog('未进入领奖励页面，准备重试')
  }
  errorInfo('无法进入领奖励页面，已尝试3次')
  return false
}

/**
 * 通用OCR识别并点击指定关键字（带重试），与乐园任务一致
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
 * 点击"领奖励"入口
 * 优先使用模板图片匹配（sign_reward_icon），模板未配置或匹配失败时回退到OCR识别
 * @returns {boolean} 是否成功点击了"领奖励"
 */
function clickSignReward () {
  taskLog('点击"领奖励"')
  sleep(4000)

  // 方案1：模板图片匹配（优先）
  if (config.image_config && config.image_config.sign_reward_icon) {
    try {
      let screen = commonFunction.captureScreen()
      if (screen) {
        let match = OpenCvUtil.findByGrayBase64(screen, config.image_config.sign_reward_icon, false)
        if (match) {
          let centerX = Math.round(match.centerX())
          let centerY = Math.round(match.centerY())
          taskLog('模板匹配找到"领奖励": 点击: (' + centerX + ', ' + centerY + ')')
          automator.click(centerX, centerY)
          sleep(4000)
          return true
        }
        taskLog('模板匹配未找到"领奖励"，回退到OCR')
      } else {
        taskLog('截屏失败，回退到OCR')
      }
    } catch (e) {
      taskLog('模板匹配异常: ' + e + '，回退到OCR')
    }
  } else {
    taskLog('未配置sign_reward_icon模板，使用OCR')
  }

  // 方案2：OCR识别（兜底）
  taskLog('通过OCR识别"领奖励"')
  if (clickByOcr('领奖励', 5000)) {
    return true
  }

  taskLog('未找到"领奖励"入口')
  return false
}

function handlePopupDialog () {
  taskLog('检查是否有弹窗')
  sleep(1000)
  let openBtn = widgetUtils.widgetGetOne(/^打开$/, 3000)
  if (openBtn) {
    taskLog('检测到系统弹窗，点击"打开"')
    automator.clickCenter(openBtn)
    sleep(4000)
    return true
  }
  try {
    let allTextViews = className('android.widget.TextView').find()
    if (allTextViews) {
      let hasAlipayText = false
      let hasOpenButton = false
      let openButton = null
      for (let i = 0; i < allTextViews.size(); i++) {
        let tv = allTextViews.get(i)
        try {
          let t = tv.text()
          if (t) {
            let text = t.toString()
            if (text.indexOf('支付宝') >= 0 && text.indexOf('打开') >= 0) {
              hasAlipayText = true
            }
            if (text === '打开') {
              hasOpenButton = true
              openButton = tv
            }
          }
        } catch (e) {}
      }
      if (hasAlipayText && hasOpenButton && openButton) {
        taskLog('检测到"支付宝想要打开xxx"弹窗，点击"打开"')
        automator.clickCenter(openButton)
        sleep(4000)
        return true
      }
    }
  } catch (e) {
    taskLog('检查弹窗异常: ' + e)
  }
  taskLog('未检测到弹窗')
  return false
}

const SPECIAL_TASKS = [
  { keywords: ['点淘', '得红包', '逛一逛点淘得红包'], waitTime: 15000, action: 'clickTarget', clickTarget: '打开APP' },
  { keywords: ['免费', '拿绿植', '每日浇水', '每日浇水免费拿绿植'], waitTime: 0, action: 'specialScroll', scrollTimes: 16 },
  { keywords: ['市集', '惊喜市集', '逛惊喜市集领红包'], waitTime: 15000, action: 'scroll', scrollTimes: 10 },
  { keywords: ['芝麻树', '兑绿植', '逛一逛芝麻树兑绿植'], waitTime: 15000, action: 'scroll', scrollTimes: 10 },
  { keywords: ['随机', '一键', '随机好友', '一键浇水', '给随机好友一键浇水'], waitTime: 0, action: 'clickTarget', clickTarget: '送给TA' },
  { keywords: ['好礼', '十周年', '惊喜好礼', '浇水得十周年惊喜好礼'], waitTime: 0, action: 'clickTarget', clickTarget: '开始浇水' },
  { keywords: ['书旗', '看书', '追剧', '去书旗看书追剧'], waitTime: 15000, action: 'clickTarget', clickTarget: '书旗|APP' },
  { keywords: ['邀请', '助力', '邀请1位好友助力'], waitTime: 0, action: 'inviteHelp' }
]

const SKIP_KEYWORDS = [
  '玩一场', '能量雨', '看病', '保障', '阿福', '荷包', '插件', '中国', '移动', '医疗', '到店', '健康问答',
  '玩一场能量雨', '添加1份看病保障', '去蚂蚁阿福健康问答', '添加小荷包能量插件',
  '添加600万医疗保障', '去逛中国移动', '到店支付'
]

const EXPLORE_BUTTONS = ['逛一逛', '去看看', '去参与', '去领取', '去守护', '去完成', '去逛逛', '一键浇水', '去浇水', '去参加', '去支持', '去邀请']

const LONG_WAIT_KEYWORDS = [
  '获取更多', '资讯', '直播', '飞猪',
  '玩一玩', '获取更多森林资讯', '看15s直播得能量', '逛一逛飞猪'
]

const PAGE_END_KEYWORDS = ['践行绿色行为', '换一换', '攻略页', '已完成']

// "邀请1位好友助力"每天仅执行一次：每日存储按日期自动失效，无需设置超时
const INVITE_HELP_STORAGE = 'inviteHelpCollected'

// 本次运行是否已尝试过"邀请1位好友助力"（未成功时不标记完成，避免同一次运行内反复点击）
let inviteHelpTried = false

function isInviteHelpDoneToday () {
  let info = commonFunction.getTodaysRuntimeStorage(INVITE_HELP_STORAGE)
  return !!(info && info.collected)
}

/**
 * 任务标题已无法从控件树读取，改用 OCR 获取文本节点
 * 返回结构与 widgetInspector.detectAllNodesVisible().nodes 兼容：[{text, bounds}]
 */
function getOcrTextNodes () {
  if (!localOcrUtil.enabled) return []
  commonFunction.requestScreenCaptureOrRestart()
  sleep(800)
  let screen = commonFunction.captureScreen()
  if (!screen) return []
  let matches = localOcrUtil.recognizeWithBounds(screen, null, null)
  screen.recycle()
  if (!matches || matches.length === 0) return []
  return matches.map(function (m) { return { text: m.label, bounds: m.bounds } })
}

function findKeywordInSameRow (allNodes, centerY, keywords, matchMode) {
  matchMode = matchMode || 'indexOf'
  for (let node of allNodes) {
    let text = node.text
    if (!text) continue
    for (let kw of keywords) {
      let matched = false
      if (matchMode === 'exact') {
        matched = (text === kw)
      } else {
        matched = (text.indexOf(kw) >= 0)
      }
      if (matched) {
        if (!node.bounds) continue
        let y = node.bounds.centerY()
        if (Math.abs(y - centerY) < 200) {
          return kw
        }
      }
    }
  }
  return null
}

function findSpecialTaskInSameRow (allNodes, centerY) {
  for (let node of allNodes) {
    let text = node.text
    if (!text || !node.bounds) continue
    if (Math.abs(node.bounds.centerY() - centerY) >= 200) continue
    for (let st of SPECIAL_TASKS) {
      for (let kw of st.keywords) {
        if (text.indexOf(kw) >= 0) {
          return { task: st, matchedKeyword: kw }
        }
      }
    }
  }
  return null
}

function getWaitTimeForSameRow (allNodes, centerY) {
  for (let node of allNodes) {
    let text = node.text
    if (!text) continue
    for (let kw of LONG_WAIT_KEYWORDS) {
      if (text.indexOf(kw) >= 0) {
        if (!node.bounds) continue
        let y = node.bounds.centerY()
        if (Math.abs(y - centerY) < 200) {
          taskLog('附近有"' + text + '"任务，等待15秒')
          return 15000
        }
      }
    }
  }
  return 2000
}

function executeSpecialTask (specialTask) {
  taskLog('执行特殊任务: ' + specialTask.action + ' [' + specialTask.keywords.join('|') + ']')
  sleep(4000)

  if (specialTask.action === 'clickTarget' && specialTask.clickTarget) {
    let found = false
    // 控件优先识别（包含匹配，兼容"下载/打开APP"等带前缀的按钮文字）
    if (findAndClickByTextVisible(new RegExp(specialTask.clickTarget))) {
      found = true
    }
    // OCR兜底（复用clickByOcr，带重试）
    if (!found) {
      if (clickByOcr(specialTask.clickTarget, 5000)) {
        found = true
      }
    }
    if (!found) {
      taskLog('未找到"' + specialTask.clickTarget + '"')
    }
  } else if (specialTask.action === 'specialScroll') {
    taskLog('执行' + specialTask.action + ' [' + specialTask.keywords.join('|') + ']，检查弹窗')
    for (let i = 0; i < 2; i++) {
      sleep(4000)
      if (findAndClickByTextVisible(/^去逛逛$/)) {
        taskLog('找到"去逛逛"，点击')
        sleep(2000)
        break
      }
    }
    for (let i = 0; i < 2; i++) {
      sleep(2000)
      if (findAndClickByTextVisible(/^立即使用$/)) {
        taskLog('找到"立即使用"，点击')
        sleep(2000)
        break
      }
    }
    taskLog('执行下滑上滑' + specialTask.scrollTimes + '次')
    let scrollRound = specialTask.scrollTimes
    let h = config.device_height
    while (scrollRound-- > 0) {
      // 下滑：起始75%~85%随机，距离20%~30%随机，startY大值 endY小值
      let downStart = (0.75 + Math.random() * 0.10) * h
      let downDist = (0.20 + Math.random() * 0.10) * h
      let downDuration = 100 + Math.random() * 300
      automator.gestureDown(Math.round(downStart), Math.round(downStart - downDist), downDuration)
      sleep(1000)
      // 上滑：起始30%~40%随机，距离20%~30%随机，startY小值 endY大值
      let upStart = (0.30 + Math.random() * 0.10) * h
      let upDist = (0.20 + Math.random() * 0.10) * h
      let upDuration = 100 + Math.random() * 300
      automator.gestureUp(Math.round(upStart), Math.round(upStart + upDist), upDuration)
      sleep(1000)
    }

    // 上滑直到找到"活动时间"（参考主函数找 PAGE_END_KEYWORDS，改为上滑）
    let maxUpScrolls = 10
    let upScrollCount = 0
    let activityNode = null
    while (true) {
      let nodes = widgetInspector.detectAllNodesVisible().nodes
      activityNode = nodes.find(n => /活动时间/.test(n.text))
      if (activityNode) {
        taskLog('找到"活动时间"，跳出循环')
        break
      }
      if (upScrollCount >= maxUpScrolls) {
        taskLog('上滑已达上限，未找到"活动时间"')
        break
      }
      upScrollCount++
      taskLog('未找到"活动时间"，上滑继续查找')
      let upStart = (0.30 + Math.random() * 0.10) * h
      let upDist = (0.20 + Math.random() * 0.10) * h
      let upDuration = 100 + Math.random() * 300
      automator.gestureUp(Math.round(upStart), Math.round(upStart + upDist), upDuration)
      sleep(1000)
    }

    // 无论是否找到"活动时间"都照常点击：x 取"更多"的 centerX（无"更多"则兜底屏宽0.9），y 由"包邮到家"的 bounds 计算
    let clickNodes = widgetInspector.detectAllNodesVisible().nodes
    let moreNode = clickNodes.find(n => /^更多$/.test(n.text))
    let baoNode = clickNodes.find(n => /包邮到家/.test(n.text))
    if (!baoNode) {
      taskLog('未找到"包邮到家"，无法确定点击 y')
    } else {
      let baoBd = baoNode.bounds
      let baoHeight = baoBd.bottom - baoBd.top
      let clickX = moreNode ? moreNode.bounds.centerX() : Math.round(config.device_width * 0.9)
      let clickY = baoBd.centerY() - 3 * baoHeight
      taskLog('点击: (' + Math.round(clickX) + ', ' + Math.round(clickY) + ')')
      automator.click(Math.round(clickX), Math.round(clickY))
    }
  } else if (specialTask.action === 'scroll') {
    let scrollRound = specialTask.scrollTimes
    taskLog('执行下滑上滑' + scrollRound + '次')
    let h = config.device_height
    while (scrollRound-- > 0) {
      // 下滑：起始75%~85%随机，距离20%~30%随机，startY大值 endY小值
      let downStart = (0.75 + Math.random() * 0.10) * h
      let downDist = (0.20 + Math.random() * 0.10) * h
      let downDuration = 100 + Math.random() * 300
      automator.gestureDown(Math.round(downStart), Math.round(downStart - downDist), downDuration)
      sleep(1000)
      // 上滑：起始30%~40%随机，距离20%~30%随机，startY小值 endY大值
      let upStart = (0.30 + Math.random() * 0.10) * h
      let upDist = (0.20 + Math.random() * 0.10) * h
      let upDuration = 100 + Math.random() * 300
      automator.gestureUp(Math.round(upStart), Math.round(upStart + upDist), upDuration)
      sleep(1000)
    }
  } else if (specialTask.action === 'inviteHelp') {
    inviteHelpTried = true
    let nickname = (config.invite_friend_name || '').trim()
    if (!nickname) {
      taskLog('未配置"邀请好友"昵称（收集设置-邀请好友），跳过邀请任务')
      return
    }
    taskLog('开始查找邀请好友: ' + nickname)
    let h = config.device_height
    let maxScrolls = 10
    let scrollCount = 0
    let invited = false   // 只有成功点击"立即邀请|再次邀请"才标记今日完成
    while (true) {
      let nodes = widgetInspector.detectAllNodesVisible().nodes
      // 查找昵称，以及同行（y差值低于50）且在屏幕内的"立即邀请|再次邀请"
      let nameNode = nodes.find(n => n.text && n.bounds && n.text.indexOf(nickname) >= 0)
      if (nameNode) {
        let nameY = nameNode.bounds.centerY()
        let inviteBtn = nodes.find(n => {
          if (!n.text || !n.bounds) return false
          if (!/立即邀请|再次邀请/.test(n.text)) return false
          if (Math.abs(n.bounds.centerY() - nameY) >= 50) return false
          return n.bounds.top >= 0 && n.bounds.bottom <= h &&
                 n.bounds.left >= 0 && n.bounds.right <= config.device_width
        })
        if (inviteBtn) {
          taskLog('找到同行"立即邀请|再次邀请"，点击: (' + inviteBtn.bounds.centerX() + ', ' + inviteBtn.bounds.centerY() + ')')
          automator.click(inviteBtn.bounds.centerX(), inviteBtn.bounds.centerY())
          invited = true
          sleep(2000)
          if (findAndClickByTextVisible(/^发送$/)) {
            taskLog('已点击"发送"，邀请好友完成')
          } else {
            taskLog('未找到"发送"按钮')
          }
          break
        }
      }
      // "更多好友|去邀请"相当于没有更多了（未找到可邀请好友，不标记完成）
      let endNode = nodes.find(n => {
        if (!n.text || !n.bounds) return false
        if (!/更多好友|去邀请/.test(n.text)) return false
        return n.bounds.top >= 0 && n.bounds.bottom <= h &&
               n.bounds.left >= 0 && n.bounds.right <= config.device_width
      })
      if (endNode) {
        taskLog('检测到"更多好友|去邀请"，未找到可邀请好友，不标记完成')
        break
      }
      // 当前屏幕没找到，下滑继续查找（与复活能量找"+5g"一致）
      if (scrollCount >= maxScrolls) {
        taskLog('下滑已达上限(' + maxScrolls + '次)，未找到可邀请好友，不标记完成')
        break
      }
      scrollCount++
      taskLog('未找到可邀请好友，下滑继续查找（第' + scrollCount + '次）')
      let startY = h * (0.65 + Math.random() * 0.10)
      let endY = startY - h * (0.15 + Math.random() * 0.10)
      let duration = 100 + Math.random() * 300
      automator.gestureDown(Math.round(startY), Math.round(endY), duration)
      sleep(2000)
    }
    // 只有成功点击"立即邀请|再次邀请"才标记今日已完成，失败不标记（下次运行可重试）
    if (invited) {
      commonFunction.updateRuntimeStorage(INVITE_HELP_STORAGE, { collected: true })
      taskLog('已标记"邀请1位好友助力"今日完成')
    } else {
      taskLog('未成功点击"立即邀请|再次邀请"，不标记今日完成')
    }
  }
}

/**
 * 等待任务完成并回到领奖励页面
 * 1. 先检测当前包是否在支付宝，不在则先切入支付宝（参考 lib/SwitchToApp.js）
 * 2. 走返回逻辑：先检测是否在领奖励页面，不在则back，循环直到回到领奖励页面
 * @returns {boolean} 是否成功回到领奖励页面
 */
function waitForTaskComplete () {
  taskLog('任务完成，退出页面')
  sleep(4000)

  let pkg = config.package_name || 'com.eg.android.AlipayGphone'

  // 1. 检测当前包是否在支付宝，不在则先切入支付宝
  if (currentPackage() !== pkg) {
    taskLog('当前不在支付宝，切入支付宝')
    let switched = SwitchToApp.switchToApp({
      pkg: pkg,
      cardText: '支付宝',
      onLog: taskLog
    })
    if (!switched) {
      taskLog('切入支付宝失败，重新进入')
      commonFunction.minimize()
      sleep(1000)
      return enterRewardPage()
    }
    sleep(4000)
  }

  // 2. 返回逻辑：先检测后back，循环直到回到领奖励页面
  let maxBacks = 3
  for (let i = 0; i < maxBacks; i++) {
    // 先检测是否已在领奖励页面
    if (isOnRewardPage()) {
      taskLog('已回到领奖励页面')
      return true
    }
    // 不在则back
    taskLog('第' + (i + 1) + '次back')
    goBack()
    sleep(2000)
  }

  taskLog('多次back后仍未回到领奖励页面，重新进入')
  commonFunction.minimize()
  sleep(1000)
  return enterRewardPage()
}

function findAndExecuteExploreTask () {
  let result = widgetInspector.detectAllNodesVisible()
  let allNodes = result.nodes
  if (!allNodes || allNodes.length === 0) {
    taskLog('未检测到任何控件')
    return false
  }

  let ocrNodes = null   // 惰性 OCR：首次遇到候选按钮时才识别一次并复用
  for (let node of allNodes) {
    let text = node.text
    if (!text) continue

    let isTarget = false
    for (let btn of EXPLORE_BUTTONS) {
      if (text === btn) {
        isTarget = true
        break
      }
    }
    if (!isTarget) continue

    let bd = node.bounds
    if (!bd) continue
    // 所有任务按钮：右边缘 x 必须大于屏幕宽度的 90% 才点击
    if (bd.right < config.device_width * 0.90) {
      taskLog('按钮"' + text + '"右侧x(' + bd.right + ')未达屏幕宽度90%，跳过')
      continue
    }
    let centerY = bd.centerY()

    if (!ocrNodes) ocrNodes = getOcrTextNodes()
    let skipKeyword = findKeywordInSameRow(ocrNodes, centerY, SKIP_KEYWORDS)
    if (skipKeyword) {
      taskLog('跳过"' + skipKeyword + '"行的按钮: "' + text + '"')
      continue
    }

    let specialMatch = findSpecialTaskInSameRow(ocrNodes, centerY)
    let waitTime = getWaitTimeForSameRow(ocrNodes, centerY)

    // "邀请1位好友助力"每天仅执行一次：未配置昵称、今日已完成或本次运行已尝试过则跳过该按钮
    if (specialMatch && specialMatch.task.action === 'inviteHelp') {
      if (!(config.invite_friend_name || '').trim()) {
        taskLog('未配置"邀请好友"昵称，跳过"邀请1位好友助力"')
        continue
      }
      if (isInviteHelpDoneToday()) {
        taskLog('今日已执行过"邀请1位好友助力"，跳过该按钮')
        continue
      }
      if (inviteHelpTried) {
        taskLog('本次运行已尝试过"邀请1位好友助力"，跳过该按钮')
        continue
      }
    }

    taskLog('找到探索任务按钮: "' + text + '" 点击: (' + bd.centerX() + ', ' + bd.centerY() + ')')
    automator.click(bd.centerX(), bd.centerY())
    sleep(2000)

    handlePopupDialog()

    if (specialMatch) {
      taskLog('走特殊任务分支: ' + specialMatch.task.action + '（命中' + specialMatch.matchedKeyword + '）')
      executeSpecialTask(specialMatch.task)
      if (specialMatch.task.waitTime > 0) {
        sleep(specialMatch.task.waitTime)
      }
    } else {
      taskLog('走普通任务分支')
      sleep(waitTime)
    }

    taskLog('任务执行完毕，等待回到领奖励页面')
    return waitForTaskComplete()
  }

  taskLog('未找到可执行的探索任务')
  return false
}

// ============ 主流程 ============

function main () {
  infoLog('运行中可按音量上键关闭', true)
  threads.start(function () {
    events.observeKey()
    events.on("key_down", function (keyCode, event) {
      if (keyCode === 24) {
        toastLog('用户按音量上键，退出脚本')
        killApps()
        runningQueueDispatcher.removeRunningTask()
        exit()
      }
    })
  })

  // 1. 打开蚂蚁森林并进入领奖励页面
  if (!enterRewardPage()) {
    errorInfo('无法进入领奖励页面，结束每日任务')
    exitScript()
  }

  // 2. 主循环
  let maxScrolls = 10   // 滑动上限，防止死循环
  let scrollCount = 0
  let round = 0
  while (true) {
    round++
    taskLog('=== 每日任务 第 ' + round + ' 轮 ===')

    claimAllRewards()
    claimAllLotteries()

    taskLog('尝试探索任务')
    try {
      if (findAndExecuteExploreTask()) {
        taskLog('探索任务执行完毕，继续下一轮')
        scrollCount = 0   // 执行了任务，重置滑动计数
        continue
      }
    } catch (e) {
      let errMsg = e && e.message ? e.message : e
      errorInfo('探索任务异常: ' + errMsg)
      commonFunction.minimize()
      sleep(1000)
      if (enterRewardPage()) {
        continue
      } else {
        errorInfo('重新进入领奖励页面失败，退出每日任务')
        exitScript()
      }
    }

    // 没有可执行任务：检查是否滑到底部（命中 PAGE_END_KEYWORDS 任一文本）
    let result = widgetInspector.detectAllNodesVisible()
    let endKeyword = PAGE_END_KEYWORDS.find(kw => result.nodes.some(n => n.text && n.text.indexOf(kw) >= 0))
    if (endKeyword) {
      taskLog('已滑到底部（找到"' + endKeyword + '"），退出每日任务')
      break
    }

    // 未到底：滑动继续查找
    if (scrollCount >= maxScrolls) {
      taskLog('滑动已达上限，退出每日任务')
      break
    }
    scrollCount++
    taskLog('没有更多任务可执行，滑动屏幕继续查找')
    let h = config.device_height
    // 下滑：起始75%~85%随机，距离15%~20%随机，startY大值 endY小值
    let downStart = (0.75 + Math.random() * 0.10) * h
    let downDist = (0.15 + Math.random() * 0.05) * h
    let downDuration = 100 + Math.random() * 300
    automator.gestureDown(Math.round(downStart), Math.round(downStart - downDist), downDuration)
    sleep(2000)
  }

  // 主循环结束后额外尝试3次点击"立即领取"（包含匹配，每次间隔2s）
  for (let i = 0; i < 3; i++) {
    taskLog('尝试点击"立即领取"，第' + (i + 1) + '次')
    findAndClickByTextVisible(/立即领取/)
    sleep(2000)
  }

  taskLog('每日任务完成，返回原页面')
  exitScript()
}

main()
