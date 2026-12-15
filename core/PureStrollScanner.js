/*
 * @Author: Auto-generated for Ant-Forest
 * @Description: 纯净逛一逛收集器
 * 按原 StrollScanner 模板保留逛一逛循环、好友信息判定、能量统计、森林赠礼领取
 * 不执行能量雨、每日奖励领取、回馈浇水、自动使用双击卡
 */
let { config: _config, storage_name: _storage_name } = require('../config.js')(runtime, global)
let singletonRequire = require('../lib/SingletonRequirer.js')(runtime, global)
let { debugInfo, logInfo, warnInfo, errorInfo, infoLog } = singletonRequire('LogUtils')
let _widgetUtils = singletonRequire('WidgetUtils')
let automator = singletonRequire('Automator')
let _commonFunctions = singletonRequire('CommonFunction')
let AntForestDao = singletonRequire('AntForestDao')
let OpenCvUtil = require('../lib/OpenCvUtil.js')
let localOcrUtil = require('../lib/LocalOcrUtil.js')
let WarningFloaty = singletonRequire('WarningFloaty')
let YoloTrainHelper = singletonRequire('YoloTrainHelper')
let YoloDetection = singletonRequire('YoloDetectionUtil')

let PureBaseScanner = require('./BaseScanner.js')

const DuplicateChecker = function () {

  this.duplicateChecked = {}

  /**
   * 校验是否全都重复校验过了
   */
  this.checkIsAllDuplicated = function () {
    if (Object.keys(this.duplicateChecked).length === 0) {
      return false
    }
    for (let key in this.duplicateChecked) {
      if (this.duplicateChecked[key].count <= 2) {
        return false
      }
    }
    return true
  }

  /**
   * 记录 白名单、保护罩好友 重复访问次数的数据
   * @param {*} obj 
   */
  this.pushIntoDuplicated = function (obj) {
    let exist = this.duplicateChecked[obj.name]
    if (exist) {
      exist.count++
    } else {
      exist = { name: obj.name, count: 1 }
    }
    this.duplicateChecked[obj.name] = exist

  }

  /**
   * 收集过1个好友后，重置白名单缓存计数
   * 用以确保连续遇到白名单好友才退出逛一逛
   */
  this.resetAll = function () {
    Object.keys(this.duplicateChecked).forEach(key => {
      this.duplicateChecked[key].count = 0
    })
  }

}

const PureStrollScannerImpl = function () {
  PureBaseScanner.call(this)
  this.duplicateChecker = new DuplicateChecker()
  this.init = function (option) {
    this.current_time = option.currentTime || 0
    this.increased_energy = option.increasedEnergy || 0
    this.group_execute_mode = option.group_execute_mode || false
    this.createNewThreadPool()
  }

  this.start = function () {
    debugInfo('逛一逛即将开始')
    if (_config.regenerate_stroll_button_every_loop) {
      debugInfo('重新识别逛一逛按钮: ' + regenerateStrollButton())
    }
    return this.collecting()
  }

  this.destroy = function () {
    debugInfo('逛一逛结束')
    this.baseDestroy()
  }

  /**
   * 执行收集操作
   * 
   * @return {Object} 收集结果（包含 collectAny 等状态）
   */
  this.collecting = function () {
    let hasNext = true
    let region = null
    if (_config.stroll_button_left && !_config.stroll_button_regenerate && !this._regenerate_stroll_button) {
      region = [_config.stroll_button_left, _config.stroll_button_top, _config.stroll_button_width, _config.stroll_button_height]
    } else {
      let successful = regenerateStrollButton()
      if (!successful) {
        warnInfo('自动识别逛一逛按钮失败，请主动配置区域或者图片信息', true)
        hasNext = false
      } else {
        region = [_config.stroll_button_left, _config.stroll_button_top, _config.stroll_button_width, _config.stroll_button_height]
      }
    }
    while (hasNext) {
      if (this.duplicateChecker.checkIsAllDuplicated()) {
        debugInfo('全部都在白名单，没有可以逛一逛的了')
        break
      }
      debugInfo(['逛下一个, click random region: [{}]', JSON.stringify(region)])
      this.visualHelper.addRectangle('准备点击下一个', region)
      WarningFloaty.addRectangle('逛一逛按钮区域', region, '#00ff00')
      this.visualHelper.displayAndClearAll()
      // 直接点击中间位置
      automator.click(region[0] + region[2] / 2, region[1] + region[3] / 2)
      sleep(300)
      hasNext = this.collectTargetFriend()
    }
    WarningFloaty.clearAll()
    let result = { regenerate_stroll_button: this._regenerate_stroll_button }
    Object.assign(result, this.getCollectResult())
    return result
  }

  this.backToListIfNeeded = function (rentery, obj, temp) {
    if (!rentery) {
      debugInfo('准备逛下一个，等待200ms')
      sleep(200)
      return true
    } else {
      debugInfo('二次校验好友信息，等待250ms')
      sleep(250)
      obj.recheck = true
      return this.doCollectTargetFriend(obj, temp)
    }
  }

  this.doIfProtected = function (obj) {
    //
  }

  /**
   * 逛一逛模式获取好友名称
   */
  this.getFriendName = function () {
    let friendNameGettingRegex = _config.friend_name_getting_regex || '(.*)的蚂蚁森林'
    let titleContainer = _widgetUtils.alternativeWidget(friendNameGettingRegex, _config.stroll_end_ui_content || /找能量共获得.*/, null, true, null, { algorithm: 'PVDFS' })
    if (titleContainer.value === 1) {
      let regex = new RegExp(friendNameGettingRegex)
      if (titleContainer && regex.test(titleContainer.content)) {
        return regex.exec(titleContainer.content)[1]
      } else {
        errorInfo(['获取好友名称失败，请检查好友首页文本"{}"是否存在', friendNameGettingRegex])
      }
    }
    debugInfo(['未找到{} {}', friendNameGettingRegex, titleContainer.value === 2 ? '找到了逛一逛结束标志' : ''])
    return false
  }
}

PureStrollScannerImpl.prototype = Object.create(PureBaseScanner.prototype)
PureStrollScannerImpl.prototype.constructor = PureStrollScannerImpl

PureStrollScannerImpl.prototype.collectTargetFriend = function () {
  let obj = {}
  debugInfo('等待进入好友主页')
  let restartLoop = false
  let count = 1
  let alternativeFriendOrDone = 0
  if (auto.clearCache) {
    let start = new Date().getTime()
    auto.clearCache()
    debugInfo(['刷新根控件成功: {}ms', (new Date().getTime() - start)])
  }
  if (_config.friend_home_check_regex.indexOf('的蚂蚁森林') < 0) {
    _config.overwrite('friend_home_check_regex', _config.friend_home_check_regex + '|.*的蚂蚁森林')
  }
  // 未找到好友首页控件 循环等待三次
  while ((alternativeFriendOrDone = _widgetUtils.alternativeWidget(_config.friend_home_check_regex, _config.stroll_end_ui_content || /找能量共获得.*/, null, false, null, { algorithm: 'PVDFS' })) !== 1) {
    // 找到了结束标志信息 停止逛一逛
    let ended = false
    if (alternativeFriendOrDone === 2) {
      debugInfo('逛一逛啥也没有，不再瞎逛')
      ended = true
    }
    if (this.checkEnergyRainEnd()) {
      ended = true
    }
    if (ended) {
      return false
    }
    debugInfo(
      '未能进入主页，等待500ms count:' + count++
    )
    sleep(500)
    if (count >= 3) {
      if (!this.regenerated_stroll_button) {
        warnInfo(['可能逛一逛按钮不正确，重新识别'])
        if (regenerateStrollButton()) {
          let region = [_config.stroll_button_left, _config.stroll_button_top, _config.stroll_button_width, _config.stroll_button_height]
          automator.clickRandomRegion({ left: region[0], top: region[1], width: region[2], height: region[3] })
          sleep(1000)
          this.regenerated_stroll_button = true
          continue
        }
      }
      this._regenerate_stroll_button = true
      warnInfo('重试超过3次，取消操作')
      warnInfo(['无法确认是否进入好友主页，请检查`判断是否进入好友首页`的控件文本配置是否正确，当前值：{}', _config.friend_home_check_regex])
      warnInfo(['或者检查一下逛一逛按钮的位置是否正确，当前按钮区域：{}', JSON.stringify([_config.stroll_button_left, _config.stroll_button_top, _config.stroll_button_width, _config.stroll_button_height])])
      WarningFloaty.addRectangle('逛一逛按钮区域不正确', [_config.stroll_button_left, _config.stroll_button_top, _config.stroll_button_width, _config.stroll_button_height], '#ff0000')
      WarningFloaty.addText('逛一逛按钮区域不正确', { x: _config.device_width * 0.4, y: _config.device_height * 0.5 }, '#ff0000', 30)
      restartLoop = true
      break
    }
  }
  if (restartLoop) {
    errorInfo('页面流程出错，跳过好友能量收集')
    return false
  }
  let name = this.getFriendName()
  if (name) {
    obj.name = name
    debugInfo(['进入好友[{}]首页成功', obj.name])
    if (name == this.lastFriendName) {
      this.duplicateEnterCount = (this.duplicateEnterCount ? this.duplicateEnterCount : 0) + 1
    } else {
      this.duplicateEnterCount = 0
    }
    if (this.duplicateEnterCount >= 3) {
      this._regenerate_stroll_button = true
      warnInfo(['重复卡在一个好友界面，可能逛一逛按钮区域不正确，重新识别'], true)
      return false
    }
    this.lastFriendName = name
  } else {
    this.checkEnergyRainEnd()
    return false
  }
  let skip = false
  if (!skip && _config.white_list && _config.white_list.indexOf(obj.name) >= 0) {
    debugInfo(['{} 在白名单中不收取他', obj.name])
    skip = true
  }
  if (!skip && _commonFunctions.checkIsProtected(obj.name)) {
    warnInfo(['{} 使用了保护罩 不收取他', obj.name])
    skip = true
  }
  if (skip) {
    return true
  }
  if (!obj.recheck) {
    // 增加延迟 避免展开好友动态失败
    sleep(100)
    this.protectInfoDetect(obj.name)
  } else {
    this.isProtected = false
    this.isProtectDetectDone = true
  }
  this.saveButtonRegionIfNeeded()
  let result = this.doCollectTargetFriend(obj)
  if (!this.current_friend_collected) {
    // 当前好友未收到能量（组队模式、保护罩、非好友首页等无法判定的情况不计入）
    this.duplicateChecker.pushIntoDuplicated(obj)
  } else {
    this.duplicateChecker.resetAll()
  }
  return result
}

/**
 * 遇到能量雨入口时按原版逻辑结束逛一逛，但纯净脚本不执行能量雨
 */
PureStrollScannerImpl.prototype.checkEnergyRainEnd = function () {
  let target = null
  auto.clearCache && auto.clearCache()
  if ((target = _widgetUtils.widgetGetOne(_config.rain_entry_content || '.*能量雨.*', 500, true)) != null) {
    // 首页也有能量雨标志，确认仍停留在个人首页则不结束
    if (_widgetUtils.widgetCheck(_config.home_ui_content, 500)) {
      warnInfo('找到能量雨标志，但是当前依旧在个人首页')
      return false
    }
    debugInfo('找到能量雨入口，纯净模式不执行能量雨，结束逛一逛')
    return true
  }
  return false
}

/**
 * 好友能量收取完整流程（按原 BaseScanner.doCollectTargetFriend 模板）
 * 保留能量读取/统计、保护罩、组队分支、等待刷新、森林赠礼领取
 * 去除回馈浇水、自动使用双击卡等额外动作
 */
PureStrollScannerImpl.prototype.doCollectTargetFriend = function (obj, toastListenThread) {
  debugInfo(['准备开始收取好友：「{}」', obj.name])
  this.target = obj.name
  this.current_friend_collected = true
  let regetFriendName = this.getFriendName()
  if (regetFriendName != obj.name) {
    if (regetFriendName == false) {
      warnInfo(['当前非好友首页 估计已经结束'])
      return false
    }
    warnInfo(['重新通过控件获取好友名称为：{} 和旧值「{}」不符，重置好友名称', regetFriendName, obj.name])
    obj.name = regetFriendName
  }
  if (this.group_execute_mode) {
    warnInfo('组队模式 不再获取好友能量信息')
    this.collectEnergy()
    return this.backToListIfNeeded(false, obj)
  }
  let preGot, postGet, rentery = false
  try {
    preGot = _widgetUtils.getYouCollectEnergy() || 0
  } catch (e) {
    errorInfo('[' + obj.name + ']获取收集前能量异常' + e)
    _commonFunctions.printExceptionStack(e)
  }
  toastListenThread = toastListenThread || this.protectDetect(_config.package_name || 'com.eg.android.AlipayGphone', obj.name)
  let screen = null
  if (_config.save_yolo_train_data) {
    screen = images.copy(_commonFunctions.checkCaptureScreenPermission(), true)
  }
  this.collectEnergy()
  if (this.isProtected) {
    debugInfo(['异步判定已使用了保护罩，跳过后续操作 name: {}', obj.name])
    return this.backToListIfNeeded(false, obj, toastListenThread)
  }
  try {
    // 等待控件数据刷新
    let { postCollected } = this.waitEnergyChangedIfCollected(preGot)
    postGet = postCollected
  } catch (e) {
    errorInfo('[' + obj.name + ']获取收取后能量异常' + e)
    _commonFunctions.printExceptionStack(e)
  }
  let collectedEnergy = postGet - preGot
  debugInfo(['执行前，收集数据：{}; 执行后，收集数据：{}', preGot, postGet])
  if (!this.collect_operated) {
    this.failed_count = (this.failed_count || 0) + 1
    debugInfo(['未收集能量，失败次数+1 [{}]', this.failed_count])
    if (_config.use_one_key_collect && !this.one_key_had_success && this.failed_count >= 3) {
      warnInfo(['一键收从未成功且收取失败次数过多，临时关闭一键收'])
      _config.use_one_key_collect = false
    }
  }
  if (this.collect_operated && collectedEnergy === 0 && !obj.recheck) {
    // 没有收集到能量，可能有保护罩，等待1.5秒
    warnInfo(['未收集到能量，可能当前能量值未刷新或者好友使用了保护罩，等待1.5秒'], true)
    // 增加冗余校验 可能进入了组队模式 但是进入首页时校验失败
    let checkGroupMode = _widgetUtils.widgetGetOne('小队能量', 1500)
    if (checkGroupMode) {
      warnInfo('检测到当前进入了小队模式 直接返回')
      this.group_execute_mode = true
      return this.backToListIfNeeded(false, obj)
    }
    try {
      // 1.5秒后重新获取能量值
      postGet = _widgetUtils.getYouCollectEnergy() || 0
      collectedEnergy = postGet - preGot
    } catch (e) {
      errorInfo('[' + obj.name + ']二次获取收取后能量异常' + e)
      _commonFunctions.printExceptionStack(e)
    }
  }
  if (collectedEnergy > 0) {
    let friendEnergy = _widgetUtils.getFriendCurrentEnergy()
    this.collect_any = true
    _commonFunctions.recordFriendCollectInfo({
      hasSummaryWidget: _config.has_summary_widget,
      friendName: obj.name,
      friendEnergy: friendEnergy,
      postCollect: postGet,
      preCollect: preGot,
      helpCollect: 0
    })
    logInfo(['收取好友:{} 能量 {}g', obj.name, collectedEnergy])
    AntForestDao.saveFriendCollect(obj.name, friendEnergy, collectedEnergy, null)
    this.showCollectSummaryFloaty(collectedEnergy)
    if (_config.save_yolo_train_data && screen) {
      YoloTrainHelper.saveImage(screen, '好友界面有可收取能量球')
    }
  } else {
    this.current_friend_collected = false
    warnInfo(['未收取能量，可能有森林赠礼，延迟等待动画'], true)
    this.nocollect_count++
    if (!this.collect_any && this.nocollect_count >= 3) {
      warnInfo(['如果你首次使用，且无法收取能量，请检查并关闭MIUI电诈防护功能，具体见可视化配置中常见问题，不要再单独来问，谢谢'], true)
    }
  }
  // 是否需要校验森林赠礼：开启开关则每个好友都查，否则沿用"整场未收到能量才查"
  let needGiftCheck = _config.check_plant_reward_every_friend || !this.collect_any
  // 需要查赠礼时统一等待，等收取动画播完再截图
  if (needGiftCheck) {
    sleep(1000)
  }
  // 未收到能量时保存训练图（保持在等待之后截图）
  if (!this.current_friend_collected) {
    YoloTrainHelper.saveImage(_commonFunctions.captureScreen(), '未能收取能量', 'friend_no_energy', _config.save_no_energy_train_data)
  }
  // 校验是否有森林赠礼
  if (needGiftCheck && this.checkForPlantReward()) {
    infoLog(['好友「{}」有森林赠礼，已领取', obj.name])
  }
  screen && screen.recycle()
  events.removeAllListeners('toast')
  return this.backToListIfNeeded(rentery, obj)
}

PureStrollScannerImpl.prototype.saveButtonRegionIfNeeded = function () {
  if (_config.stroll_button_regenerate) {
    _config.overwrite('stroll_button_left', _config.stroll_button_left)
    _config.overwrite('stroll_button_top', _config.stroll_button_top)
    _config.overwrite('stroll_button_width', _config.stroll_button_width)
    _config.overwrite('stroll_button_height', _config.stroll_button_height)
    _config.overwrite('stroll_button_regenerate', false)
    debugInfo(['保存重新生成的逛一逛按钮区域：{}', JSON.stringify([_config.stroll_button_left, _config.stroll_button_top, _config.stroll_button_width, _config.stroll_button_height])])
  }
}
module.exports = PureStrollScannerImpl


// inner functions

function refillStrollInfo (region) {
  _config.stroll_button_left = parseInt(region[0])
  _config.stroll_button_top = parseInt(region[1])
  _config.stroll_button_width = parseInt(region[2])
  _config.stroll_button_height = parseInt(region[3])
  // 用于执行保存数值
  _config.stroll_button_regenerate = true

  debugInfo(['重新生成逛一逛按钮区域：{}', JSON.stringify(region)])
}

function ocrFindText (screen, text, tryTime) {
  tryTime = tryTime || 0
  let ocrCheck = localOcrUtil.recognizeWithBounds(screen, null, text)
  if (ocrCheck && ocrCheck.length > 0) {
    return ocrCheck[0]
  } else {
    if (--tryTime > 0) {
      sleep(500)
      return ocrFindText(screen, text, tryTime)
    }
    return null
  }
}

function regenerateByYolo (screen) {
  let yoloCheck = YoloDetection.forward(screen, { labelRegex: 'stroll_btn' })
  if (yoloCheck && yoloCheck.length > 0) {
    let bounds = yoloCheck[0]
    region = [
      bounds.x, bounds.y,
      bounds.width, bounds.height
    ]
    refillStrollInfo(region)
    return true
  }
  return false

}

function regenerateByOcr (screen) {
  let ocrCheck = ocrFindText(screen, '找能量', 1)
  if (ocrCheck) {
    let bounds = ocrCheck.bounds
    if (!bounds) {
      return false
    }
    region = [
      bounds.left, bounds.top,
      bounds.width(), bounds.height()
    ]
    refillStrollInfo(region)
    return true
  }
  return false
}

function regenerateByImg (screen) {
  let configImageFail = false
  let imagePoint = OpenCvUtil.findByGrayBase64(screen, _config.image_config.stroll_icon)
  if (!imagePoint) {
    configImageFail = true
    imagePoint = OpenCvUtil.findBySIFTGrayBase64(screen, _config.image_config.stroll_icon)
  }
  if (imagePoint) {
    region = [
      Math.floor(imagePoint.left), Math.floor(imagePoint.top),
      imagePoint.width(), imagePoint.height()
    ]
    if (region[0] + region[2] > _config.device_width) {
      region[2] = _config.device_width - region[0]
    }
    if (region[1] + region[3] > _config.device_height) {
      region[3] = _config.device_height - region[1]
    }
    if (configImageFail) {
      logInfo(['找到目标区域，截图保存：{}', JSON.stringify(region)])
      let croppedImage = images.clip(images.cvtColor(images.grayscale(screen), 'GRAY2BGRA'), region[0], region[1], region[2], region[3])
      _config.overwrite('image_config.stroll_icon', images.toBase64(croppedImage))
    }
    refillStrollInfo(region)
    _commonFunctions.ensureRegionInScreen(region)
    return true
  }
  return false
}

function regenerateStrollButton () {
  if (!_config.image_config.stroll_icon && !localOcrUtil.enabled) {
    warnInfo(['请配置逛一逛按钮图片或者手动指定逛一逛按钮区域'], true)
    return false
  }
  let screen = _commonFunctions.checkCaptureScreenPermission()
  if (!screen) {
    errorInfo(['获取截图失败'])
    return false
  }
  YoloTrainHelper.saveImage(screen, '识别逛一逛按钮')
  let successful = false
  if (YoloDetection.enabled) {
    successful = regenerateByYolo(screen)
  }
  if (!successful && !(successful = regenerateByOcr(screen))) {
    successful = regenerateByImg(screen)
  }
  return successful
}
