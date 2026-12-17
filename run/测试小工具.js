/*
 * @Description: 测试小工具 - 悬浮窗工具
 * 按钮：测试控件、关系树、上滑、下滑、页面信息、切入支付宝
 * 测试控件：调用 lib/WidgetInspector.js 的检测方法（仅可见区域）
 * 关系树：输出当前页面控件关系树（按方法分类）到 tree.log
 * 上滑：执行一次 gestureUp
 * 下滑：执行一次 gestureDown
 * 切入支付宝：recents()点卡片，失败则 launchPackage fallback
 * 日志文件：button.log（关系树写入 tree.log）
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

// ============ 文件日志 (button.log / 关系树 tree.log) ============
let _logFile = null
let _logFilePath = FileUtils.getRealMainScriptPath(true) + '/logs/button.log'
let _treeLogPath = FileUtils.getRealMainScriptPath(true) + '/logs/tree.log'

// 以覆盖模式打开日志文件
function openLogFile (filePath) {
  try {
    if (_logFile) {
      _logFile.close()
    }
  } catch (e) {}
  _logFile = open(filePath || _logFilePath, 'w')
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

// ============ 切入支付宝（调用公共函数库 SwitchToApp） ============

let SwitchToApp = require('../lib/SwitchToApp.js')(runtime, global)

// ============ 悬浮窗 ============

let FloatyButtonSimple = require('../lib/FloatyButtonSimple.js')

// 悬浮窗移到屏幕左侧边缘，只露一点边缘方便重新点击
function moveFloatyToEdge () {
  ui.post(() => {
    floatyBtnInstance.window.setPosition(-90, config.device_height * 0.45)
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

      // 重新打开日志文件，覆盖旧内容（关系树写入 tree.log）
      openLogFile(_treeLogPath)

      taskLog('====== 关系树 开始 ======')
      taskLog('设备分辨率: ' + config.device_width + 'x' + config.device_height)
      WidgetInspector.detectRelationTree({ onLog: taskLog })
      taskLog('====== 关系树 结束 ======')
    }
  },

  {
    id: 'gestureUp',
    text: '上滑',
    onClick: function () {
      moveFloatyToEdge()
      let h = config.device_height
      let upStart = (0.30 + Math.random() * 0.10) * h
      let upDist = (0.20 + Math.random() * 0.10) * h
      let upDuration = 100 + Math.random() * 300
      automator.gestureUp(Math.round(upStart), Math.round(upStart + upDist), upDuration)
    }
  },

  {
    id: 'gestureDown',
    text: '下滑',
    onClick: function () {
      moveFloatyToEdge()
      let h = config.device_height
      let startY = h * (0.65 + Math.random() * 0.10)
      let endY = startY - h * (0.15 + Math.random() * 0.10)
      let duration = 100 + Math.random() * 300
      automator.gestureDown(Math.round(startY), Math.round(endY), duration)
      sleep(2000)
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

// 启动后按钮悬浮窗初始位置往上移动20%，避免靠近底部无法点击
ui.run(function () {
  floatyBtnInstance.window.setPosition(config.device_width * 0.1, config.device_height * 0.3)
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
