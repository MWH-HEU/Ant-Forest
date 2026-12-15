/*
 * @Author: Auto-generated for Ant-Forest
 * @Description: 纯净收能量
 * 只保留：执行前倒计时弹窗、锁屏/解锁、音量键控制、基础运行保障、收自己能量、收好友能量
 * 不读取能量数值、不做任何能量统计、不切换组队状态，个人版/组队版均可尝试使用
 * 保留二次校验：double_check_collect、recheck_after_stroll、recheckOwn
 * 不包含：收集倒计时、每日领取、神奇物种、能量雨、巡护球、组队状态切换、双倍能量、合种浇水等
 */
let { config, storage_name: _storage_name } = require('../config.js')(runtime, global)
let sRequire = require('../lib/SingletonRequirer.js')(runtime, global)
// 将 singletonRequire 挂到全局，供内部模块使用
singletonRequire = sRequire
const resolver = require('../lib/AutoJSRemoveDexResolver.js')
require('../modules/init_if_needed.js')(runtime, global)

let { logInfo, errorInfo, warnInfo, debugInfo, infoLog, flushAllLogs } = sRequire('LogUtils')
let commonFunction = sRequire('CommonFunction')
let runningQueueDispatcher = sRequire('RunningQueueDispatcher')
let killProcessUtil = require('../lib/KillProcessUtil.js')
let logFloaty = sRequire('LogFloaty')
let FloatyInstance = sRequire('FloatyUtil')
let FileUtils = sRequire('FileUtils')
let widgetUtils = sRequire('WidgetUtils')
let automator = sRequire('Automator')
let WarningFloaty = sRequire('WarningFloaty')
let AntForestDao = sRequire('AntForestDao')
let alipayUnlocker = sRequire('AlipayUnlocker')
let unlocker = require('../lib/Unlock.js')
let OwnBaseScanner = require('../core/BaseScanner.js')
let QuietStrollScanner = require('../core/PureStrollScanner.js')
let callStateListener = !config.is_pro && config.enable_call_state_control ? sRequire('CallStateListener')
  : { exitIfNotIdle: () => { }, enableListener: () => { }, disableListener: () => { } }
let resourceMonitor = require('../lib/ResourceMonitor.js')(runtime, global)

function taskLog (msg) {
  logFloaty.pushLog(msg)
}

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
      { pkg: 'com.baidu.searchbox.lite', name: '百度极速版' }
    ], function (name, success) {
      taskLog(name + ' → ' + (success ? '✓ 已杀掉' : '✗ 失败'))
    })
  } catch (e) {
    taskLog('kill进程失败: ' + e)
  }
}

// 避免定时任务打断前台运行中的任务
commonFunction.checkAnyReadyAndSleep()
commonFunction.delayIfBatteryLow()
// 不管其他脚本是否在运行 清除任务队列 适合只使用蚂蚁森林的用户
if (config.single_script) {
  logInfo('======单脚本运行直接清空任务队列=======')
  runningQueueDispatcher.clearAll()
}
logInfo('======尝试加入任务队列，并关闭重复运行的脚本=======')
runningQueueDispatcher.addRunningTask()
commonFunction.killDuplicateScript()
config.subscribe_changes()
logInfo('======加入任务队列成功=======')
logInfo('======初始化SQLite=======')
AntForestDao.init()
commonFunction.exitIfCoolDown()
logInfo('======初始化SQLite成功=======')
logInfo('======加载dex=======')
resolver()
let workPath = FileUtils.getRealMainScriptPath(true)
checkAndLoadDex(workPath + '/lib/color-region-center.dex')
checkAndLoadDex(workPath + '/lib/autojs-common.dex')
logInfo('=======加载dex完成=======')

events.on('exit', function () {
  config.isRunning = false
})
callStateListener.exitIfNotIdle()
// 注册自动移除运行中任务
commonFunction.registerOnEngineRemoved(function () {
  config.resetBrightness && config.resetBrightness()
  debugInfo('校验并移除已加载的dex')
  resolver()
  flushAllLogs()
  commonFunction.reduceConsoleLogs()
  // 脚本退出时锁定屏幕
  if (config.auto_lock === true && unlocker.needRelock() === true) {
    debugInfo('重新锁定屏幕')
    automator.lockScreen()
  }
  // 移除运行中任务
  runningQueueDispatcher.removeRunningTask(true, true, () => {
    // 保存是否需要重新锁屏
    unlocker.saveNeedRelock()
    config.isRunning = false
  })
}, 'main')

/***********************
 * 初始化
 ***********************/
logInfo('======校验无障碍功能======')
if (!commonFunction.ensureAccessibilityEnabled()) {
  errorInfo('获取无障碍权限失败')
  exit()
}
commonFunction.markExtendSuccess()
logInfo('---前置校验完成;启动系统--->>>>')
logInfo(['脚本版本：{}', config.code_version])
logInfo(['AutoJS version: {}', app.autojs.versionName])
logInfo(['device info: {} {} {}', device.brand, device.product, device.release])
logInfo('======解锁并校验截图权限======')
try {
  unlocker.exec()
} catch (e) {
  if (/无障碍/.test(e + '')) {
    commonFunction.disableAccessibilityAndRestart()
  }
  if (!config.forceStop) {
    errorInfo('解锁发生异常, 三分钟后重新开始' + e)
    commonFunction.printExceptionStack(e)
    killApps()
    commonFunction.setUpAutoStart(3)
    runningQueueDispatcher.removeRunningTask()
    exit()
  }
}
logInfo('解锁成功')
// 原主脚本执行前的“即将开始”倒计时弹窗（立即开始 / 终止 / 延迟五分钟）
commonFunction.showDialogAndWait(true)
commonFunction.requestScreenCaptureOrRestart()
commonFunction.ensureDeviceSizeValid()
// 初始化悬浮窗
if (!FloatyInstance.init()) {
  killApps()
  runningQueueDispatcher.removeRunningTask()
  // 悬浮窗初始化失败，6秒后重试
  sleep(6000)
  runningQueueDispatcher.executeTargetScript(commonFunction.getRunningScriptSource(), engines.myEngine().execArgv)
  exit()
}
// 自动设置刘海偏移量
commonFunction.autoSetUpBangOffset()

/***********************
 * 基础工具
 ***********************/
let stopListenerThread = null

function listenStopCollect () {
  stopListenerThread = threads.start(function () {
    infoLog('开始收集能量，运行中可按音量上键关闭，音量下键延迟5分钟', true)
    commonFunction.cancelDelayKeyDown()
    events.removeAllKeyDownListeners('volume_down')
    events.observeKey()
    events.on('key_down', function (keyCode, event) {
      let stop = false
      if (keyCode === 24) {
        stop = true
        warnInfo('关闭脚本', true)
        commonFunction.cancelAllTimedTasks()
      } else if (keyCode === 25) {
        warnInfo('延迟五分钟后启动脚本', true)
        commonFunction.setUpAutoStart(5)
        stop = true
      }
      if (stop) {
        unlocker && unlocker.saveNeedRelock(true)
        runningQueueDispatcher.removeRunningTask()
        config.resetBrightness && config.resetBrightness()
        exit()
      }
    })
  })
}

function clearPopup () {
  let dispose = threads.disposable()
  threads.start(function () {
    let floatyClose = idMatches('.*(J_pop_treedialog_close|af-mask-close)').findOne(config.timeout_findOne)
    if (floatyClose) {
      floatyClose.click()
    }
    dispose.setAndNotify(!!floatyClose)
  })
  threads.start(function () {
    let floatyClose = descMatches('关闭蒙层|开心收下|关闭弹窗').findOne(config.timeout_findOne)
    if (floatyClose) {
      debugInfo(['关闭蒙层：{}', floatyClose.text() || floatyClose.desc()])
      floatyClose.click()
    }
    dispose.setAndNotify(!!floatyClose)
  })
  threads.start(function () {
    let floatyClose = textMatches('关闭蒙层|开心收下|关闭弹窗').findOne(config.timeout_findOne)
    if (floatyClose) {
      floatyClose.click()
    }
    dispose.setAndNotify(!!floatyClose)
  })
  debugInfo(['关闭蒙层成功: {}', dispose.blockedGet()])
}

function boundsToRegion (bd) {
  return [bd.left, bd.top, bd.right - bd.left, bd.bottom - bd.top]
}

function autoDetectTreeCollectRegion () {
  if (!config.auto_detect_tree_collect_region) {
    return
  }
  WarningFloaty.addText('准备查找 证书 控件', { x: config.device_width / 2, y: config.device_height / 2 })
  let licenseWidget = widgetUtils.widgetGetOne(/^\s*证书\s*$/, 1000)
  if (licenseWidget) {
    WarningFloaty.addRectangle('找到了证书控件', boundsToRegion(licenseWidget.bounds()))
    let anchorLeft = licenseWidget.bounds().left
    let anchorBottom = licenseWidget.parent().bounds().bottom
    let anchorHeight = licenseWidget.parent().bounds().height()
    let tree_collect_left = anchorLeft
    let tree_collect_top = anchorBottom + anchorHeight
    let tree_collect_width = config.device_width - (anchorLeft * 2)
    let tree_collect_height = anchorHeight * 2.5
    let detectRegion = [tree_collect_left, tree_collect_top, tree_collect_width, tree_collect_height]
    infoLog('自动识别能量球区域：' + JSON.stringify(detectRegion))
    config.overwrite('tree_collect_left', tree_collect_left)
    config.overwrite('tree_collect_top', tree_collect_top)
    config.overwrite('tree_collect_width', tree_collect_width)
    config.overwrite('tree_collect_height', tree_collect_height)
    config.overwrite('auto_detect_tree_collect_region', false)
  } else {
    WarningFloaty.addText('未找到证书控件', { x: config.device_width / 2, y: config.device_height / 2 + 100 })
    warnInfo('自动识别能量球识别区域失败，未识别到对象：证书')
    warnInfo('请运行 可视化配置.js并手动修改能量球所在区域的配置', true)
    WarningFloaty.addRectangle('当前能量球所在区域可能不正确，请手动配置', [config.tree_collect_left, config.tree_collect_top, config.tree_collect_width, config.tree_collect_height], '#ff0000')
    sleep(5000)
    WarningFloaty.clearAll()
  }
}

/**
 * 进入蚂蚁森林
 */
function startApp (reopen) {
  home()
  sleep(1000)
  if (config.start_alipay_by_url) {
    debugInfo(['使用app.openUrl方式打开森林，如果无法打开请去配置中关闭'])
    app.openUrl('https://render.alipay.com/p/s/i/?scheme=' + encodeURIComponent('alipays://platformapi/startapp?appId=60000002'))
  } else {
    app.startActivity({
      action: 'VIEW',
      data: 'alipays://platformapi/startapp?appId=60000002',
      packageName: config.package_name
    })
  }
  FloatyInstance.setFloatyInfo({ x: config.device_width / 2, y: config.device_height / 2 }, "查找是否有'打开'对话框")
  let confirm = widgetUtils.widgetGetOne(/^打开$/, 1000)
  if (confirm) {
    automator.clickCenter(confirm)
  }
  commonFunction.readyForAlipayWidgets()
  if (config.multi_device_login && !reopen) {
    debugInfo(['已开启多设备自动登录检测，检查是否有 进入支付宝 按钮'])
    let entryBtn = widgetUtils.widgetGetOne(/^进入支付宝$/, 1000)
    if (entryBtn) {
      automator.clickCenter(entryBtn)
      sleep(1000)
      startApp(reopen)
      return
    } else {
      debugInfo(['未找到 进入支付宝 按钮'])
    }
  }
  if (config.is_alipay_locked) {
    sleep(1000)
    alipayUnlocker.unlockAlipay()
  }
}

function openAndWaitForPersonalHome () {
  let restartCount = 0
  let waitFlag
  let startWait = 1000
  startApp()
  // 首次启动等待久一点
  sleep(1500)
  while (!(waitFlag = widgetUtils.homePageWaiting()) && restartCount++ < 5) {
    warnInfo('程序未启动，尝试再次唤醒')
    automator.clickClose()
    debugInfo('关闭H5')
    if (restartCount >= 3) {
      startWait += 200 * restartCount
      home()
    }
    sleep(1000)
    // 解锁并启动
    unlocker.exec()
    startApp(false)
    sleep(startWait)
  }
  if (!waitFlag && restartCount >= 5) {
    logInfo('进入蚂蚁森林失败，退出脚本')
    exit()
  }
  logInfo('进入个人首页成功')
  autoDetectTreeCollectRegion()
  clearPopup()
  sleep(500)
}

/***********************
 * 核心收集
 ***********************/
function collectOwn (scanner) {
  if (config.not_collect_self) {
    taskLog('配置为不收集自己能量，跳过')
    return
  }
  commonFunction.addOpenPlacehold('开始收集自己能量')
  debugInfo('准备收集自己能量')
  scanner.collectEnergy(true)
  taskLog('自己能量收集完成')
  commonFunction.addClosePlacehold('收集自己的能量完毕')
  WarningFloaty.clearAll()
}

function recheckOwn (scanner) {
  if (config.not_collect_self) {
    return
  }
  logFloaty.pushLog('二次收集自身能量')
  commonFunction.addOpenPlacehold('开始二次收集自己能量')
  debugInfo('准备二次收集自己能量')
  scanner.collectEnergy(true)
  taskLog('二次收集自己能量完成')
  commonFunction.addClosePlacehold('二次收集自己的能量完毕')
}

function backToForestHome () {
  let backToForest = widgetUtils.widgetGetOne(config.stroll_end_back_button || /^返回(我的|蚂蚁)森林>?|去蚂蚁森林.*$/, 1000)
  if (backToForest) {
    if (!backToForest.click()) {
      warnInfo('无障碍点击失败，尝试坐标点击')
      let retryBtn = widgetUtils.widgetGetOne(config.stroll_end_back_button || /^返回(我的|蚂蚁)森林>?|去蚂蚁森林.*$/, 1000)
      retryBtn && automator.clickCenter(retryBtn)
    }
  } else {
    automator.back()
  }
  sleep(500)
  let tryCount = 1
  while (!widgetUtils.homePageWaiting()) {
    if (tryCount++ > 3) {
      warnInfo('逛一逛结束后未正确回到首页，跳过返回校验')
      return false
    }
    warnInfo('逛一逛结束后未正确回到首页，尝试重新打开')
    startApp()
    sleep(1000)
  }
  return true
}

function collectFriends () {
  commonFunction.addOpenPlacehold('开始收集好友能量')
  WarningFloaty.clearAll()
  let recheck = false
  let recheckCount = 0
  do {
    let scanner = new QuietStrollScanner()
    scanner.init({ currentTime: 1, increasedEnergy: 0 })
    let runResult = scanner.start()
    scanner.destroy()
    if (runResult) {
      taskLog('好友能量收集完成')
      backToForestHome()
      recheck = !!(runResult.collectAny && config.recheck_after_stroll && recheckCount++ < 3)
      if (recheck) {
        logInfo(['二次校验逛一逛'])
      }
    } else {
      warnInfo('逛一逛执行异常或未完成')
      recheck = false
    }
  } while (recheck)
  commonFunction.addClosePlacehold('收集好友能量结束')
}

function runCollect () {
  let ownScanner = new OwnBaseScanner()
  ownScanner.createNewThreadPool()
  openAndWaitForPersonalHome()
  collectOwn(ownScanner)
  collectFriends()
  if (!widgetUtils.homePageWaiting()) {
    warnInfo('当前不在个人首页，尝试返回首页后进行二次收集自己能量')
    automator.back()
    widgetUtils.homePageWaiting()
  }
  recheckOwn(ownScanner)
  ownScanner.destroy()
}

/***********************
 * 主程序
 ***********************/
listenStopCollect()
try {
  runCollect()
} catch (e) {
  commonFunction.setUpAutoStart(1)
  errorInfo('执行异常, 1分钟后重新开始' + e)
  commonFunction.printExceptionStack(e)
}

// 收尾
try {
  commonFunction.minimize()
  sleep(1000)
} catch (e) {
  debugInfo('最小化支付宝失败: ' + e)
}
killApps()
flushAllLogs()
runningQueueDispatcher.removeRunningTask(true)
// 5秒后关闭，防止立即停止
setTimeout(() => { exit() }, 1000 * 5)
