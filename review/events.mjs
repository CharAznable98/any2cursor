// Labels and defaults shared by the runtime and validation tests.
export const groups=[
  {id:'state',title:'状态',hint:'待机是唯一必填项。可在识别设置中调整多久算停止或空闲。',
    items:{idle:'待机',move:'移动',stop:'停止移动',inactive:'长时间静止',wake:'恢复操作'}},
  {id:'button',title:'按键',hint:'按下立即响应。若要区分单击和双击，建议只绑定相应手势。',
    items:{leftDown:'左键按下',leftUp:'左键松开',rightDown:'右键按下',rightUp:'右键松开',middleDown:'中键按下',middleUp:'中键松开'}},
  {id:'gesture',title:'手势',hint:'快速环绕无需按键。三键各自识别单击、双击与长按。拖动默认为左键。',
    items:{fastOrbit:'快速环绕',leftClick:'左键单击',leftDoubleClick:'左键双击',leftLongPress:'左键长按',dragStart:'开始拖动',drag:'拖动中',dragEnd:'结束拖动'}},
  {id:'wheel',title:'滚轮',hint:'没有绑定特定方向时回退到通用滚轮。可在识别设置中调整触发间隔。',
    items:{wheel:'通用滚轮',wheelUp:'向上滚动',wheelDown:'向下滚动'}},
  {id:'extra',title:'扩展按键',items:{rightClick:'右键单击',rightDoubleClick:'右键双击',rightLongPress:'右键长按',middleClick:'中键单击',middleDoubleClick:'中键双击',middleLongPress:'中键长按'}},
  {id:'system',title:'系统',items:{systemBusy:'系统忙碌',volumeChanged:'系统音量变化',typing:'键盘活动',animationEnd:'单次播放完成'}}
];
export const titles=Object.assign({},...groups.map(group=>group.items));
export const events=Object.keys(titles);
export const loops=new Set(['idle','move','inactive','drag','systemBusy']);
export const signals={...titles,motion:'每次移动采样',scroll:'每次滚动采样',chasing:'追赶中',freeChase:'无按键移动后追赶',
  scrolling:'持续滚动',scrollFrame:'本帧有滚动',frame:'每帧完成移动计算',gentleShake:'轻摇',strongShake:'快速摇晃',propPresent:'桌面道具已显示',propHeld:'正在拖动道具'};
export const continuous=new Set([...loops,'chasing','freeChase','scrolling','scrollFrame','propPresent','propHeld']);
export const buttons={left:'左键',right:'右键',middle:'中键'};
export const metrics={
  speed:'移动速度 · DIP/s', acceleration:'加速度 · DIP/s²', direction:'方向 · °',turnAngle:'指针转角 · °',
  distance:'模型距离 · DIP', radiusRatio:'距离 ÷ 模型半径',offsetX:'相对模型 X · DIP',offsetY:'相对模型 Y · DIP',
  chaseLag:'超出停距 · DIP',chaseTravel:'本次追赶路程 · DIP',actorSpeed:'角色速度 · DIP/s',
  x:'指针 X · DIP',y:'指针 Y · DIP',dx:'水平位移 · DIP',dy:'垂直位移 · DIP',
  velocityX:'水平速度 · DIP/s',velocityY:'垂直速度 · DIP/s',
  idleMs:'无操作时长 · ms',stillMs:'指针静止 · ms',movingMs:'连续移动 · ms',chasingMs:'连续追赶 · ms',
  leftMs:'左键按住 · ms',rightMs:'右键按住 · ms',middleMs:'中键按住 · ms',
  stateMs:'当前状态时长 · ms',orbitDegrees:'有向环绕角 · °',wheelY:'滚轮纵向增量',wheelX:'滚轮横向增量',
  volume:'系统音量 · 0–1',quietMs:'鼠标和键盘静止 · ms',timeMs:'播放时间 · ms',clipMs:'当前片段时间 · ms',
  propSpeed:'道具移动速度 · DIP/s',propDistance:'指针与道具距离 · DIP',
  beforeMoveDistance:'本帧移动前距离 · DIP',beforeMoveRadiusRatio:'本帧移动前距离与角色半径之比'
};
export const settings={
  stopAfterMs:['停止移动',120,20,5000,'ms'],inactiveAfterMs:['长时间静止',6500,100,3600000,'ms'],
  longPressMs:['长按',500,50,60000,'ms'],doubleClickMs:['双击间隔',300,50,2000,'ms'],
  dragDistance:['拖动距离',6,1,200,'DIP'],wheelGapMs:['滚轮间隔',150,0,3000,'ms'],
  chaseGapMs:['追赶步伐衔接',0,0,500,'ms']
};
export const recognitionDefaults=Object.fromEntries(Object.entries(settings).map(([k,[,value]])=>[k,value]));
export const ops=['>=','>','<=','<','==','!='];
export const defaults={initialState:'默认',priority:50,cooldownMs:0,play:'once'};
export const presetPriority={
  idle:0,move:2,inactive:3,systemBusy:3,drag:5,stop:10,wake:20,wheel:30,wheelUp:30,wheelDown:30
};
export const priorityOf=id=>presetPriority[id]??40;
