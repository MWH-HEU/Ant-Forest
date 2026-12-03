/*
 * @Description: 测试小工具 - 悬浮窗工具
 * 按钮：测试控件、关闭弹窗、页面信息、切入支付宝
 * 测试控件：调用 lib/WidgetInspector.js 的检测方法（仅可见区域）
 * 关系树：输出当前页面控件关系树（按方法分类）
 * 关闭弹窗：使用森林集市中的checkDialogAndClose函数
 * 切入支付宝：recents()点卡片，失败则 launchPackage fallback
 * 日志文件：button.log
 */
let { config, storage_name: _storage_name } = require('../config.js')(runtime, global)
let args = config.parseExecArgv()
let sRequire = require('../lib/SingletonRequirer.js')(runtime, global)
let automator = sRequire('Automator')
let { debugInfo, warnInfo, errorInfo, infoLog, logInfo, debugForDev } = sRequire('LogUtils')
let commonFunction = sRequire('CommonFunction')
let widgetUtils = sRequire('WidgetUtils')
let LogFloaty = sRequire('LogFloaty')
let runningQueueDispatcher = sRequire('RunningQueueDispatcher')
let killProcessUtil = require('../lib/KillProcessUtil.js')
let FileUtils = sRequire('FileUtils')
let WidgetInspector = require('../lib/WidgetInspector.js')(runtime, global)

runningQueueDispatcher.addRunningTask()

if (!commonFunction.ensureAccessibilityEnabled()) {
  errorInfo('获取无障碍权限失败')
  exit()
}
config.show_debug_log = true
commonFunction.autoSetUpBangOffset(true)

// ============ 文件日志 (button.log) ============
let _logFile = null
let _logFilePath = FileUtils.getRealMainScriptPath(true) + '/logs/button.log'

// 以覆盖模式打开日志文件
function openLogFile () {
  try {
    if (_logFile) {
      _logFile.close()
    }
  } catch (e) {}
  _logFile = open(_logFilePath, 'w')
}

function writeLog (msg) {
  try {
    if (_logFile) {
      _logFile.writeline(msg)
      _logFile.flush()
    }
  } catch (e) {}
}

function taskLog(msg) {
  LogFloaty.pushLog(msg)
  writeLog(msg)
  debugInfo(msg)
}

// ============ 工具函数 ============

function killApps () {
  try {
    killProcessUtil.killMultiple([
      { pkg: config.package_name || 'com.eg.android.AlipayGphone', name: '支付宝' }
    ], function(name, success) {
      taskLog(name + ' → ' + (success ? '✓ 已杀掉' : '✗ 失败'))
    })
  } catch (e) {
    taskLog('kill进程异常: ' + e)
  }
}

// ============ 关闭弹窗（来自森林集市checkDialogAndClose） ============

function checkDialogAndClose () {
  // 不写入日志文件
  taskLog('检查是否存在关闭弹窗按钮')
  let targetCloseBtn = selector().filter(node => {
    if (!node || !node.bounds()) {
      return false
    }
    let bd = node.bounds()
    let rate = bd.width() / bd.height()
    let centerX = bd.centerX()
    let centerY = bd.centerY()
    return rate >= 0.9 && rate <= 1.1 && Math.abs(centerX - config.device_width / 2) < 10 && centerY > config.device_height / 2
  }).findOne(1000)
  if (targetCloseBtn) {
    let bd = targetCloseBtn.bounds()
    let msg = '找到关闭弹窗按钮, 位置: (' + bd.centerX() + ',' + bd.centerY() + ') bounds=(' + bd.left + ',' + bd.top + ',' + bd.right + ',' + bd.bottom + ')'
    taskLog(msg)
    automator.clickCenter(targetCloseBtn)
    sleep(1000)
  } else {
    taskLog('未找到关闭弹窗按钮')
  }
}

// ============ 切入支付宝（调用公共函数库 SwitchToApp） ============

let SwitchToApp = require('../lib/SwitchToApp.js')(runtime, global)

// ============ 悬浮窗 ============

let FloatyButtonSimple = require('../lib/FloatyButtonSimple.js')

// 悬浮窗移到屏幕左侧边缘，只露一点边缘方便重新点击
function moveFloatyToEdge () {
  ui.post(() => {
    floatyBtnInstance.window.setPosition(-90, config.device_height * 0.65)
  })
}

let btns = [
  {
    id: 'testControl',
    text: '测试控件',
    onClick: function () {
      // 先移走悬浮窗，避免遮挡
      moveFloatyToEdge()

      // 重新打开日志文件，覆盖旧内容
      openLogFile()

      taskLog('====== 测试控件 开始 ======')
      taskLog('设备分辨率: ' + config.device_width + 'x' + config.device_height)
      taskLog('日志文件: ' + _logFilePath)

      // 使用公共函数库 WidgetInspector 的检测方法（仅可见区域）
      let opts = { onLog: taskLog }
      WidgetInspector.detectByWidgetVisible(opts)
      WidgetInspector.detectAllNodesVisible(opts)
      WidgetInspector.detectByOcr(opts)

      taskLog('====== 测试控件 结束 ======')
    }
  },

  {
    id: 'relationTree',
    text: '关系树',
    onClick: function () {
      // 先移走悬浮窗，避免遮挡
      moveFloatyToEdge()

      // 重新打开日志文件，覆盖旧内容
      openLogFile()

      taskLog('====== 关系树 开始 ======')
      taskLog('设备分辨率: ' + config.device_width + 'x' + config.device_height)
      WidgetInspector.detectRelationTree({ onLog: taskLog })
      taskLog('====== 关系树 结束 ======')
    }
  },

  {
    id: 'closeDialog',
    text: '关闭弹窗',
    onClick: function () {
      moveFloatyToEdge()
      checkDialogAndClose()
    }
  },

  {
    id: 'getPageInfo',
    text: '页面信息',
    onClick: function () {
      moveFloatyToEdge()

      openLogFile()

      try {
        let currentPkg = currentPackage()
        let currentAct = currentActivity()
        let msg = '当前包名: ' + currentPkg + '，当前Activity: ' + currentAct
        taskLog(msg)
      } catch (e) {
        let msg = '获取当前页面信息失败: ' + e
        taskLog(msg)
      }
    }
  },

  {
    id: 'switchAlipay',
    text: '切入支付宝',
    onClick: function () {
      moveFloatyToEdge()

      openLogFile()

      SwitchToApp.switchToApp({
        pkg: config.package_name || 'com.eg.android.AlipayGphone',
        cardText: '支付宝',
        onLog: taskLog
      })
    }
  }
]

let floatyBtnInstance = new FloatyButtonSimple('test-tool', btns, (btns) => {
  return `<horizontal>
    <vertical padding="1">
   ${btns.map(btn => {
    return `<vertical padding="1" id="${btn.id}_container"><button id="${btn.id}" text="${btn.text}" textSize="${btn.textSize ? btn.textSize : 12}sp" w="*" h="30" marginTop="5" marginBottom="5" /></vertical>`
  }).join('\n')
    }</vertical>
  </horizontal>`
}, function () {
  exitAndClean()
})

// 音量上键退出
threads.start(function () {
  events.observeKey()
  events.on("key_down", function (keyCode, event) {
    if (keyCode === 24) {
      exitAndClean()
    }
  })
})

function exitAndClean () {
  if (_logFile) {
    try {
      _logFile.close()
    } catch (e) {}
  }
  runningQueueDispatcher.removeRunningTask()
  exit()
}

commonFunction.registerOnEngineRemoved(function () {
  runningQueueDispatcher.removeRunningTask()
  if (_logFile) {
    try {
      _logFile.close()
    } catch (e) {}
  }
})
