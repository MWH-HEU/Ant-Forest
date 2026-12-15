/*
 * @Author: Auto-generated for Ant-Forest
 * @Description: 纯净收能量
 * 只保留：执行前倒计时弹窗、锁屏/解锁、音量键控制、基础运行保障、收自己能量、收好友能量
 * 保留能量数值读取与统计、个人版/组队版处理、二次校验、双击卡检测、森林赠礼领取
 * 不保留：收集倒计时、每日签到领奖、神奇物种、能量雨、巡护球、合种浇水、二倍能量球、自动使用双击卡
 */
let { config, storage_name: _storage_name } = require('../config.js')(runtime, global)
let sRequire = require('../lib/SingletonRequirer.js')(runtime, global)
singletonRequire = sRequire
const resolver = require('../lib/AutoJSRemoveDexResolver.js')
require('../modules/init_if_needed.js')(runtime, global)

let { logInfo, errorInfo, warnInfo, debugInfo, infoLog, debugForDev, clearLogFile, flushAllLogs } = sRequire('LogUtils')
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
let YoloDetection = sRequire('YoloDetectionUtil')
let YoloTrainHelper = sRequire('YoloTrainHelper')
let alipayUnlocker = sRequire('AlipayUnlocker')
let unlocker = require('../lib/Unlock.js')
let OwnBaseScanner = require('../core/BaseScanner.js')
let QuietStrollScanner = require('../core/PureStrollScanner.js')
let callStateListener = !config.is_pro && config.enable_call_state_control ? sRequire('CallStateListener')
  : { exitIfNotIdle: () => { }, enableListener: () => { }, disableListener: () => { } }
let resourceMonitor = require('../lib/ResourceMonitor.js')(runtime, global)
// SQLiteUtil 内部会直接使用全局 formatDate，保持与 main.js 一致
let formatDate = require('../lib/DateUtil.js')

let _pre_energy = 0
let _post_energy = 0
let _fisrt_running = true
let _group_execute_mode = false
let _lost_someone = false
let _floaty_failed_time = 0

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
commonFunction.registerOnEngineRemoved(function () {
  config.resetBrightness && config.resetBrightness()
  debugInfo('校验并移除已加载的dex')
  resolver()
  flushAllLogs()
  commonFunction.reduceConsoleLogs()
  if (config.auto_lock === true && unlocker.needRelock() === true) {
    debugInfo('重新锁定屏幕')
    automator.lockScreen()
  }
  runningQueueDispatcher.removeRunningTask(true, true, () => {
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
logInfo(['Yolo支持：{}', YoloDetection.enabled])
YoloDetection.validLabels()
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
if (!FloatyInstance.init()) {
  killApps()
  runningQueueDispatcher.removeRunningTask()
  sleep(6000)
  runningQueueDispatcher.executeTargetScript(commonFunction.getRunningScriptSource(), engines.myEngine().execArgv)
  exit()
}
commonFunction.autoSetUpBangOffset()

/***********************
 * 基础工具
 ***********************/
let stopListenerThread = null
let eventSettingThread = null

function setupEventListeners () {
  eventSettingThread = threads.start(function () {
    events.setMaxListeners(0)
    events.observeToast()
    events.onToast(function (toast) {
      if (toast && toast.getPackageName() && toast.getPackageName().indexOf(config.package_name) >= 0) {
        let text = toast.getText()
        if (/.*近期.*存在异常.*/.test(text)) {
          warnInfo(['被检测到异常 延迟{}分钟后执行 toast:{}', config.cool_down_time || 10, text], true)
          commonFunction.setUpAutoStart(config.cool_down_time || 10)
          exit()
        } else {
          debugInfo(['获取到toast信息：{}', text])
        }
      }
    })
  })
}

function listenStopCollect () {
  commonFunction.cancelDelayKeyDown()
  stopListenerThread = threads.start(function () {
    infoLog('即将收取能量，运行中可按音量上键关闭，音量下键延迟5分钟', true)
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

function alipayInFloatyWindow () {
  if (_floaty_failed_time >= 3) {
    return false
  }
  sleep(1000)
  let navBar = widgetUtils.widgetGetById('.*navigationBarBackground', 1000)
  if (navBar) {
    let barWidth = navBar.bounds().width()
    debugInfo(['当前导航条宽度：{} id:{}', barWidth, navBar.id()])
    if (barWidth < config.device_width) {
      _floaty_failed_time++
      return true
    }
  } else {
    debugInfo('未找到导航条，无法验证')
  }
  return false
}

function getCurrentEnergy (noStore) {
  if (_group_execute_mode) {
    logFloaty.pushLog('组队模式跳过能量值获取')
    return 0
  }
  let currentEnergy = widgetUtils.getCurrentEnergy()
  if (!noStore && currentEnergy > 0) {
    commonFunction.storeEnergy(currentEnergy)
  }
  if (currentEnergy < 0) {
    errorInfo(['获取能量值异常，可能打开森林界面失败'], true)
    if (alipayInFloatyWindow()) {
      throw new Error('当前支付宝在小窗中运行，需要重新打开')
    }
  }
  debugInfo(['getCurrentEnergy 获取能量值: {}', currentEnergy])
  return currentEnergy
}

function showCollectSummaryFloaty (increased) {
  if (_group_execute_mode) {
    commonFunction.showTextFloaty('组队模式执行中，无法统计收集能量值')
    return
  }
  commonFunction.showCollectSummaryFloaty0(null, null, increased)
}

function getPreEnergy () {
  let currentEnergy = getCurrentEnergy()
  if (_fisrt_running) {
    _pre_energy = currentEnergy
    logInfo('当前能量：' + currentEnergy)
    currentEnergy > 0 && AntForestDao.saveMyEnergy(currentEnergy)
  }
  _post_energy = currentEnergy
  showCollectSummaryFloaty()
}

function showFloaty (text) {
  logInfo(text)
  logFloaty.pushLog(text)
  commonFunction.showTextFloaty(text)
}

function openAndWaitForPersonalHome () {
  let restartCount = 0
  let waitFlag
  let startWait = 1000
  startApp()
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
    unlocker.exec()
    startApp(false)
    sleep(startWait)
  }
  if (!waitFlag && restartCount >= 5) {
    logInfo('进入蚂蚁森林失败，退出脚本')
    exit()
  }
  logInfo('进入个人首页成功')
  // 组队模式检测及强制切换
  if (widgetUtils.widgetCheck(config.group_mode_info || '排名奖|小队能量.*', 1000)) {
    logFloaty.pushLog('切换为组队模式，请注意组队模式无法统计能量值')
    _group_execute_mode = true
  } else if (config.force_group_mode) {
    logFloaty.pushWarningLog('未检测到组队模式元素，尝试切换为组队模式')
    let entryGroupMode = widgetUtils.widgetGetOne(config.change_to_group, 2000)
    if (entryGroupMode) {
      entryGroupMode.click()
      sleep(500)
      let confirmBack = widgetUtils.widgetGetOne('确定返回', 1000)
      if (confirmBack) {
        confirmBack.click()
      }
      widgetUtils.homePageWaiting()
      if (widgetUtils.widgetCheck(config.group_mode_info || '排名奖|小队能量.*', 1000)) {
        logFloaty.pushLog('成功切换为组队模式')
        _group_execute_mode = true
      }
    }
    if (!_group_execute_mode) {
      logFloaty.pushErrorLog('切换为组队模式失败')
    }
  }
  autoDetectTreeCollectRegion()
  clearPopup()
  YoloTrainHelper.saveImage(commonFunction.captureScreen(), '进入个人首页', 'home', config.save_home_train_data)
  widgetUtils.checkIsDuplicateCardUsed()
  // 关闭弹窗后再次确认首页加载完成，否则重新打开森林
  if (!widgetUtils.homePageWaiting()) {
    errorInfo('首页加载未完成，重新打开森林')
    return openAndWaitForPersonalHome()
  }
  if (!_group_execute_mode) {
    getPreEnergy()
  }
}

/***********************
 * 核心收集
 ***********************/
function collectOwn (scanner) {
  if (config.not_collect_self) {
    return
  }
  commonFunction.addOpenPlacehold('开始收集自己能量')
  debugInfo('准备收集自己能量')
  let energyBeforeCollect = getCurrentEnergy(true)
  scanner.collectEnergy(true)
  _post_energy = getCurrentEnergy(true)
  let collectedEnergy = _post_energy - energyBeforeCollect
  if (collectedEnergy) {
    logInfo(['收集自己能量：{}g', collectedEnergy])
    scanner.showCollectSummaryFloaty(collectedEnergy)
  }
  commonFunction.addClosePlacehold('收集自己的能量完毕')
  _fisrt_running = false
  WarningFloaty.clearAll()
}

function recheckOwn (scanner) {
  if (config.not_collect_self) {
    return
  }
  logFloaty.pushLog('二次收集自身能量')
  commonFunction.addOpenPlacehold('开始二次收集自己能量')
  debugInfo('准备收集自己能量')
  if (_group_execute_mode) {
    scanner.collectEnergy(true)
  } else {
    let energyBeforeCollect = getCurrentEnergy(true)
    scanner.collectEnergy(true)
    let energyAfterCollect = getCurrentEnergy(true)
    let collectedEnergy = energyAfterCollect - energyBeforeCollect
    if (collectedEnergy) {
      logFloaty.pushLog('二次收取自身能量：' + collectedEnergy)
      logInfo(['收集自己能量：{}g', collectedEnergy])
      scanner.showCollectSummaryFloaty(collectedEnergy)
    } else {
      logFloaty.pushLog('二次校验未收取能量')
    }
  }
  commonFunction.addClosePlacehold('二次收集自己的能量完毕')
}

function randomScrollDown () {
  let randomTop = config.topRange() || {}
  let randomBottom = config.bottomRange() || {}
  automator.randomScrollDown(randomTop.start, randomTop.end, randomBottom.start, randomBottom.end)
}

function tryCollectByStroll (recheck) {
  debugInfo('尝试逛一逛收集能量')
  let scanner = new QuietStrollScanner()
  scanner.init({
    currentTime: 1,
    increasedEnergy: _post_energy - _pre_energy,
    group_execute_mode: _group_execute_mode
  })
  let runResult = scanner.start()
  scanner.destroy()
  if (runResult) {
    if (!recheck) {
      if (runResult.regenerate_stroll_button && !config._tried_regenerate_stroll_button) {
        config._tried_regenerate_stroll_button = true
        warnInfo(['需要重新生成逛一逛按钮区域'])
        return false
      }
    }
    let backToForest = widgetUtils.widgetGetOne(config.stroll_end_back_button || /^返回(我的|蚂蚁)森林>?|去蚂蚁森林.*$/, 1000)
    if (backToForest) {
      if (!backToForest.click()) {
        warnInfo('无障碍点击失败，尝试坐标点击')
        randomScrollDown()
        backToForest = widgetUtils.widgetGetOne(config.stroll_end_back_button || /^返回(我的|蚂蚁)森林>?|去蚂蚁森林.*$/, 1000)
        backToForest && automator.clickCenter(backToForest)
      }
    } else {
      automator.back()
    }
    sleep(500)
    let tryCount = 1
    while (!widgetUtils.homePageWaiting()) {
      if (tryCount++ > 3) {
        return false
      }
      warnInfo('逛一逛结束后未正确回到首页，尝试重新打开')
      startApp()
      sleep(500)
    }
    _post_energy = getCurrentEnergy(true)
    logInfo(['逛一逛结束 当前能量：{}', _post_energy])
    debugInfo(['collect any?: {}', runResult.collectAny])
    if (runResult.collectAny && config.recheck_after_stroll) {
      logInfo(['二次校验逛一逛'])
      return tryCollectByStroll(true)
    }
  }
  return true
}

function collectFriends () {
  commonFunction.addOpenPlacehold('开始收集好友能量')
  WarningFloaty.clearAll()
  if (!tryCollectByStroll()) {
    _lost_someone = true
    warnInfo('逛一逛执行异常')
    commonFunction.addClosePlacehold('收集好友能量结束')
    return false
  }
  commonFunction.addClosePlacehold('收集好友能量结束')
  return true
}

function closeFloatyWindows () {
  try {
    logFloaty.hide()
  } catch (e) {
    debugInfo('隐藏悬浮日志失败: ' + e)
  }
  try {
    WarningFloaty.clearAll('log')
    WarningFloaty.closeFloaty()
  } catch (e) {
    debugInfo('关闭 WarningFloaty 失败: ' + e)
  }
  try {
    FloatyInstance.close()
  } catch (e) {
    debugInfo('关闭 FloatyUtil 失败: ' + e)
  }
}

function getPostEnergy (collectedFriend, ownScanner) {
  logFloaty.show()
  if (collectedFriend) {
    logFloaty.pushLog('校验是否打开主页面')
    if (!widgetUtils.homePageWaiting()) {
      debugInfo('非仅收自己，返回主页面')
      automator.back()
      widgetUtils.homePageWaiting()
    }
    recheckOwn(ownScanner)
  }
  sleep(500)
  _post_energy = getCurrentEnergy()
  logFloaty.pushLog('当前能量：' + _post_energy)
  _post_energy > 0 && AntForestDao.saveMyEnergy(_post_energy)
  commonFunction.showEnergyInfo(null, null)
  let energyInfo = commonFunction.getTodaysRuntimeStorage('energy')
  if (_group_execute_mode) {
    showFloaty('组队模式，无法统计能量值')
  } else {
    showFloaty('本次共收取：' + (_post_energy - _pre_energy) + 'g 能量，累积共增加' + energyInfo.totalIncrease + 'g')
  }
  if (!_lost_someone) {
    automator.clickClose()
    sleep(1000)
    commonFunction.disableAlipayWidgets()
    commonFunction.minimize(config.package_name)
  }
  closeFloatyWindows()
}

function runCollect () {
  let ownScanner = new OwnBaseScanner()
  ownScanner.createNewThreadPool()
  openAndWaitForPersonalHome()
  collectOwn(ownScanner)
  let collectedFriend = false
  if (!config.collect_self_only) {
    collectedFriend = collectFriends()
  }
  getPostEnergy(!config.collect_self_only, ownScanner)
  ownScanner.destroy()
}

/***********************
 * 主程序
 ***********************/
setupEventListeners()
listenStopCollect()
commonFunction.cancelAllTimedTasks()
commonFunction.showEnergyInfo()
try {
  runCollect()
} catch (e) {
  commonFunction.setUpAutoStart(1)
  errorInfo('执行异常, 1分钟后重新开始' + e)
  logFloaty.pushErrorLog('执行异常: ' + e)
  commonFunction.printExceptionStack(e)
}

// 收尾
try {
  commonFunction.minimize()
} catch (e) {
  debugInfo('最小化支付宝失败: ' + e)
}
closeFloatyWindows()
try {
  resourceMonitor.releaseAll()
} catch (e) {
  debugInfo('释放资源失败: ' + e)
}
events.removeAllListeners('key_down')
events.removeAllListeners('toast')
killApps()
flushAllLogs()
runningQueueDispatcher.removeRunningTask(true)
setTimeout(() => { exit() }, 1000)
