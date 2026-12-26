# 01　产品边界与调研依据

桌面端实现与测试见[桌面应用](07-desktop.md)，获取与构建方式见[使用说明](../desktop/README.md)和[构建说明](../BUILD.md)。

**产品定位**　Any2Cursor 面向 Windows 和 macOS。借用 Wallpaper Engine 的产品分工，平台提供统一的运行环境，创作者交付不同的作品。这里借鉴的是用户提出的分工，不推断 Wallpaper Engine 的内部实现。

## 对齐过的范围

- 创作者提供 3D 模型、动画和「事件 → 动画」配置，选择绑定、跟随或固定位置。复杂互动由作者设置触发条件、响应和恢复。
- 引擎提供输入、事件判定、位置计算、动画调度、桌面叠层与作品加载。创作者无需写程序、制作平台插件、配置骨骼语义表。
- 普通用户选用完整作品，可以暂停、切换和退出。猫咪、球形光标都只是实例。
- 可视化规则与可选的只读判断脚本都属于作品。模型自带动画。宿主控制资源、输入、播放和窗口，不向作品开放任意系统调用。

**设计取舍**　一个作品采用内嵌动画的 GLB 与一份 JSON。三种位置模式由引擎实现。只要求待机片段。事件阈值、单次播放策略和文件配额采用可复验的初值。可视化编辑器用于验证这些选择。


## 为什么选这个边界

| 调研对象 | 观察 | 设计影响 |
|---|---|---|
| [oneko.js](https://github.com/adryd325/oneko.js/blob/main/oneko.js) | 用位置差、方向和空闲时间驱动网页角色，精灵忽略鼠标输入 | 把位置与动画分开。桌面穿透还要在窗口层验证 |
| [BongoCat](https://github.com/ayangweb/BongoCat/blob/master/README.md) | 输入触发动作，可更换 Live2D 模型 | 平台读取鼠标。作者使用预设或组合条件，并选择动画 |
| [VPet](https://github.com/LorisYounger/VPet/blob/main/README.md) | 运行库、模组工具和素材授权分开 | 编辑器和播放器必须读取同一份作品。分享前应确认素材权利 |
| [glTF 2.0](https://github.com/KhronosGroup/glTF/blob/main/specification/2.0/Specification.adoc) | 文件可包含网格、蒙皮、材质和多条动画。通道指向本文件的节点。播放时机和循环策略未规定 | 使用单个 GLB 避免重新匹配骨架。配置只引用片段，平台定义事件和播放时机 |
| [Blender glTF 导出器](https://github.com/KhronosGroup/glTF-Blender-IO) 和 [Khronos 校验器](https://github.com/KhronosGroup/glTF-Validator) | 已有 DCC 导出路径与结构检查工具 | 创作者可用已有工具。编辑器读取、预览、导出配置，不自建建模工具 |
| [Godot 重定向说明](https://github.com/godotengine/godot-docs/blob/master/tutorials/assets_pipeline/retargeting_3d_skeletons.rst) 和 [VRMA](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm_animation-1.0/README.md) | 跨模型必须处理静止姿态、层级和骨骼含义，VRMA 有人形约定 | 无需创作者为角色转换骨架，也不接受独立骨骼动作文件 |

## 用外部模型检验格式

在离线浏览器页面分别载入 Khronos 的 [Fox](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Fox) 和 [CesiumMan](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CesiumMan)。前者读出 Survey、Walk、Run，左键绑定 Run 后实际播放。后者仅有一个未命名片段。强制动画命名会排除可正常播放的文件。因此提供序号引用，编辑器显示「片段 1」，配置写 @0。两个文件仅作测试，未随包分发。

## 桌面适配选择

预览已使用 [Three.js GLTFLoader](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/loaders/GLTFLoader.js)。桌面宿主可以复用独立引擎，并评估 Electron 的开发成本与常驻资源占用。其[透明窗口](https://github.com/electron/electron/blob/main/docs/tutorial/custom-window-styles.md)不会自动穿透，须先启用 [setIgnoreMouseEvents](https://github.com/electron/electron/blob/main/docs/api/browser-window.md)，并按 [screen 文档](https://github.com/electron/electron/blob/main/docs/api/screen.md)处理 DIP。若常驻开销超标，通过 Surface 接口替换窗口实现，不要求作品重新制作。

| 平台 | 位置和事件候选 | 透明窗口与风险 |
|---|---|---|
| Windows | [GetCursorPos](https://github.com/MicrosoftDocs/sdk-api/blob/docs/sdk-api-src/content/winuser/nf-winuser-getcursorpos.md) 读热点，[Raw Input](https://github.com/MicrosoftDocs/win32/blob/docs/desktop-src/inputdev/about-raw-input.md) 只注册鼠标 | [分层窗口](https://github.com/MicrosoftDocs/win32/blob/docs/desktop-src/winmsg/window-features.md)穿透与 [PMv2](https://github.com/MicrosoftDocs/win32/blob/docs/desktop-src/hidpi/high-dpi-desktop-application-development-on-windows.md) 多屏缩放须验证 |
| macOS | [NSEvent](https://github.com/phracker/MacOSX-SDKs/blob/master/MacOSX11.3.sdk/System/Library/Frameworks/AppKit.framework/Versions/C/Headers/NSEvent.h) 全局观察其他应用，局部观察本应用，注意嵌套事件循环与权限 | [NSWindow](https://github.com/phracker/MacOSX-SDKs/blob/master/MacOSX11.3.sdk/System/Library/Frameworks/AppKit.framework/Versions/C/Headers/NSWindow.h) 忽略鼠标，测试 Spaces、全屏和焦点。SDK 镜像信息须在当前 Xcode 复核 |

光标样式由宿主处理。Windows [标准槽替换](https://github.com/MicrosoftDocs/sdk-api/blob/docs/sdk-api-src/content/winuser/nf-winuser-setsystemcursor.md)覆盖有限，macOS [后台隐藏已有失败案例](https://github.com/rvaiya/warpd#limitationsbugs)，应用自身绘制的指针也可能无法替换。自定义全局样式需两端单独验证，不能把第二个图案叠在系统箭头上。这个限制不影响作品格式和动画验证。


## 输入事件的歧义

创作者最容易碰到的歧义是同一动作产生多条输入。双击会产生两组按下和松开，拖动也从按下开始。平台只接收各键的边沿、位置变化和滚动增量。一次手势由同一份播放器代码判断，避免原生双击通知和播放器重复触发。作者为预设选择片段即可，也可以通过独立规则定义新的判定。

| 来源 | 可读取的信息 | 对适配器的要求 |
|---|---|---|
| [Windows RAWMOUSE](https://github.com/MicrosoftDocs/sdk-api/blob/docs/sdk-api-src/content/winuser/ns-winuser-rawmouse.md) | 左、右、中键分别有按下和松开标志，垂直与水平滚动分开，滚轮增量要按有符号短整数解释 | 读取每个边沿。垂直滚轮向前为正，常规设置下转换为负的 wheelY。纯横向用 0。用系统实际热点计算位移，避免直接累加设备计数 |
| [macOS NSEvent 头文件](https://github.com/phracker/MacOSX-SDKs/blob/master/MacOSX11.3.sdk/System/Library/Frameworks/AppKit.framework/Versions/C/Headers/NSEvent.h) | 拖动有独立事件类型，其他按键有 buttonNumber。滚动可携带高精度、惯性和自然滚动设置 | 拖动中的位置也交给 motion。核对其他键的编号，只映射中键。按系统滚动语义转换 scrollingDeltaY，不重复反转用户偏好 |
| [Pointer Events](https://www.w3.org/TR/pointerevents3/#chorded-button-interactions) | 多键组合时 pointerdown 和 pointerup 只覆盖第一键按下与最后一键松开 | 预览区比较 buttons 位掩码，按下时捕获指针，松开后释放。浏览器取消输入时清理未完成的手势 |

双击 300 ms、长按 500 ms、拖动 6 DIP 是作品预览的建议初值。它们不会改变其他应用的系统设置。桌面试验还应对比 [Windows 的双击间隔](https://github.com/MicrosoftDocs/sdk-api/blob/docs/sdk-api-src/content/winuser/nf-winuser-getdoubleclicktime.md) 和 macOS 的 doubleClickInterval，实测按键互换、自然滚动、触控板惯性及屏幕缩放差异后再决定是否采用系统偏好。上述平台资料仅支持方案选择，缺少两端实机结果。

## 自定义条件与动画的边界

| 资料 | 观察 | 设计决定 |
|---|---|---|
| [Unity Input System 的交互与超时](https://github.com/Unity-Technologies/InputSystem/blob/develop/Packages/com.unity.inputsystem/Documentation~/introduction-interactions.md) 和 [内置交互](https://github.com/Unity-Technologies/InputSystem/blob/develop/Packages/com.unity.inputsystem/Documentation~/built-in-interactions.md) | 同一输入可以解释为多种操作，顺序会影响结果。按住和多击各有时间参数，编辑器可以显示计时进度 | 将预设和自定义条件送入同一个调度器。显示实时计数与等待时长，明确先后顺序 |
| [Godot AnimationTree](https://github.com/godotengine/godot-docs/blob/master/tutorials/animation/animation_tree.rst) | 状态之间可依据布尔条件或表达式转移，动画播放与当前状态有关 | 作者选择作品状态、判断和响应。播放器自己管理循环与单次播放，状态名和片段名彼此独立 |
| [XState 条件组合源码](https://github.com/statelyai/xstate/blob/main/packages/core/src/guards.ts) | 可以对多个判断做与、或、非组合 | 让组合可递归，编辑器和运行时都读取同一棵条件树。额外定义持续、计数、顺序与轨迹 |
| [Khronos glTF 交互扩展文档](https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_interactivity/Specification.adoc) | 标准资料已有资源内行为图、流和数据端口，语义比单纯播放片段广得多 | 桌面输入需要时间、显示器、指针和模型位置。用独立清单声明这些语义，方便只调整交互。编辑器不执行嵌入 GLB 的行为图 |
| [Acorn](https://github.com/acornjs/acorn/blob/master/acorn/README.md) | 解析 JavaScript，产生可检查的语法树 | 仅接受纯布尔表达式和有限局部常量。执行由自有解释器完成，禁用宿主访问 |

这些资料支持选择表达方式。720°、2400 ms、默认优先级与资源额度均是本项目明确给出的默认值，与上述产品的参数无关。参考站点的连接再次被云网络拒绝，未据此推断其源码或手势算法。
