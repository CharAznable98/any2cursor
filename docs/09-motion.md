# 09　跟随、步伐和骨骼回弹

打开「编辑互动 → 动态」。先选择跟随方式，再从模型里选择要控制的节点。建议在左侧预览里试三种输入，慢移几步、迅速折返、突然停下。满意后点「应用到桌面」，再「导出作品」。设置与 GLB 一起保存在作品 ZIP 中。

想精调时可以编辑清单中的可选对象 `motion`。没有这个对象的旧作品保留原有的跟随方式和动画计时。以下都是局部示例，请合并到原来的 [manifest.json](03-packages.md) 里。字段类型和范围见 [JSON Schema](../spec/manifest.schema.json) 和 [接口声明](../spec/ports.ts)。

## 选择跟随方式

| 效果 | 操作 |
| --- | --- |
| 直线靠近，速度固定 | 选择「直线」，省略 `motion.follow` |
| 追到鼠标附近，慢慢停稳 | 选择「弹簧停靠」，使用 `target: "radius"` |
| 转弯时全身转向，停下后朝向屏幕 | 选择「沿轨迹转身」，使用 `target: "trail"` |

下面的设置适合琴音努努。担心遮住光标时，先调「最小停距」，再调响应速度。DIP 是桌面逻辑像素，在 Windows 显示缩放 100% 时，1 DIP 对应 1 个屏幕像素。

```json
{
  "position": {
    "mode": "follow",
    "speed": 600,
    "distance": 62,
    "clearance": { "ratio": 0.54, "margin": 6 }
  },
  "motion": {
    "follow": { "target": "radius", "response": 38, "damping": 0.86 }
  }
}
```

只有 `position.mode` 为 `follow` 时才使用动态位移。

- `response` 控制响应速度。指定它时，`position.speed` 是移动速度上限，单位为 DIP/s。省略它时，以 `speed / 100` 作为响应速度，距离越远越快。按住左键时用 `dragGain` 乘以响应速度，默认为 1。
- `damping` 为阻尼比。小于 1 时更有弹性，等于 1 时临界阻尼，大于 1 时回稳更慢。省略时使用一阶指数趋近。径向停靠会在进入停距时收住，鼠标移到角色上不会把它推开。
- `moveAt` 与 `lagAt` 控制什么时候算在追赶。实际速度大于每秒 0.03 个角色尺寸，或离目标位置还有 0.01 个角色尺寸以上时，默认进入追赶状态。角色尺寸指面板中的尺寸。
- 沿轨迹转身时，`leash` 是开始改变朝向前允许的小范围移动，占角色尺寸的比例，默认 0.065。`depth` 调整纵向运动的朝向换算，默认 0.62。`projection` 压缩纵向停距，默认 0.42。`offsetY` 以 DIP 调整垂直偏移，正数使角色中心上移。
- `initialYaw` 是初始朝向角，0° 朝向观看者。`turnRate` 限制转速，默认 15 弧度/秒。`turnResponse` 是响应系数，默认 18。停下 `restAfterMs` 毫秒后向屏幕转回，保留左右侧别。`restYaw` 是最终偏角，`restTolerance` 是小角度免调整范围。

## 让发辫和身体跟着动

先用 GLB 内名称唯一的节点。改过骨骼名时，一并更新清单。下面让右辫的三个关节依次放慢，让外套在转弯时侧倾。

```json
{
  "motion": {
    "springs": [
      { "nodes": ["Plait.R"], "response": 36, "damping": 0.66, "limit": 16 },
      { "nodes": ["Weave.R"], "response": 29, "damping": 0.57, "limit": 19 },
      { "nodes": ["Tip.R"], "response": 24, "damping": 0.54, "limit": 22 }
    ],
    "drivers": [
      { "nodes": ["Coat"], "source": "turn", "gain": 0.09, "rotate": [0, 0, -5.2] }
    ]
  }
}
```

1. 播放器先采样动画，混合走跑与片段过渡，叠加指定骨骼上的单次动作。
2. 按清单顺序施加 `drivers` 的姿态修正。每帧都从当前动画姿态开始，输入乘以 `gain` 后限制在 −1 到 1。至少填写一个三分量数组，按 X、Y、Z 顺序。旋转 `rotate` 使用角度，在父节点坐标中按 XYZ 施加。位移 `translate` 使用模型单位。缩放 `scale` 是相对增量，例如 0.1 表示在权重为 1 时放大 10%。
3. 用 `springs` 让节点追赶上述目标。默认只处理旋转。可用 `channels` 选择 `rotation`、`translation`、`scale`。`response` 是自然角频率，`damping` 控制余摆，`limit` 限制相对目标的旋转角度。链条太长容易穿模，可先减小根部的偏转上限。
4. 分组中的 `nodes` 只指定列出的节点。子节点仍会继承父节点变换。`clips` 可限制适用的底层动画，省略时全程生效。同一片段中的同一节点通道只能被一组弹簧控制。预览和桌面各自保存运动状态。

| `source` | 输入值 |
| --- | --- |
| `turn` | 平滑后的转向角速度，弧度/秒 |
| `speed` | 实际速度，每秒移动的角色尺寸数 |
| `acceleration`、`push`、`brake` | 平滑速度的变化率、加速分量、减速分量的绝对值 |
| `lookX`、`lookY` | 鼠标相对角色中心的偏移，除以角色尺寸，向右和向下为正 |
| `view`、`side` | 当前朝向的相反角度（弧度）、朝向侧别（朝向角 ≤ 0 时为 1，否则为 −1） |
| `wave`、`stride` | 正弦波。`frequency` 表示每秒或每个步伐周期的振荡次数，`phase` 是相移角度 |
| `constant` | 固定为 1，可修正个别片段的姿态 |

## 跑动时接上其他动作

让走和跑从同一只脚落地开始，每个片段包含完整周期。原来的 [stride 规则](06-rules.md) 已支持按移动距离切换走跑。要让脚步在暂停追赶或播放其他动作时继续计时，可以指定一条启用的走跑规则作为共享步态。

```json
{
  "motion": {
    "gait": { "rule": "追赶", "minHz": 1, "maxHz": 2, "runMinHz": 2, "runMaxHz": 3 },
    "clips": {
      "dash": {
        "blendMs": 75,
        "strideSync": { "nodes": ["Foot.L", "Foot.R"], "periodMs": 400, "untilMs": 800 }
      }
    }
  }
}
```

这个例子假设存在名为「追赶」的走跑规则，以及至少 800 毫秒的 `dash` 片段。前 800 毫秒，脚部按共享相位采样片段开头的 400 毫秒，其他节点正常播放。之后脚部也回到片段时间。省略 `untilMs` 会覆盖整段。该设置仅作用于底层片段的节点平移、旋转和缩放通道。可用 `clipOptions.bones` 支持跑动中出拳等上身动作。

| `motion.clips` 里的选项 | 用途 |
| --- | --- |
| `clock` | 省略时沿用片段时间。循环可用 `stride` 跟随步伐相位，`time` 从播放器时钟取样，`wheel` 由滚轮推动。单次底层动作使用 `step` 可在第一帧先推进一个帧间隔 |
| `wheelBase`、`wheelGain`、`wheelLimit` | 滚轮角速度的基础值、每单位增益与幅值上限。向下为正，负增益反转方向。仅影响滚轮动画，条件中的 `wheelY` 保留原始值 |
| `holdAtMs` | 按钮按住时在指定时间点停留，松开后继续。数值须小于片段时长 |
| `lockRadius`、`entryYaw` | 单次动作期间允许偏离目标的半径（DIP），以及进入动作时的偏角（度）。沿轨迹转身时可用来稳定朝向 |
| `blendMs`、`springGain` | 切入该底层片段的过渡时间，以及骨骼弹簧响应速度倍率 |

## 摇动与滚动

在规则的 `when` 中使用 `{"event":"gentleShake"}` 或 `{"event":"strongShake"}`。连续滚动时使用 `scrolling`，松开后由 `recognition.wheelGapMs` 决定保留多久。以下是摇动识别的默认参数。

```json
{
  "recognition": {
    "shake": {
      "axis": "x", "distance": 14, "strokeMs": 600, "count": 5,
      "withinMs": 1300, "fastSpeed": 1100, "cooldownMs": 3000
    }
  }
}
```

每次换向时结算上一段移动。单段距离须大于 `distance`（DIP），耗时小于 `strokeMs`。在 `withinMs` 内累计足够段数后，平均速度高于 `fastSpeed`（DIP/s）触发快速摇晃，否则触发轻摇。按住左键时不会触发。设 `axis` 为 `y` 可识别纵向动作。围着角色打转使用单独的[环绕识别](05-fast-orbit.md)。

## 调整取景

`motion.view.center` 使用 GLB 模型坐标，`size` 指定取景的模型尺寸，`tilt` 是相机俯仰角（度）。省略时使用模型自动取景。画面被裁掉时先检查中心和尺寸。桌面应用的「动态」预览包含骨骼修正，独立事件 SDK 只负责事件、位置、朝向与片段时间。
