# 03　作品文件与预设事件

创作者在同一目录下维护两个文件。模型和它的动画一同导出。事件只引用此模型的片段。宿主不规定角色种类、骨骼名称或动画必须长什么样。

```text
MyWork/
  model.glb
  manifest.json
```

桌面发布时将这两个文件直接放入 ZIP 根目录，文件名区分大小写。作品 ZIP 最大 33 MiB，使用存储或 Deflate 压缩，不加密，不包含路径、隐藏文件、链接或其他资源。控制面板和桌面编辑器均可直接加载该 ZIP。[拆包发布与加载](08-distribution.md)提供命令行和界面两种打包方法。

## 最小可用作品

假设模型有一段名为 Float 的动画，下面的配置让模型始终跟随热点同步移动并循环播放 Float。其余事件留空即可。

```json
{
  "title": "漂浮",
  "model": "model.glb",
  "position": { "mode": "attach" },
  "events": { "idle": "Float" }
}
```

## 按下即响应的作品

```json
{
  "title": "味噌",
  "model": "model.glb",
  "position": { "mode": "follow", "speed": 520, "distance": 84 },
  "events": {
    "idle": "breathe",
    "move": "trot",
    "stop": "brake",
    "leftDown": "swat",
    "rightDown": "tilt",
    "wheel": "shake",
    "inactive": "nap",
    "wake": "stretch"
  }
}
```

[味噌](../examples/miso/manifest.json) 在左键刚按下时抬爪。如果希望单击、双击和拖动各播不同动画，可以参考 [胡椒](../examples/pepper/manifest.json)。它在固定位置播放以下映射。

```json
{
  "title": "胡椒",
  "model": "model.glb",
  "position": {
    "mode": "fixed",
    "x": 0.5,
    "y": 0.5
  },
  "events": {
    "idle": "breathe",
    "inactive": "nap",
    "wake": "stretch",
    "rightUp": "shake",
    "middleDown": "swat",
    "fastOrbit": "dizzy",
    "leftClick": "tilt",
    "leftDoubleClick": "swat",
    "leftLongPress": "stretch",
    "dragStart": "brake",
    "drag": "trot",
    "dragEnd": "shake",
    "wheelUp": "stretch",
    "wheelDown": "brake"
  },
  "recognition": {
    "orbit": {
      "degrees": 720,
      "withinMs": 2400,
      "minRadius": 0.5,
      "maxRadius": 2,
      "unit": "radius",
      "direction": "either"
    }
  },
  "initialState": "平静",
  "rules": [
    {
      "id": "靠近轻拍",
      "when": {
        "all": [
          {
            "event": "leftDown"
          },
          {
            "metric": "distance",
            "op": "<=",
            "value": 50
          }
        ]
      },
      "clip": "swat",
      "priority": 60,
      "cooldownMs": 500
    },
    {
      "id": "三次中键",
      "when": {
        "count": {
          "times": 3,
          "withinMs": 1500,
          "when": {
            "event": "middleDown"
          }
        }
      },
      "clip": "stretch",
      "setState": "兴奋",
      "priority": 65
    },
    {
      "id": "平静下来",
      "when": {
        "all": [
          {
            "state": "兴奋"
          },
          {
            "metric": "stateMs",
            "op": ">=",
            "value": 3000
          }
        ]
      },
      "setState": "平静",
      "clip": "tilt",
      "priority": 45
    }
  ]
}
```

胡椒还配置了靠近按下、三次中键与恢复平静三条规则。每条规则由条件和响应组成，动画与状态可独立设置。详细语法见[自定义规则](06-rules.md)。

机器校验入口是 [manifest.schema.json](../spec/manifest.schema.json)，通过后还要检查片段是否真实存在。

## 创作者流程

1. 在 Blender 等工具中将模型、贴图和动画导出为单文件 GLB 2.0。建议每段动画取一个唯一的名字，用原地动作，烘焙依赖 DCC 控制器的运动。动画随模型交付，单独的 FBX、BVH 或其他模型的片段需先在创作工具中整理到同一个 GLB。
2. 在编辑器点击「导入作品」。新作品只选 GLB。打开已有作品时，同时选择 GLB 和 JSON。桌面应用可直接选作品 ZIP，独立的浏览器演示页需要先解压。导入界面允许原模型使用任意文件名，标准输出统一为 model.glb。
3. 为待机选择一个片段，按需映射其余事件。每行可试播。切到预览区实际触发。选择位置模式，再决定是否使用其他光标样式。桌面编辑器点「应用到桌面」，再在控制面板点「导出作品」生成 ZIP。独立网页里导出配置，再把当前模型保存到同一目录。
4. 重新导入作品包或两个文件确认效果。分享前核对模型、纹理与动画的授权。示例无外部资源依赖，真实创作时不要将未授权素材打包分发。

## 清单契约

使用 UTF-8 JSON，最大 64 KiB。字段名大小写敏感，禁止未知字段和同一对象内重复的键。新建与导出都使用同一份清单，不需要填写发布标记。导入带旧标记的作品时，编辑器把原有判定值写入配置，保留之前的互动效果。若校验不通过，编辑器会指出字段路径，例如 /rules/0/when/script。

| 字段 | 要求 | 含义 |
|---|---|---|
| title | 必填 | 作品名，1–96 个字符 |
| model | 必填 | 固定为 model.glb，禁止路径和 URL |
| position | 必填 | 绑定、跟随或固定，见下表 |
| events | 必填 | 预设绑定，只有 idle 必填 |
| clipLabels | 可选 | 片段标识到界面显示名的映射，最多 64 项。显示名 1–64 个字符，键必须对应模型中的真实片段 |
| recognition | 可选 | 作品共享的手势和时间阈值 |
| initialState | 可选 | 作品进入时的状态，省略时为“默认” |
| rules | 可选 | 由作者命名的规则，按顺序排列 |
| cursor | 可选 | 宿主提供的光标样式标识 |

作品名和片段名均为 1–96 个 Unicode 字符，规则名和状态名为 1–64 个。不能全为空白，不能含 ASCII 控制字符。

例如 `"clipLabels": {"run": "跑步", "trip": "摔倒"}` 只改变界面里的名称。事件仍用 `run`、`trip` 引用原动画。省略时使用原名或自动片段编号。面向较早且严格拒绝未知字段的宿主发布时，省略这个可选字段。

### 21 个预设事件

下表列出默认判定。作品可以在「识别设置与初始状态」修改时间、位移和环绕参数。独立规则使用自己的计时、计数、顺序或环绕条件，不会改动其他作品。

[快速环绕设计](05-fast-orbit.md) 包含最小配置和识别规则。

选用需要的事件，其他键直接省略。要即时反馈就绑定按下。需要识别单击、双击时，建议只配置手势，避免在判定前已经播出按下动画。拖动仅描述左键按住并移动，不要求操作系统真的在拖放文件。

| 分组 | 键 | 触发条件 | 播放方式 |
|---|---|---|---|
| 状态 | idle | 待机 | 循环，唯一必填项 |
| 状态 | move | 指针移动 | 循环，未配用待机 |
| 状态 | stop | 停止移动 120 ms | 单次 |
| 状态 | inactive | 连续 6.5 秒无操作 | 循环，未配用待机 |
| 状态 | wake | 长时间静止后第一次操作 | 单次 |
| 按键 | leftDown | 左键按下 | 单次 |
| 按键 | leftUp | 左键松开 | 单次，手势结算优先 |
| 按键 | rightDown | 右键按下 | 单次 |
| 按键 | rightUp | 右键松开 | 单次 |
| 按键 | middleDown | 中键按下 | 单次 |
| 按键 | middleUp | 中键松开 | 单次 |
| 手势 | fastOrbit | 无按键，2.4 秒内绕模型净转 720° | 单次，绑定模式下不触发 |
| 手势 | leftClick | 左键短按松开 | 单次，配置双击时延后确认 |
| 手势 | leftDoubleClick | 近处两次短按松开间隔小于 300 ms | 单次，替代两次单击 |
| 手势 | leftLongPress | 左键原地按住 500 ms | 单次，松开不再单击 |
| 手势 | dragStart | 按住左键，距按下点达到 6 DIP | 单次 |
| 手势 | drag | 已开始拖动且左键未松开 | 循环，未配则沿用移动或待机 |
| 手势 | dragEnd | 拖动中松开左键 | 单次，未配时尝试 leftUp |
| 滚轮 | wheel | 通用滚动，包括横向 | 单次 |
| 滚轮 | wheelUp | 向上滚动 | 单次，未配用 wheel |
| 滚轮 | wheelDown | 向下滚动 | 单次，未配用 wheel |

每次滚动只选一个动画。重复命中同一滚动事件默认至少间隔 150 ms。触发时间、冲突和取消规则见 [动画调度](02-architecture.md#动画调度)。只需选择动画即可使用默认值。需要额外条件或优先级时，使用自定义规则。

### 动画片段与位置

绑定由事件决定播放方式，允许多个事件指向同一片段。片段名按原字符串精确匹配，不翻译、不改大小写。若 GLB 中没有名字、名字重复、不符合上述长度或字符要求、或以 @ 开头，则用 @ 加 animations 数组零基索引，如 @0。重名的每段都使用索引。重新导出改变了片段顺序时，必须复查这些引用。引擎不会用其他同名或近似片段猜测替代。

| position.mode | 额外字段 | 规则 |
|---|---|---|
| attach 绑定 | 无 | 模型锚点与指针热点重合，不修改点击位置 |
| follow 跟随 | speed 整数 60–2400 DIP/s，distance 整数 0–240 DIP，可选 clearance | 每步沿当前位置到热点前进 min(speed × dt, max(0, 距离 − 实际停距))。dt 为秒，单步最多 50 ms。进入距离内停止，不主动后退。单次动作可用 `holdPosition` 暂停位移，见[规则字段](06-rules.md) |
| fixed 固定 | x、y 各在 0 到 1 之间 | 左上角为原点，应用到当前宿主指定的屏幕或预览区。0.5、0.5 为居中 |

省略 `position.clearance` 时，实际停距等于 `distance`。要让大角色离指针远一点，可在跟随设置中增加 `"clearance": {"ratio": 0.54, "margin": 6}`。两项必须齐全。`ratio` 为 0–0.8，`margin` 为 0–32 的整数，单位 DIP。设静止参考框边长为 S，实际停距取 `max(distance, ceil(S × ratio + margin))`。琴音努努的 `distance` 为 62，尺寸 96、144、192、260 DIP 分别对应停距 62、84、110、147 DIP。手动把指针移进停距仍可点中角色。对其他作品，应结合自定义点击范围选择比例。

光标为可选字段 cursor，省略保留系统样式。用宿主白名单预设 ID，评审页提供 system、crosshair 和 amber。ID 仅为标识，不允许运行代码、传入 URL 或影响动画语义。未知样式应提示用户，预览保留原字段。桌面不能用双光标冒充换肤成功。

## 资源与错误边界

- 预览基线为单个 GLB v2，最大 32 MiB，JSON 块不超过 4 MiB。一个场景、有效网格、一个内置缓冲，至多 8 张内嵌 PNG/JPEG。禁用外部 URI、扩展和稀疏访问器。
- 最多 512 节点，每个 skin 最多 128 个关节。最多 4096 个访问器，单个 count ≤ 500000，总和 ≤ 2500000。允许普通节点动画、蒙皮动画和权重动画。1–64 段片段，每段大于 0 秒且不超过 30 秒。运动轨道必须指向该场景节点。
- 校验分为文件限额、Khronos glTF 结构校验、清单结构校验、当前模型引用检查。生产宿主还须拒绝超限纹理、超深层级、非法归档及运行时不支持的路径。评审页没有生产解码隔离。
- 出错返回 code、path 和 message。SPEC 表示无法识别旧标记，SCHEMA 表示清单，RULE 表示规则语义或脚本，RESOURCE 表示文件或引用方式，LIMIT 表示资源超限，GLTF 表示模型结构，CLIP 表示片段，INPUT、RENDER、STYLE 由桌面适配器报告。
- 预设和规则中的片段引用都在导入时验证。输入脚本只用于判断真假，无法产生路径、创建资源或直接调用宿主。遇到未知事件或未知操作时，整份候选作品保持未启用状态，继续运行当前作品。
