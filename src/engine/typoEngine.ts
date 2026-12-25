/**
 * Compact Typo & Slip-of-the-pen Engine for realistic handwriting simulation.
 * Static homophone and visual-shape dictionaries are stored as packed space-delimited
 * pairs ("key:variants") and unpacked once into O(1) lookup tables.
 */

function unpackDict(packed: string): Record<string, string[]> {
  const dict: Record<string, string[]> = {};
  for (const entry of packed.trim().split(/\s+/)) {
    const colon = entry.indexOf(':');
    if (colon <= 0) continue;
    dict[entry.slice(0, colon)] = Array.from(entry.slice(colon + 1));
  }
  return dict;
}

// High-frequency Chinese homophones, shape-confusable characters, and common slips
export const HIGH_FREQUENCY_TYPOS: Record<string, string[]> = unpackDict(`
的:得地 地:的得 得:的地 在:再 再:在 像:相向象 象:像相 做:作坐 作:做坐 进:近尽 近:进尽 已:己以 己:已巳 以:已予
即:既及 既:即记 需:须 须:需 决:绝觉 绝:决 和:合何 合:和盒荷 与:予于 于:余予 被:备破 把:拔八 从:重聪 向:相像 对:队兑
给:吉结 使:事始 由:油邮游 为:唯位 并:冰屏 而:儿耳 且:切丘 或:获惑 者:这着 着:这着 过:果国 了:子辽
大:太犬 学:雪薛 物:勿务 理:里礼 实:十石识 验:研检宴 报:保抱 告:各搞吉 数:术树属 据:具俱居 结:节接洁 论:轮伦沦
科:棵颗渴 严:研炎言 谨:紧金锦 光:广关 电:田甸点 效:校肖笑 应:映硬英鹰 常:尝长昌 长:常尝 测:侧策册 定:订顶鼎
记:纪计寄 录:路绿陆 认:任忍刃 真:针珍贞 观:关官冠 察:查茶 现:见线限 计:记纪寄 算:胜栓 能:熊 量:亮凉粮 吸:西析希
收:受手 表:标彪 面:免勉 方:放防房 程:成城承 成:城程诚 良:粮量粱 好:号毫 符:付附复 预:余遇予 期:其齐奇 误:无务屋
差:茶插岔 相:向像 影:景迎 响:想享 问:文闻吻 题:提蹄 提:题啼 答:达搭 案:安暗 分:份芬纷 析:西吸希 原:源圆园 源:原园
则:择泽 规:归龟 律:虑率滤 质:治制志 考:老烤 法:发罚 式:试市是 试:式适事 段:断短 落:洛络 度:渡肚 渡:度 总:从综
基:极及机 本:体木 平:瓶凭苹 均:军君 统:通桶 设:社涉 备:被倍 准:准拙 确:却雀 率:虑绿 重:众仲 要:药耀 精:经睛
密:秘蜜 显:现险 著:主助 标:表飙 检:简减 讨:套逃 书:输舒 尊:遵樽 遵:尊樽 敬:静净镜 老:考 师:失施 您:你 写:卸屑
下:吓夏 份:分 深:身生 刻:克客 反:返犯 省:醒胜 关:官观 纪:记计 态:太泰 状:壮撞 松:送公 懈:解谢 行:型形 道:到倒
歉:谦欠 诚:成城 肯:恳 改:盖丐 正:证政 今:斤金 后:厚候 按:安暗 安:按 时:石十 上:尚 课:颗科 听:厅亭 讲:奖匠 独:毒读
立:力历 思:司私斯 想:响享 保:宝报 证:正政郑 最:醉罪 神:什沈 投:偷头 入:人八 请:晴情 同:童铜 监:坚尖 督:毒独
接:节结 来:赖 盛:胜剩 夏:吓下 微:威巍 风:丰封 阳:洋扬 斑:班搬 驳:伯泊博 梧:无吾 桐:同铜 树:术数 叶:业夜 青:清轻
石:实十 板:版办 路:录绿 蝉:缠 鸣:明名 枝:知支 头:投偷 喧:宣轩 嚣:销宵 空:恐孔 气:汽器 弥:迷谜 漫:慢满 草:吵炒
清:青晴 香:相箱 忆:易意 宁:咛凝 静:净敬 外:歪 婆:坡颇 摇:遥谣 扇:善陕 院:原愿 竹:逐烛 椅:以己 述:树数 去:趣
传:船川 说:缩硕 铃:零灵 屋:务误 檐:沿言 叮:丁盯 咚:东冬 阴:音因 似:是四事 箭:见建 白:百柏 闹:脑恼 街:皆阶
偶:藕欧 尔:耳二 吹:锤垂 温:文稳 热:惹 起:气器 柔:游由 夕:西析 展:斩 信:心辛 佳:家嘉 窗:创闯 飘:漂票 拂:伏福
城:成程 市:是事 日:目月 熔:融荣 金:今斤 傍:榜旁 晚:玩挽 昔:西细 林:邻临 间:简尖 小:少 景:井警 故:顾雇 事:是市
散:伞三 珍:真针 情:晴勤 谊:意义 润:闰 如:儒濡 初:出粗 愿:原怨 万:完玩 顺:瞬 遂:随碎 淡:旦弹 欢:换环 喜:希洗
盼:判盼 聚:巨具 酒:九久 言:严炎
`);

// Visual shape confusion rules (常见形近字混淆对)
export const VISUAL_CONFUSIONS: Record<string, string[]> = unpackDict(`
日:目月白 目:日且 己:已巳 已:己巳 巳:已己 土:士 士:土 未:末 末:未 拔:拨 拨:拔 拆:折 折:拆
辨:辩瓣 辩:辨瓣 瓣:辩辨 狠:狼 狼:狠 盲:育 育:盲 候:侯 侯:候 渴:喝 喝:渴 弛:驰 驰:弛
陡:徒 徒:陡 崇:祟 祟:崇 沧:仓 仓:沧
`);

// Visual shape confusion rules for Latin letters and digits
export const LATIN_CONFUSIONS: Record<string, string[]> = unpackDict(`
a:oeu b:dph c:eoa d:bpt e:cao f:tl g:qyp h:nbk i:ljt j:igy k:hx l:it1 m:nw n:mur o:ace0 p:qbg q:pg r:nv s:zc t:lfi u:vnw v:uw w:vmu x:kz y:vjg z:s2
A:HO4 B:DPR8 C:GO D:BOP E:FB F:EPT G:CO6 H:NAM I:LT1 J:IU K:XRH L:IE M:NW N:MHU O:QD0 P:BRD Q:OG R:PBK S:Z5 T:IF7 U:VO V:UW W:VM X:KY Y:VT Z:S2
0:86O 1:7lI 2:3Z 3:85 4:9A 5:6S 6:05G 7:1T 8:30B 9:48g
`);

const GENERIC_SLIPS = ['之', '已', '末', '目', '各', '同', '于', '也', '自', '反', '入', '士'];
const GENERIC_LATIN_LOWER = ['e', 'a', 'o', 'n', 't', 's'];
const GENERIC_LATIN_UPPER = ['A', 'E', 'O', 'T', 'N', 'S'];
const GENERIC_DIGITS = ['0', '1', '2', '3', '5', '8'];

function pickDifferent(candidates: readonly string[] | undefined, char: string, randomFn: () => number): string | null {
  if (!candidates || candidates.length === 0) return null;
  const valid = candidates.filter((c) => c !== char);
  return valid.length > 0 ? valid[Math.floor(randomFn() * valid.length)] : null;
}

/**
 * Returns a plausible slip / typo character for a given Chinese character, Latin letter or digit.
 * Guarantees that the returned typo is different from char.
 */
export function getTypoForChar(char: string, randomFn: () => number = Math.random): string | null {
  const mapped =
    pickDifferent(HIGH_FREQUENCY_TYPOS[char], char, randomFn) ??
    pickDifferent(VISUAL_CONFUSIONS[char], char, randomFn) ??
    pickDifferent(LATIN_CONFUSIONS[char], char, randomFn);
  if (mapped) return mapped;

  const code = char.charCodeAt(0);
  if (code >= 0x4e00 && code <= 0x9fa5) return pickDifferent(GENERIC_SLIPS, char, randomFn);
  if (code >= 97 && code <= 122) return pickDifferent(GENERIC_LATIN_LOWER, char, randomFn);
  if (code >= 65 && code <= 90) return pickDifferent(GENERIC_LATIN_UPPER, char, randomFn);
  if (code >= 48 && code <= 57) return pickDifferent(GENERIC_DIGITS, char, randomFn);
  return null;
}

export function hasTypoVariant(char: string): boolean {
  const code = char.charCodeAt(0);
  return (
    (HIGH_FREQUENCY_TYPOS[char]?.length ?? 0) > 0 ||
    (VISUAL_CONFUSIONS[char]?.length ?? 0) > 0 ||
    (LATIN_CONFUSIONS[char]?.length ?? 0) > 0 ||
    (code >= 0x4e00 && code <= 0x9fa5) ||
    (code >= 97 && code <= 122) ||
    (code >= 65 && code <= 90) ||
    (code >= 48 && code <= 57)
  );
}
