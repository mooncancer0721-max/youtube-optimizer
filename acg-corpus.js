/**
 * YouTube 优化助手 - 二次元 / 日语热门歌曲烤肉增强语料包（UMD，融合 B站优化助手 v3.9.3 校准成果）
 *
 * 通过领域风格识别 + 精选术语词典（最长词优先）+ 源语言锚定后处理 + 双语示范句（Few-shot）
 * 改善 Gemini API 在二次元/番剧/VTuber/日语歌曲（J-POP/AniSong/Vocaloid）上的听译质量。
 * 支持用户自定义术语表，全程纯 JS 零依赖，兼容 Service Worker / 浏览器 / Node。
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) {
    try {
      Object.defineProperty(root, 'YtAcgCorpus', {
        value: api, configurable: true, writable: true, enumerable: false
      });
    } catch (_e) {
      root.YtAcgCorpus = api;
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STYLE_MODES = ['auto', 'acg', 'song', 'en', 'yue', 'nan', 'general'];

  const KANA_RE = /[\u3040-\u309f\u30a0-\u30ff]/;
  const FORMAL_KEIGO_RE = /ございます|いらっしゃ|申し上げ|いただき|お客様|恐れ入り|承知|かしこまり|よろしくお願|お願い致し/;
  const INFORMAL_JP_RE = /だ(?:よ|ね|ろ|ぜ|ぞ|な)?[！!？?。…\s]*$|じゃん|かな|んだ|の[？?]|君|あんた|あなた|お前|僕|俺|私|あたし|見てない|して|って|ちゃん|くん|だよ|だね|だろ|だろ？|無理|草|マジ|やばい|めっちゃ|すき|好き/;
  const GACHA_CUE_RE = /ガチャ|課金|引(?:い|く|け)|爆死|石|SSR|UR|SR|連|すり抜け|ピックアップ/;
  const MUSIC_CUE_RE = /歌|曲|サビ|イントロ|アウトロ|ハモリ|ペンライト|ライブ|アンコール|アカペラ|間奏|ギター|ドラム|ベース|ピアノ|楽譜|リズム|メロディ|歌詞|mv|live|cover|op|ed|ost/i;
  const MUSIC_STRONG_CUE_RE = /(?:サビ|イントロ|アウトロ|ペンライト|ハモリ|アカペラ|アンコール|間奏)/;

  const YUE_STRONG_RE = /粤语|粵語|粤语歌|粵語歌|粤语老歌|粵語老歌|广府话|广东话|廣東話|广东歌|廣東歌|cantonese|港乐|港樂|粵曲|\btvb\b|試當真|试当真|小薯茄|\bjfft\b|陳奕迅|陈奕迅|張學友|张学友|\bbeyond\b|張國榮|张国荣|林家謙|林家谦|mc張天賦|mc天赋|\bmirror\b|许冠杰|許冠傑|半斤八两|半斤八兩|谭咏麟|譚詠麟/i;
  const YUE_STRONG_CHAR_RE = /[嘅咗喺冇佢哋畀俾諗睇搵㗎啩嚟咁乜撚瞓嘥攰嬲啱嗱翳籴糴]/;
  const YUE_CHAR_RE = /[睇唔佢喺咗嘢嚟咁嘅諗瞓啲黐]/g;
  const YUE_COMPOUND_RE = /唔係|唔系|唔使|唔好|唔知|唔會|唔会|唔得|唔夠|唔够|唔該|唔该|點解|点解|點算|点算|點夠洗|点够洗|邊度|边度|幾多|几多|幾好|几好|呢度|嗰度|呢間|呢间|呢個|呢个|呢件|呢班|呢啲|咁樣|咁样|搞掂|痴線|痴线|黐線|黐线|大鑊|大镬|執笠|执笠|執咗笠|执咗笠|傾偈|倾偈|打邊爐|打边炉|尋日|寻日|琴日|聽日|听日|依家|而家|老細|老细|返工|放工|落車|落车|着衫|行街|睇戲|睇戏|吹水|濕滯|湿滞|郁啲|惡睇|恶睇|波士|撲街|扑街|收皮|世一|十卜|巴打|絲打|丝打|好正|好犀利|真係|真系|梗係|梗系|其實係|其实系|直頭係|直头系|確係|确系|係咪|系咪|有冇|得唔得|知唔知|去邊|去边|做乜|做嘢|好掛住|好挂住|錫晒你|锡晒你|走佬|食死貓|食死猫|放飛機|放飞机|炒魷魚|炒鱿鱼|蛇王|拍拖|散水餅|散水饼|出糧|出粮|還卡數|还卡数|頂唔順|顶唔顺|冇眼睇|算罷啦|算罢啦|食咗飯|食咗饭|仲未|仲有|仲係|仲系|好耐|好鬼|勁好|劲好|勁抽|劲抽|喺度hea|度hea|亂嚟|乱嚟|翳親|翳亲|走籴|走糴|最弊|開胃|屋企|細佬|细佬|冇得頂|冇得顶|多謝晒|多谢晒|帶遮|带遮|屈[機机]|乜嘢|冇[問问]題|黑人憎/;
  const YUE_PHRASE_RE = YUE_COMPOUND_RE;
  const ALLOWED_LATIN_RE = /\b(?:hea|ot|mv|mtv|up|tvb|flag|sc|bd|vip|app|ok|rap|dj|live|cover|ost|op|ed|kfc|bgm)\b/gi;

  const NAN_STRONG_RE = /闽南语|閩南語|台语|台語|臺語|hokkien|minnan|taiwanese|江蕙|伍佰|茄子蛋|滅火器|灭火器|拍謝少年|拍谢少年|翁立友|蕭煌奇|萧煌奇|浪子回頭|浪子回头|愛拚才會贏|爱拼才会赢/i;
  const NAN_PHRASE_RE = /毋免|歹[勢势]|拍[謝谢]|水啦|甘安捏|敢按呢|毋通|母[湯汤]|袂[曉晓]|啥物|啥咪|蝦米|逐家|巴豆[妖夭]|無影|无影|足[讚赞好]|免[驚惊]|按怎|佗位|叨位|咱兜|攏總|拢总|龜毛|龟毛|頭家|头家|查某|查埔|古[錐锥]|緣投|缘投|無彩|无彩|食[飽饱]未|三小|啥潲|啥小|尛|呷洨|吃洨|食潲|豪洨|唬[爛烂]|虎[爛烂]|衝啥|創啥|冲啥|创啥|北七|白目|林北|恁爸|靠腰|靠夭/;

  const EN_SLANG_CUES = [
    /\bvlog\b/i, /\bpodcast\b/i, /\breact(?:ion)?\b/i, /\bchallenge\b/i, /\bprank\b/i,
    /tier\s*list/i, /\bgameplay\b/i, /\bplaythrough\b/i, /\bspeedrun\b/i, /\binterview\b/i,
    /\bstandup\b/i, /\bcomedy\b/i, /\bmrbeast\b/i, /\bpewdiepie\b/i, /\bishowspeed\b/i,
    /linus\s*tech/i, /\bmkbhd\b/i, /\bveritasium\b/i, /\bvsauce\b/i,
    /no\s*cap/i, /\blowkey\b/i, /\bhighkey\b/i, /let\s+(?:him|her|them|me|us)\s+cook/i,
    /\bcooked\b/i, /\bgoat\b/i, /\bbruh\b/i, /\bslay\b/i, /\bcringe\b/i,
    /\bunhinged\b/i, /\bdrama\b/i, /\bexposed\b/i, /\bbreakdown\b/i, /hip\s*hop/i, /\brap\b/i
  ];

  const SONG_CUES = [
    { re: /official\s*(?:music\s*)?video|music\s*video|official\s*audio|music\s*clip/i, w: 3 },
    { re: /lyric\s*video|リリックビデオ|\blyrics?\b/i, w: 3 },
    { re: /歌ってみた|弾いてみた|叩いてみた/i, w: 3 },
    { re: /the\s*first\s*take/i, w: 3 },
    { re: /\byoasobi\b|米津玄師|米津玄师/i, w: 3 },
    { re: /\bm\/v\b|\bmv\b|\bpv\b|\bamv\b|\bmad\b|音mad/i, w: 2 },
    { re: /カバー|\bcover\b|acoustic|remix|tv\s*size|full\s*ver|ver\.?|feat\.?/i, w: 2 },
    { re: /アニソン|キャラソン|主題歌|挿入歌|テーマソング|アニメ主題歌/i, w: 2 },
    { re: /anime\s*op|anime\s*ed|ノンクレジット|ニコカラ|唱见|生歌|手书|手描き|翻唱|原唱|填词|空耳|插曲|主题曲|片头曲|片尾曲|角色歌|合唱|独唱/i, w: 2 },
    { re: /\bop\b|\bed\b|\bost\b|\blive\b|\bvocal\b/i, w: 1 },
    { re: /vocaloid|ボカロ|初音ミク|重音テト/i, w: 2 },
    { re: /\bado\b|ヨルシカ|ずとまよ|ずっと真夜中でいいのに|official髭男dism|mrs\.\s*green\s*apple|king\s*gnu|vaundy|\blisa\b|\baimer\b|\beve\b|creepy\s*nuts|藤井風|ayumu\s*imazu|yama|imase|tuki\.|なとり|kessoku\s*band|結束バンド/i, w: 2 },
    { re: /歌枠|歌回|歌杂|中日双语|中字歌词|歌詞|歌曲|音乐|音楽|música|musica/i, w: 2 },
    { re: /[🎵♪♫♬]/, w: 2 },
    { re: /\s-\s*topic\s*$|provided\s+to\s+youtube/i, w: 3 },
    { re: /一家dumb\s*rock|サムライハート|spyair|bang\s*dream|バンドリ|roselia|poppin'?party|raise\s*a\s*suilen|morfonica|afterglow|pastel\*palettes|hello,\s*happy\s*world|トゲナシトゲアリ|トゲトゲ|mygo!!!!!|ave\s*mujica/i, w: 3 },
    { re: /\[(?:music|song|audio|lyric|mv|pv|cover)\]|【(?:歌ってみた|翻唱|弹唱|原唱|歌词|mv|cover|音译)】/i, w: 2 }
  ];

  const ACG_CUES = [
    { re: /切り抜き|切りぬき/i, w: 3 },
    { re: /雑談|杂谈|雑談枠/i, w: 3 },
    { re: /声優|声优/i, w: 3 },
    { re: /アニメ|番剧|新番|动漫|二次元/i, w: 3 },
    { re: /vtuber|vup|vチューバー|バーチャル/i, w: 3 },
    { re: /ホロライブ|hololive|にじさんじ|nijisanji/i, w: 3 },
    { re: /ぶいすぽ|vspo/i, w: 2 },
    { re: /耐久|メン限|生配信|配信|アーカイブ|ライブ/i, w: 2 },
    { re: /熟肉|生肉|切片|烤肉|名场面|名シーン/i, w: 2 },
    { re: /ガチャ|抽卡|ゲーム実況|実況プレイ/i, w: 2 },
    { re: /原神|崩壊|崩坏|星穹|スターレイル|绝区零|ゼンゼロ|鸣潮|蔚蓝档案|ブルアカ|ブルーアーカイブ|ウマ娘|プロセカ|ラブライブ|バンドリ|マイゴ|mygo|ave\s*mujica|ぼっち|孤独摇滚|推しの子|我推|鬼滅|鬼灭|チェンソーマン|电锯人|進撃|进击|咒术|呪術|夏目|物语|物語|ゆるゆり|まのさば|東方|东方|fate|fgo|アークナイツ|艦これ/i, w: 2 },
    { re: /ツンデレ|傲娇|asmr|凸待ち|コラボ|同時視聴|推し|てぇてぇ|尊い|スパチャ/i, w: 2 },
    { re: /\bpv\b|予告|特報|ティザー|ラジオ|radio/i, w: 1 }
  ];

  // 语料校准后的高频二次元 / VTuber / 日语热歌术语表（加载后按词长降序排列）
  const BUILTIN_GLOSSARY = [
    // --- VTuber / 直播生态 (vtuber) ---
    { src: '推ししか勝たん', zh: '我推天下第一', cat: 'vtuber', core: true },
    { src: '尊すぎて無理', zh: '太戳人了受不了', cat: 'vtuber', core: true },
    { src: '切り抜き職人', zh: '切片佬', cat: 'vtuber', core: true },
    { src: 'おつかれさま', zh: '辛苦了', cat: 'vtuber', aliases: ['お疲れ様'] },
    { src: '初見殺し', zh: '初见杀', cat: 'vtuber' },
    { src: 'てぇてぇ', zh: '贴贴（太甜了）', cat: 'vtuber', core: true, aliases: ['てえてえ', 'teetee'] },
    { src: '尊死', zh: '萌到升天（尊死）', cat: 'vtuber' },
    { src: '尊い', zh: '太尊了 / 太戳人', cat: 'vtuber', core: true, aliases: ['とうとい'] },
    { src: '推し活', zh: '追推应援', cat: 'vtuber', aliases: ['おしかつ'] },
    { src: '単推し', zh: '单推', cat: 'vtuber', aliases: ['単推'] },
    { src: '箱推し', zh: '团推（全团都爱）', cat: 'vtuber', aliases: ['箱推'] },
    { src: '推し', zh: '推（喜欢的角色/主播）', cat: 'vtuber', core: true, aliases: ['おし', 'oshi'] },
    { src: '生配信', zh: '直播', cat: 'vtuber' },
    { src: '配信', zh: '直播', cat: 'vtuber' },
    { src: '雑談枠', zh: '杂谈回', cat: 'vtuber' },
    { src: '雑談', zh: '杂谈 / 闲聊回', cat: 'vtuber', core: true, aliases: ['ざつだん'] },
    { src: '切り抜き', zh: '切片', cat: 'vtuber', core: true, aliases: ['きりぬき'] },
    { src: '歌枠', zh: '歌回（唱歌直播）', cat: 'vtuber', core: true, aliases: ['うたわく'] },
    { src: 'メン限', zh: '会员限定直播', cat: 'vtuber', aliases: ['メンバー限定'] },
    { src: '赤スパ', zh: '红SC', cat: 'vtuber' },
    { src: 'スパチャ', zh: 'SC（醒目留言）', cat: 'vtuber', core: true, aliases: ['スーパーチャット'] },
    { src: '中の人', zh: '中之人', cat: 'vtuber' },
    { src: 'うぽつ', zh: 'UP主辛苦了', cat: 'vtuber' },
    { src: '同接', zh: '同接（同时在线人数）', cat: 'vtuber', aliases: ['どうせつ'] },
    { src: 'アーカイブ', zh: '录播 / 档期回放', cat: 'vtuber', aliases: ['archive'] },
    { src: '耐久', zh: '耐久挑战直播', cat: 'vtuber', aliases: ['耐久配信'] },
    { src: '凸待ち', zh: '突击连麦回（等人连麦）', cat: 'vtuber', aliases: ['とつまち'] },
    { src: 'コラボ', zh: '联动', cat: 'vtuber', aliases: ['collab'] },
    { src: '限界化', zh: '激动到语无伦次 / 极限发癫', cat: 'vtuber', core: true },
    { src: 'ガチ恋', zh: '真爱粉 / 认真恋慕', cat: 'vtuber' },
    { src: '初見', zh: '初次来访 / 新观众', cat: 'vtuber' },
    { src: '待機', zh: '蹲点开播 / 待机', cat: 'vtuber', aliases: ['待機所'] },
    { src: 'リスナー', zh: '观众 / 粉丝们', cat: 'vtuber' },
    { src: '個人勢', zh: '个人势主播', cat: 'vtuber' },
    { src: '企業勢', zh: '企业势主播', cat: 'vtuber' },
    { src: '新衣装', zh: '新衣服 / 新皮', cat: 'vtuber' },
    { src: '案件', zh: '商单 / 恰饭推广', cat: 'vtuber' },
    { src: 'ポンコツ', zh: '废柴 / 笨拙呆萌', cat: 'vtuber', core: true },
    { src: '清楚', zh: '清楚（端庄清纯，常反讽）', cat: 'vtuber' },
    { src: '助かる', zh: '救我狗命 / 听得太舒坦了', cat: 'vtuber', core: true },
    { src: 'もぐもぐ', zh: '吧唧吧唧 / 嚼嚼', cat: 'vtuber' },
    { src: 'てへぺろ', zh: '吐舌卖萌', cat: 'vtuber' },
    { src: 'ホロライブ', zh: 'Hololive', cat: 'vtuber', aliases: ['hololive'] },
    { src: 'にじさんじ', zh: '彩虹社（Nijisanji）', cat: 'vtuber', aliases: ['nijisanji'] },

    // --- ACG / 番剧 / 声优 / 游戏 (acg) ---
    { src: '異世界転生', zh: '异世界转生', cat: 'acg' },
    { src: 'フラグ回収', zh: '回收Flag', cat: 'acg', core: true },
    { src: '死亡フラグ', zh: '死亡Flag', cat: 'acg' },
    { src: 'フラグ', zh: 'Flag（立 flag）', cat: 'acg', core: true },
    { src: '作画崩壊', zh: '作画崩坏', cat: 'acg' },
    { src: '聖地巡礼', zh: '圣地巡礼', cat: 'acg' },
    { src: '承認欲求', zh: '认可欲求', cat: 'acg' },
    { src: '沼にハマる', zh: '入坑 / 陷进去了', cat: 'acg', aliases: ['沼にはまる'] },
    { src: '沼った', zh: '入坑 / 陷进去了', cat: 'acg' },
    { src: '沼る', zh: '彻底入坑 / 陷进坑底', cat: 'acg' },
    { src: '草生える', zh: '笑死', cat: 'acg' },
    { src: '大草原', zh: '笑死（大草原）', cat: 'acg' },
    { src: 'ワロタ', zh: '笑死', cat: 'acg', aliases: ['わろた'] },
    { src: '草', zh: '笑死 / 哈哈', cat: 'acg', core: true, aliases: ['www', 'kusa'] },
    { src: '黒歴史', zh: '黑历史', cat: 'acg' },
    { src: '中二病', zh: '中二病', cat: 'acg' },
    { src: 'ツンデレ', zh: '傲娇', cat: 'acg', core: true },
    { src: 'ヤンデレ', zh: '病娇', cat: 'acg' },
    { src: 'クーデレ', zh: '三无 / 高冷娇', cat: 'acg' },
    { src: 'メンヘラ', zh: '病娇 / 地雷系', cat: 'acg' },
    { src: 'ネタバレ', zh: '剧透', cat: 'acg', core: true },
    { src: 'ラスボス', zh: '最终Boss', cat: 'acg' },
    { src: 'マジかよ', zh: '不是吧 / 真的假的', cat: 'acg', core: true },
    { src: '神回', zh: '神回（封神一集）', cat: 'acg', core: true },
    { src: '円盤', zh: '碟片(BD)', cat: 'acg' },
    { src: '課金', zh: '氪金', cat: 'acg' },
    { src: '爆死', zh: '抽卡沉船', cat: 'acg' },
    { src: '天井', zh: '吃保底', cat: 'acg' },
    { src: 'ガチャ', zh: '抽卡', cat: 'acg' },
    { src: 'チート', zh: '开挂', cat: 'acg' },
    { src: 'モブ', zh: '路人', cat: 'acg' },
    { src: 'エモい', zh: '好有感觉 / 泪目 / 氛围感拉满', cat: 'acg', core: true },
    { src: '雑魚', zh: '杂鱼（戏谑/傲娇挑衅）', cat: 'acg', aliases: ['ザコ'] },
    { src: 'メスガキ', zh: '雌小鬼（欠揍小恶魔人设）', cat: 'acg' },
    { src: 'お兄ちゃん', zh: '哥哥', cat: 'acg', aliases: ['おにいちゃん'] },
    { src: 'お姉ちゃん', zh: '姐姐', cat: 'acg', aliases: ['おねえちゃん'] },
    { src: 'お兄様', zh: '兄长大人', cat: 'acg' },
    { src: 'お姉様', zh: '姐姐大人', cat: 'acg' },
    { src: '先輩', zh: '前辈', cat: 'acg', core: true },
    { src: '後輩', zh: '后辈', cat: 'acg' },
    { src: '貴様', zh: '你这家伙（傲慢或古风）', cat: 'acg' },
    { src: 'てめえ', zh: '你丫 / 混账（粗鲁挑衅）', cat: 'acg' },
    { src: 'やばい', zh: '离谱 / 太狠了 / 绝了（视语气译）', cat: 'acg', core: true, aliases: ['ヤバイ', 'ヤバい'] },
    { src: 'マジで', zh: '真的假的 / 认真的', cat: 'acg', core: true },
    { src: 'なるほど', zh: '原来如此 / 懂了', cat: 'acg' },
    { src: 'さすが', zh: '不愧是', cat: 'acg' },
    { src: 'ドンマイ', zh: '别在意 / 没事没事', cat: 'acg' },
    { src: 'ワンチャン', zh: '说不定有戏 / 没准能行', cat: 'acg' },
    { src: 'それな', zh: '确实 / 太对了', cat: 'acg', core: true },
    { src: '無理', zh: '受不了了 / 我不行了', cat: 'acg' },
    { src: 'しんどい', zh: '虐心 / 甜到心梗 / 累到虚脱', cat: 'acg' },
    { src: '完走', zh: '补完 / 追完全程', cat: 'acg' },
    { src: '声優', zh: '声优', cat: 'acg' },
    { src: 'アフレコ', zh: '配音录制', cat: 'acg' },
    { src: 'まのさば', zh: '魔法少女的魔女审判', cat: 'acg' },
    { src: 'ゆるゆり', zh: '摇曳百合', cat: 'acg' },

    // --- 日语歌曲 / 音乐 / 歌词意象 (song) ---
    { src: '荒らすメディア', zh: '席卷媒体', cat: 'song' },
    { src: 'のらりくらり', zh: '打太极敷衍', cat: 'song' },
    { src: 'ペンライト', zh: '荧光棒', cat: 'song', core: true },
    { src: 'アンコール', zh: '安可', cat: 'song' },
    { src: 'アカペラ', zh: '清唱', cat: 'song' },
    { src: 'イントロ', zh: '前奏', cat: 'song', core: true },
    { src: 'アウトロ', zh: '尾奏', cat: 'song' },
    { src: '歌ってみた', zh: '翻唱', cat: 'song' },
    { src: '叩いてみた', zh: '打鼓翻奏', cat: 'song' },
    { src: '弾いてみた', zh: '演奏翻奏', cat: 'song' },
    { src: '抜けてる', zh: '迷糊的地方', cat: 'song' },
    { src: '夜に駆ける', zh: '向夜晚奔去', cat: 'song' },
    { src: 'アイドル', zh: '偶像（Idol）', cat: 'song', aliases: ['idol'] },
    { src: '走馬灯', zh: '走马灯', cat: 'song', core: true },
    { src: '秒針', zh: '秒针', cat: 'song', core: true },
    { src: 'ハモリ', zh: '和声', cat: 'song' },
    { src: 'ライブ', zh: 'Live / 演唱会', cat: 'song' },
    { src: 'サビ', zh: '副歌', cat: 'song', core: true },
    { src: '間奏', zh: '间奏', cat: 'song' },
    { src: '君 / 僕', zh: '你 / 我（可依曲风译作少年/少女或保持凝练）', cat: 'song', core: true },
    { src: 'さよなら', zh: '诀别 / 告别 / 再见了', cat: 'song', core: true, aliases: ['サヨナラ'] },
    { src: '世界', zh: '世界 / 宿命 / 此方天地', cat: 'song', core: true },
    { src: '光', zh: '微光 / 破晓 / 曙光', cat: 'song', core: true },
    { src: '絆', zh: '羁绊 / 无形的红线', cat: 'song', core: true },
    { src: '壊れる', zh: '支离破碎 / 崩坏 / 幻灭', cat: 'song', core: true, aliases: ['壊れ'] },
    { src: '綺麗事', zh: '冠冕堂皇的漂亮话', cat: 'song', core: true },
    { src: '嘘つき', zh: '骗子 / 谎言织就', cat: 'song' },
    { src: '涙', zh: '泪水 / 夺眶而出的泪', cat: 'song', core: true },
    { src: '約束', zh: '约定 / 誓言', cat: 'song', core: true },
    { src: '記憶', zh: '记忆 / 残存的片段', cat: 'song' },
    { src: '夢', zh: '梦境 / 幻梦 / 憧憬', cat: 'song' },
    { src: '運命', zh: '宿命 / 命运', cat: 'song', core: true },
    { src: '感情', zh: '心绪 / 翻涌的情感', cat: 'song' },
    { src: '孤独', zh: '孤独 / 孤寂', cat: 'song' },
    { src: '愛してる', zh: '深爱着你 / 我爱你', cat: 'song' },
    { src: '会いたい', zh: '好想见你 / 思念你', cat: 'song', core: true },
    { src: '切ない', zh: '揪心 / 酸涩难抑', cat: 'song', core: true },
    { src: '眩しい', zh: '耀眼 / 刺目生辉', cat: 'song' },
    { src: '儚い', zh: '虚幻易逝 / 转瞬即逝', cat: 'song', core: true },
    { src: '永遠', zh: '永恒 / 直到尽头', cat: 'song' },
    { src: '結び', zh: '结 / 宿命羁绊之线', cat: 'song' },
    { src: 'ラララ / ウォーオー', zh: '纯哼唱和声建议跳过或简留「♪」', cat: 'song', aliases: ['ラララ'] },

    // --- 英文口语 / YouTube 俚语 (en) ---
    { src: 'let him cook', zh: '让他秀 / 别打扰他发挥', cat: 'en', core: true, aliases: ['let her cook', 'let them cook'] },
    { src: "I'm cooked", zh: '我完蛋了 / 凉透了', cat: 'en', core: true, aliases: ['im cooked', 'cooked', "we're cooked"] },
    { src: 'no cap', zh: '说真的 / 绝不吹牛', cat: 'en', core: true },
    { src: "that's cap", zh: '那是吹牛 / 扯淡', cat: 'en', aliases: ['cap'] },
    { src: 'lowkey', zh: '其实有点 / 暗戳戳地', cat: 'en', core: true },
    { src: 'highkey', zh: '非常 / 毫不掩饰地', cat: 'en', core: true },
    { src: 'slay', zh: '惊艳全场 / 气场全开', cat: 'en', core: true },
    { src: 'mid', zh: '平庸 / 一般般', cat: 'en', core: true },
    { src: 'peak', zh: '巅峰 / 太惨了（视语境）', cat: 'en', core: true },
    { src: 'GOAT', zh: '史上最佳（Greatest Of All Time）', cat: 'en', core: true },
    { src: 'bruh', zh: '无语 / 不是吧 / 啊这', cat: 'en', core: true },
    { src: 'bro', zh: '哥们儿 / 老兄（感叹语气）', cat: 'en' },
    { src: 'for real', zh: '真的假的 / 说真的', cat: 'en', aliases: ['fr'] },
    { src: 'bet', zh: '行啊 / 妥了 / 一言为定', cat: 'en' },
    { src: 'bussin', zh: '巨好吃 / 绝了', cat: 'en' },
    { src: 'rizz', zh: '撩人魅力 / 社交魅力', cat: 'en' },
    { src: 'sus', zh: '可疑 / 不对劲', cat: 'en' },
    { src: 'based', zh: '太对了 / 硬核敢说', cat: 'en' },
    { src: 'cringe', zh: '脚趾抠地 / 尬死了', cat: 'en', core: true },
    { src: 'delulu', zh: '白日做梦 / 过于幻想', cat: 'en' },
    { src: 'vibe check', zh: '气质测验 / 氛围确认', cat: 'en' },
    { src: 'rent free', zh: '挥之不去 / 一直在脑海里打转', cat: 'en', core: true },
    { src: 'touch grass', zh: '出门透透气 / 别整天上网', cat: 'en', core: true },
    { src: 'ratio', zh: '点赞反杀 / 被评论区群嘲', cat: 'en' },
    { src: 'skill issue', zh: '菜就多练 / 技术问题', cat: 'en', core: true },
    { src: 'hot take', zh: '暴论 / 争议性观点', cat: 'en' },
    { src: 'plot twist', zh: '神反转 / 剧情反转', cat: 'en' },
    { src: 'cliffhanger', zh: '留悬念 / 断在关键处', cat: 'en' },
    { src: 'binge-watch', zh: '一口气刷完 / 连看', cat: 'en' },
    { src: 'gatekeep', zh: '藏着掖着不分享', cat: 'en' },
    { src: 'gaslight', zh: '煤气灯效应 / 心理操控', cat: 'en' },
    { src: 'unhinged', zh: '彻底放飞 / 疯癫离谱', cat: 'en', core: true },

    // --- 粤语 / 港式口语与粤语歌 (yue) ---
    { src: '睇', zh: '看', cat: 'yue', core: true },
    { src: '唔', zh: '不', cat: 'yue', core: true },
    { src: '佢', zh: '他 / 她 / 它', cat: 'yue', core: true },
    { src: '喺', zh: '在', cat: 'yue', core: true },
    { src: '咗', zh: '了', cat: 'yue', core: true },
    { src: '嘢', zh: '东西 / 事情', cat: 'yue', core: true },
    { src: '黐線', zh: '疯了 / 神经病', cat: 'yue', core: true, aliases: ['黐线'] },
    { src: '世一', zh: '世界第一', cat: 'yue', core: true },
    { src: '屈機', zh: '开挂碾压 / 太赖皮强悍', cat: 'yue', core: true, aliases: ['屈机'] },
    { src: '唔該', zh: '劳驾 / 谢谢（举手之劳）', cat: 'yue', aliases: ['唔该'] },
    { src: '多謝', zh: '多谢（贵重礼物/大忙）', cat: 'yue', aliases: ['多谢'] },
    { src: '冇問題', zh: '没问题', cat: 'yue', aliases: ['冇问题'] },
    { src: '點解', zh: '为什么', cat: 'yue', core: true, aliases: ['点解'] },
    { src: '邊度', zh: '哪里', cat: 'yue', core: true, aliases: ['边度'] },
    { src: '乜嘢', zh: '什么', cat: 'yue', core: true },
    { src: '唔好意思', zh: '不好意思', cat: 'yue' },
    { src: '好正', zh: '超赞 / 好棒', cat: 'yue', core: true },
    { src: '求其', zh: '随便 / 敷衍', cat: 'yue' },
    { src: '收皮', zh: '闭嘴 / 滚蛋 / 歇菜', cat: 'yue', core: true },
    { src: '黑人憎', zh: '讨人厌 / 招人烦', cat: 'yue', core: true },
    { src: 'hea', zh: '懒散躺平 / 摸鱼', cat: 'yue' },
    { src: 'chok', zh: '装酷摆造型', cat: 'yue' },
    { src: '吹水', zh: '聊天吹牛', cat: 'yue', core: true },
    { src: '搞錯', zh: '搞错 / 有没有搞错', cat: 'yue', aliases: ['搞错'] },
    { src: '屋企', zh: '家里', cat: 'yue' },
    { src: '食嘢', zh: '吃东西', cat: 'yue' },
    { src: '返工', zh: '上班', cat: 'yue' },
    { src: '放工', zh: '下班', cat: 'yue' },
    { src: '好掛住', zh: '好想念', cat: 'yue', aliases: ['好挂住'] },
    { src: '得閒', zh: '有空', cat: 'yue', aliases: ['得闲'] },
    { src: '真係', zh: '真的 / 真是', cat: 'yue', aliases: ['真系'] },
    { src: '唔緊要', zh: '没关系 / 不要紧', cat: 'yue', aliases: ['唔紧要'] },
    { src: '唔係呀嘛', zh: '不是吧', cat: 'yue', aliases: ['唔系呀嘛'] },
    { src: '唔該借借', zh: '麻烦借过一下', cat: 'yue', aliases: ['唔该借借'] },
    { src: '唔知點解', zh: '不知道为什么', cat: 'yue', aliases: ['唔知点解'] },
    { src: '多謝晒', zh: '非常感谢', cat: 'yue', aliases: ['多谢晒'] },
    { src: '執咗笠', zh: '倒闭了 / 关门了', cat: 'yue', core: true, aliases: ['执咗笠'] },
    { src: '執笠', zh: '倒闭 / 关门', cat: 'yue', aliases: ['执笠'] },
    { src: '打邊爐', zh: '吃火锅', cat: 'yue', aliases: ['打边炉'] },
    { src: '炒魷魚', zh: '炒鱿鱼', cat: 'yue', aliases: ['炒鱿鱼'] },
    { src: '食死貓', zh: '背黑锅', cat: 'yue', core: true, aliases: ['食死猫'] },
    { src: '放飛機', zh: '放鸽子', cat: 'yue', core: true, aliases: ['放飞机'] },
    { src: '散水餅', zh: '离职点心', cat: 'yue', aliases: ['散水饼'] },
    { src: '還卡數', zh: '还信用卡账单', cat: 'yue', aliases: ['还卡数'] },
    { src: '頂唔順', zh: '受不了', cat: 'yue', aliases: ['顶唔顺'] },
    { src: '冇眼睇', zh: '没眼看', cat: 'yue' },
    { src: '冇得頂', zh: '没得说 / 超棒', cat: 'yue', aliases: ['冇得顶'] },
    { src: '算罷啦', zh: '算了吧', cat: 'yue', aliases: ['算罢啦'] },
    { src: '點夠洗', zh: '怎么够花', cat: 'yue', aliases: ['点够洗'] },
    { src: '錫晒你', zh: '最疼你', cat: 'yue', aliases: ['锡晒你'] },
    { src: '通街走籴', zh: '满街奔波', cat: 'yue', aliases: ['通街走糴'] },
    { src: '唔係掛', zh: '不会吧', cat: 'yue', aliases: ['唔系挂'] },
    { src: '濕滯', zh: '倒霉 / 难搞', cat: 'yue', core: true, aliases: ['湿滞'] },
    { src: '大鑊', zh: '大事不妙 / 惨了', cat: 'yue', core: true, aliases: ['大镬'] },
    { src: '尋日', zh: '昨天', cat: 'yue', aliases: ['寻日', '琴日'] },
    { src: '聽日', zh: '明天', cat: 'yue', aliases: ['听日'] },
    { src: '老細', zh: '老板', cat: 'yue', aliases: ['老细'] },
    { src: '波士', zh: '老板', cat: 'yue' },
    { src: '郁啲', zh: '动不动', cat: 'yue' },
    { src: '惡睇', zh: '脸色难看', cat: 'yue', aliases: ['恶睇'] },
    { src: '傾偈', zh: '聊天', cat: 'yue', aliases: ['倾偈'] },
    { src: '蛇王', zh: '摸鱼偷懒', cat: 'yue' },
    { src: '走佬', zh: '跑路', cat: 'yue' },
    { src: '出糧', zh: '发工资', cat: 'yue', aliases: ['出粮'] },
    { src: '人工', zh: '工资', cat: 'yue' },
    { src: '十卜', zh: '支持', cat: 'yue' },
    { src: '巴打', zh: '老哥', cat: 'yue' },
    { src: '絲打', zh: '姐妹', cat: 'yue', aliases: ['丝打'] },
    { src: '嘥氣', zh: '白费力气', cat: 'yue', aliases: ['嘥气'] },
    { src: '帶遮', zh: '带伞', cat: 'yue', aliases: ['带遮'] },
    { src: '細佬', zh: '弟弟', cat: 'yue', aliases: ['细佬'] },
    { src: '搞掂', zh: '搞定', cat: 'yue' },
    { src: '拍拖', zh: '谈恋爱', cat: 'yue' },
    { src: '好嬲', zh: '好生气', cat: 'yue' },
    { src: '好攰', zh: '好累', cat: 'yue' },
    { src: '好犀利', zh: '好厉害', cat: 'yue' },
    { src: '落車', zh: '下车', cat: 'yue', aliases: ['落车'] },
    { src: '睇戲', zh: '看电影', cat: 'yue', aliases: ['睇戏'] },
    { src: '瞓覺', zh: '睡觉', cat: 'yue', aliases: ['瞓觉'] },
    { src: '行街', zh: '逛街', cat: 'yue' },
    { src: '最弊', zh: '最糟糕', cat: 'yue' },
    { src: 'OT', zh: '加班', cat: 'yue' },

    // --- 闽南语 / 台语与台语歌 (nan) ---
    { src: '毋免', zh: '不用 / 免得', cat: 'nan', core: true },
    { src: '歹勢', zh: '不好意思 / 抱歉', cat: 'nan', core: true, aliases: ['歹势'] },
    { src: '拍謝', zh: '不好意思 / 抱歉', cat: 'nan', core: true, aliases: ['拍谢'] },
    { src: '水啦', zh: '太赞了 / 漂亮', cat: 'nan', core: true },
    { src: '甘安捏', zh: '是这样吗 / 真的吗', cat: 'nan', core: true, aliases: ['敢按呢'] },
    { src: '毋通', zh: '不行 / 千万别', cat: 'nan', core: true, aliases: ['母湯', '母汤'] },
    { src: '袂曉', zh: '不会 / 不懂', cat: 'nan', core: true, aliases: ['袂晓'] },
    { src: '啥物', zh: '什么', cat: 'nan', core: true, aliases: ['啥咪', '蝦米'] },
    { src: '逐家', zh: '大家', cat: 'nan', core: true },
    { src: '巴豆妖', zh: '肚子饿', cat: 'nan', core: true, aliases: ['巴豆夭'] },
    { src: '無影', zh: '不可能 / 假的吧', cat: 'nan', aliases: ['无影'] },
    { src: '足讚', zh: '超赞 / 很棒', cat: 'nan', core: true, aliases: ['足赞'] },
    { src: '免驚', zh: '别怕', cat: 'nan', aliases: ['免惊'] },
    { src: '按怎', zh: '怎么了 / 怎么样', cat: 'nan', core: true },
    { src: '佗位', zh: '哪里', cat: 'nan', aliases: ['叨位'] },
    { src: '咱兜', zh: '咱们家', cat: 'nan' },
    { src: '攏總', zh: '全部 / 总共', cat: 'nan', aliases: ['拢总'] },
    { src: '龜毛', zh: '挑剔 / 磨叽', cat: 'nan', core: true, aliases: ['龟毛'] },
    { src: '靠北', zh: '吐槽 / 抱怨（口语感叹）', cat: 'nan', aliases: ['靠腰', '靠夭', '哭爸', '哭夭'] },
    { src: '講三小', zh: '说什么鬼 / 胡说啥', cat: 'nan', aliases: ['讲三小', '供三小'] },
    { src: '看三小', zh: '看什么看 / 瞅啥', cat: 'nan' },
    { src: '三小', zh: '什么鬼 / 啥玩意儿（粗口疑问）', cat: 'nan', core: true, aliases: ['啥潲', '啥小', '尛'] },
    { src: '呷洨', zh: '胡说八道 / 鬼扯（粗口俚语）', cat: 'nan', core: true, aliases: ['吃洨', '食潲'] },
    { src: '豪洨', zh: '瞎扯 / 吹牛 / 胡说八道', cat: 'nan', core: true, aliases: ['唬爛', '唬烂', '虎爛', '虎烂'] },
    { src: '衝啥', zh: '干嘛 / 搞什么', cat: 'nan', aliases: ['創啥', '冲啥', '创啥'] },
    { src: '北七', zh: '白痴 / 傻瓜', cat: 'nan' },
    { src: '白目', zh: '没眼力见 / 不长眼', cat: 'nan' },
    { src: '林北', zh: '老子（粗口自称）', cat: 'nan', aliases: ['恁爸'] },
    { src: '頭家', zh: '老板', cat: 'nan', aliases: ['头家'] },
    { src: '查某', zh: '女生 / 女人', cat: 'nan' },
    { src: '查埔', zh: '男生 / 男人', cat: 'nan' },
    { src: '古錐', zh: '可爱', cat: 'nan', core: true, aliases: ['古锥'] },
    { src: '緣投', zh: '帅气', cat: 'nan', aliases: ['缘投'] },
    { src: '落雨', zh: '下雨', cat: 'nan' },
    { src: '無彩', zh: '可惜 / 白费', cat: 'nan', aliases: ['无彩'] },
    { src: '歹命', zh: '命苦 / 可怜', cat: 'nan' },
    { src: '緊去', zh: '快去', cat: 'nan', aliases: ['紧去'] },
    { src: '食飽未', zh: '吃饱了没', cat: 'nan', core: true, aliases: ['食饱未'] },
    { src: '愛拚才會贏', zh: '爱拼才会赢', cat: 'nan', aliases: ['爱拼才会赢'] }
  ];

  // 按词长降序，确保「切り抜き職人」「フラグ回収」「推ししか勝たん」优先于短词
  BUILTIN_GLOSSARY.sort((a, b) => b.src.length - a.src.length);

  // 经 B站优化助手 v3.9.3 评测校准的双语 Few-shot 示范句
  const FEW_SHOT_EXAMPLES = {
    song: [
      { orig: '泥だらけの走馬灯に酔う', zh: '沉醉于泥泞的走马灯' },
      { orig: 'ありがとう 悲しみよ', zh: '谢谢你，悲伤啊' },
      { orig: 'サビに入ったらペンライト振って', zh: '一进副歌就挥荧光棒吧' },
      { orig: '無敵の笑顔で荒らすメディア 知りたいその秘密ミステリアス', zh: '以无敌的微笑席卷媒体，那层层包裹的神秘教人着迷' },
      { orig: '抜けてるとこさえ彼女のエリア', zh: '就连迷糊的地方，也是她独占的领地' },
      { orig: '綺麗事ばっかじゃいられない 呑まれるな夢の果てへ', zh: '光靠漂亮话可撑不下去，别被幻梦的深渊吞噬' },
      { orig: '夢ならばどれほどよかったでしょう 未だにあなたのことを夢にみる', zh: '若这一切只是场梦该有多好，至今我仍会在梦中与你重逢' }
    ],
    acg: [
      { orig: '推ししか勝たん！尊すぎて無理…', zh: '我推天下第一！太戳人了受不了…' },
      { orig: 'マジかよ、フラグ回収早すぎだろ', zh: '不是吧，回收Flag也太快了吧' },
      { orig: '今日の配信も最高だった！', zh: '今天的直播也太棒了！' },
      { orig: 'えっ、待って待って、今のやばくない？草なんだけど！', zh: '哎等等等等，刚才那波也太离谱了吧？笑死我了！' },
      { orig: 'ここ完全にてぇてぇすぎて限界化するわ…助かる', zh: '这段贴贴也太尊了，我要激动到语无伦次了……救我狗命' },
      { orig: 'べ、別にアンタのためにやったわけじゃないんだからね！', zh: '才、才不是特意为了你才做的呢，别自作多情！' },
      { orig: '今日は歌枠だからね、スパチャ読みは最後にまとめてやるよ〜', zh: '今天是歌回啦，SC 留到最后一起念哦～' }
    ],
    en: [
      { orig: 'Bro, let him cook! No cap, that play was unhinged.', zh: '哥们儿让他秀！说真的，那波操作简直离谱到家了。' },
      { orig: "If the boss catches us right now, we're completely cooked.", zh: '要是这会儿被 Boss 抓到，咱俩就彻底凉透了。' },
      { orig: 'I lowkey thought the movie was mid, not gonna lie.', zh: '说实话，我其实觉得这电影挺一般的。' },
      { orig: 'Go touch grass bruh, that meme lives in your head rent free.', zh: '哥们儿快出门透透气吧，这梗在你脑子里赖着不走了。' },
      { orig: 'That comeback was peak comedy, pure GOAT behavior.', zh: '那波反杀简直喜剧巅峰，妥妥的历史最佳操作。' }
    ],
    yue: [
      { orig: '佢尋日俾老細炒咗魷魚，依家大鑊啦。', zh: '他昨天被老板炒鱿鱼了，现在大事不妙了。' },
      { orig: '點解你成日喺度hea，唔返工㗎？', zh: '为什么你整天在这里偷懒消磨时间，不上班呀？' },
      { orig: '呢個UP主世一，一定要十卜！', zh: '这个UP主世界第一，一定要支持！' },
      { orig: '你哋有冇搞錯呀，黐線㗎，呢招屈機到咁！', zh: '你们有没有搞错啊，疯了吧，这招开挂碾压到这种地步！' },
      { orig: '唔該唔好再吹水啦，聽落真係好黑人憎。', zh: '求你别再吹牛了，听着真的好招人烦。' },
      { orig: '就算幾遠，我都好掛住嗰陣嘅大家。', zh: '就算隔着多远，我也好想念那时候的大家。' }
    ],
    nan: [
      { orig: '逐家早安！毋免拍謝啦，咱兜拢是自己人。', zh: '大家早安！不用不好意思啦，咱们都是自己人。' },
      { orig: '哇，這局贏甲水啦！足讚的！', zh: '哇，这局赢得太漂亮了！超赞的！' },
      { orig: '母湯按呢啦，我今仔日巴豆妖甲袂振袂動。', zh: '千万别这样啦，我今天饿得动都动不了了。' },
      { orig: '甘安捏？伊哪會龜毛甲按呢，我袂曉講啦。', zh: '是这样吗？他怎么这么挑剔磨叽，我都不知道该说啥了。' },
      { orig: '查某囝遮古錐，免驚啦，逐工攏要食飽未。', zh: '这小姑娘这么可爱，别怕啦，每天都要记得好好吃饭哦。' },
      { orig: '你咧供三小？聽你在豪洨呷洨啦！', zh: '你在说什么鬼？听你在这儿胡说八道瞎扯淡！' }
    ]
  };

  function isJapaneseSource(original, sourceLang) {
    const sl = String(sourceLang || '').toLowerCase();
    if (sl === 'ja' || sl === 'jp' || sl.indexOf('ja-') === 0) return true;
    if (sl && sl !== 'auto') return false;
    return KANA_RE.test(String(original || ''));
  }

  function isEnglishSource(original, sourceLang) {
    const sl = String(sourceLang || '').toLowerCase();
    if (sl === 'en' || sl.indexOf('en-') === 0) return true;
    if (sl && sl !== 'auto') return false;
    const s = String(original || '');
    return !KANA_RE.test(s) && /[A-Za-z]{2,}/.test(s);
  }

  // 高频港式繁体 -> 简体映射（用于 zh-CN 目标收尾与本地兜底）
  const YUE_TRAD_TO_SIMP = {
    '係': '系', '點': '点', '講': '讲', '問': '问', '題': '题', '錢': '钱',
    '飯': '饭', '飲': '饮', '車': '车', '戲': '戏', '覺': '觉', '買': '买',
    '還': '还', '數': '数', '開': '开', '關': '关', '門': '门', '間': '间',
    '個': '个', '這': '这', '裡': '里', '時': '时', '後': '后', '來': '来',
    '說': '说', '話': '话', '對': '对', '沒': '没', '無': '无', '會': '会',
    '該': '该', '謝': '谢', '經': '经', '樣': '样', '嗎': '吗', '實': '实',
    '氣': '气', '為': '为', '與': '与', '過': '过', '進': '进', '遠': '远',
    '離': '离', '風': '风', '濕': '湿', '滯': '滞', '鑊': '镬', '執': '执',
    '傾': '倾', '爐': '炉', '尋': '寻', '聽': '听', '細': '细', '線': '线',
    '勁': '劲', '頂': '顶', '順': '顺', '罷': '罢', '掛': '挂', '錫': '锡',
    '靚': '靓', '絲': '丝', '飛': '飞', '機': '机', '貓': '猫', '餅': '饼',
    '糧': '粮', '辭': '辞', '職': '职', '記': '记', '帶': '带', '萬': '万',
    '億': '亿', '廣': '广', '東': '东', '粵': '粤', '語': '语', '樂': '乐',
    '愛': '爱', '親': '亲', '頭': '头', '發': '发', '亂': '乱', '惡': '恶',
    '鬱': '郁', '確': '确', '認': '认', '夠': '够', '邊': '边', '幾': '几',
    '誰': '谁', '雙': '双', '擁': '拥', '難': '难', '誇': '夸', '張': '张',
    '錯': '错', '條': '条', '舊': '旧', '鋪': '铺', '總': '总', '請': '请',
    '讓': '让', '給': '给', '從': '从', '現': '现', '報': '报', '強': '强',
    '終': '终', '須': '须', '闋': '阕', '驚': '惊', '歡': '欢', '傷': '伤',
    '闆': '板', '魷': '鱿', '魚': '鱼', '見': '见', '貨': '货', '嚇': '吓',
    '餐': '餐', '廳': '厅', '瞓': '睡', '咁': '这么', '佢': '他',
    '哋': '们', '嘅': '的', '喺': '在', '冇': '没有', '咗': '了', '啲': '些',
    '唔': '不', '乜': '什', '嘢': '东西', '搵': '找', '睇': '看', '諗': '想',
    '嚟': '来', '㗎': '呀', '啩': '吧', '攰': '累', '嬲': '生气', '啱': '对'
  };

  // 本地高准确粤语 -> 普通话兜底替换表（按长度优先，仅在吐英文或原样回显时接管）
  const YUE_LOCAL_PHRASE_RULES = [
    ['唔係呀嘛', '不是吧'], ['唔系呀嘛', '不是吧'], ['唔係掛', '不会吧'], ['唔系挂', '不会吧'],
    ['唔好意思呀', '不好意思呀'], ['唔好意思', '不好意思'], ['唔該借借', '麻烦借过一下'], ['唔该借借', '麻烦借过一下'],
    ['通街走籴', '满街奔波'], ['通街走糴', '满街奔波'], ['直頭係', '简直是'], ['直头系', '简直是'],
    ['確係認真濕滯', '确实真是倒霉难搞'], ['确系认真湿滞', '确实真是倒霉难搞'],
    ['認真濕滯', '真是倒霉难搞'], ['认真湿滞', '真是倒霉难搞'], ['認真開胃', '倒是挺开心'], ['认真开胃', '倒是挺开心'],
    ['最弊波士郁啲發威', '最糟糕老板动不动发威'], ['最弊波士郁啲发威', '最糟糕老板动不动发威'],
    ['一味喺處系唔系亂嚟吠', '一味在那里不分青红皂白乱吠'], ['一味喺处系唔系乱嚟吠', '一味在那里不分青红皂白乱吠'],
    ['翳親加薪塊面嗱起惡睇', '提到加薪就拉长脸很难看'], ['翳亲加薪块面嗱起恶睇', '提到加薪就拉长脸很难看'],
    ['點夠洗呀', '怎么够花呀'], ['点够洗呀', '怎么够花呀'], ['點夠洗', '怎么够花'], ['点够洗', '怎么够花'],
    ['搵嗰些少', '挣那点钱'], ['執咗笠', '倒闭了'], ['执咗笠', '倒闭了'], ['執笠', '倒闭'], ['执笠', '倒闭'],
    ['炒咗魷魚', '炒鱿鱼了'], ['炒咗鱿鱼', '炒鱿鱼了'], ['打邊爐', '吃火锅'], ['打边炉', '吃火锅'],
    ['食死貓', '背黑锅'], ['食死猫', '背黑锅'], ['放我飛機', '放我鸽子'], ['放我飞机', '放我鸽子'],
    ['放飛機', '放鸽子'], ['放飞机', '放鸽子'], ['散水餅', '离职点心'], ['散水饼', '离职点心'],
    ['還卡數', '还信用卡账单'], ['还卡数', '还信用卡账单'], ['出糧之後', '发工资之后'], ['出粮之后', '发工资之后'],
    ['出糧', '发工资'], ['出粮', '发工资'], ['頂唔順', '受不了'], ['顶唔顺', '受不了'],
    ['冇眼睇', '没眼看'], ['冇得頂', '没得说'], ['冇得顶', '没得说'], ['冇問題', '没问题'], ['冇问题', '没问题'],
    ['唔知點解', '不知道为什么'], ['唔知点解', '不知道为什么'], ['唔使客氣', '不用客气'], ['唔使客气', '不用客气'],
    ['多謝晒', '非常感谢'], ['多谢晒', '非常感谢'], ['好掛住', '好想念'], ['好挂住', '好想念'],
    ['錫晒你', '最疼你'], ['锡晒你', '最疼你'], ['食咗飯未', '吃过饭了吗'], ['食咗饭未', '吃过饭了吗'],
    ['睇吓有冇', '看一下有没有'], ['睇戏', '看电影'], ['睇戲', '看电影'], ['行完街', '逛完街'], ['行街', '逛街'],
    ['去飲茶傾偈', '去喝茶聊天'], ['去饮茶倾偈', '去喝茶聊天'], ['傾偈', '聊天'], ['倾偈', '聊天'],
    ['吹水', '瞎扯'], ['蛇王', '摸鱼偷懒'], ['走佬', '跑路'], ['搞掂晒', '全搞定了'], ['搞掂', '搞定'],
    ['痴線㗎', '疯了吗'], ['痴线㗎', '疯了吗'], ['痴線', '疯了'], ['痴线', '疯了'],
    ['黐線㗎', '疯了吗'], ['黐线㗎', '疯了吗'], ['黐線', '疯了'], ['黐线', '疯了'],
    ['大鑊', '大事不妙'], ['大镬', '大事不妙'], ['濕滯', '倒霉难搞'], ['湿滞', '倒霉难搞'],
    ['波士', '老板'], ['老細', '老板'], ['老细', '老板'], ['郁啲', '动不动'], ['惡睇', '脸色难看'], ['恶睇', '脸色难看'],
    ['帶遮着多件衫', '带伞多穿件衣服'], ['带遮着多件衫', '带伞多穿件衣服'], ['帶遮', '带伞'], ['带遮', '带伞'],
    ['落好大雨', '下好大雨'], ['落車', '下车'], ['落车', '下车'], ['返工', '上班'], ['放工', '下班'],
    ['返屋企', '回家'], ['屋企', '家里'], ['細佬', '弟弟'], ['细佬', '弟弟'], ['靚仔', '帅哥'], ['靓仔', '帅哥'],
    ['幾多錢', '多少钱'], ['几多钱', '多少钱'], ['幾好笑', '挺好笑'], ['几好笑', '挺好笑'],
    ['勁好飲', '特别好喝'], ['劲好饮', '特别好喝'], ['好犀利', '好厉害'], ['好嬲', '好生气'], ['好攰', '好累'],
    ['好正', '很赞'], ['瞓覺', '睡觉'], ['瞓觉', '睡觉'], ['拍拖', '谈恋爱'], ['世一', '世界第一'],
    ['十卜', '支持'], ['巴打', '老哥'], ['絲打', '姐妹'], ['丝打', '姐妹'], ['收皮', '完蛋'],
    ['嘥氣', '白费力气'], ['嘥气', '白费力气'], ['算罷啦', '算了吧'], ['算罢啦', '算了吧'],
    ['尋日', '昨天'], ['寻日', '昨天'], ['琴日', '昨天'], ['聽日', '明天'], ['听日', '明天'],
    ['依家', '现在'], ['而家', '现在'], ['人工', '工资'], ['唔係話', '不是说'], ['唔系话', '不是说'],
    ['唔係', '不是'], ['唔系', '不是'], ['都系', '都是'], ['都係', '都是'], ['只係', '只是'], ['只系', '只是'],
    ['真係', '真是'], ['真系', '真是'], ['確係', '确实'], ['确系', '确实'], ['係咪', '是不是'], ['系咪', '是不是'],
    ['唔使', '不用'], ['唔好', '不要'], ['唔知', '不知道'], ['唔會', '不会'], ['唔会', '不会'],
    ['唔得', '不行'], ['唔夠', '不够'], ['唔够', '不够'], ['唔該', '麻烦'], ['唔该', '麻烦'],
    ['唔做嘢', '不干活'], ['做嘢', '干活'], ['點解', '为什么'], ['点解', '为什么'], ['點算', '怎么办'], ['点算', '怎么办'],
    ['乜嘢', '什么'], ['邊度', '哪里'], ['边度', '哪里'], ['呢度hea', '这里偷懒消磨时间'],
    ['喺度hea', '在这里偷懒消磨时间'], ['喺度', '在这里'], ['喺處', '在那里'], ['喺处', '在那里'],
    ['呢間', '这家'], ['呢间', '这家'], ['呢個', '这个'], ['呢个', '这个'], ['呢件', '这件'], ['呢班', '这群'],
    ['呢啲', '这些'], ['呢度', '这里'], ['嗰度', '那里'], ['嗰啲', '那些'],
    ['我哋', '我们'], ['你哋', '你们'], ['佢哋', '他们'], ['仲未', '还没'], ['仲有', '还有'],
    ['仲係', '还是'], ['仲系', '还是'], ['搵唔到', '找不到'], ['搵到', '找到'], ['諗好', '想好'],
    ['咁樣', '这样'], ['咁样', '这样'], ['咁多', '这么多'], ['咁少', '这么少'], ['咁担心', '这么担心'],
    ['咁都得', '这样都行'], ['一齊', '一起'], ['一齐', '一起'], ['次次', '每次'], ['成日', '整天'],
    ['OT', '加班'], ['屈機', '开挂碾压'], ['屈机', '开挂碾压'], ['黑人憎', '招人烦']
  ];

  function toSimplifiedCantoneseChars(s) {
    const str = String(s == null ? '' : s);
    let out = '';
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      out += YUE_TRAD_TO_SIMP[ch] || ch;
    }
    return out;
  }

  function isCantoneseText(text) {
    const s = String(text == null ? '' : text).trim();
    if (!s) return false;
    return YUE_STRONG_CHAR_RE.test(s) || YUE_COMPOUND_RE.test(s);
  }

  function isBrokenEnglishSpitout(original, translated) {
    const orig = String(original == null ? '' : original).trim();
    const tr = String(translated == null ? '' : translated).trim();
    if (!orig || !tr) return false;

    const origCleaned = orig.replace(ALLOWED_LATIN_RE, '').replace(/\s+/g, '');
    const origLatin = (origCleaned.match(/[A-Za-z]/g) || []).length;
    if (origLatin / Math.max(1, origCleaned.length) >= 0.2) return false;

    const trCompact = tr.replace(/\s+/g, '');
    const trLatin = (trCompact.match(/[A-Za-z]/g) || []).length;
    if (trLatin / Math.max(1, trCompact.length) >= 0.35) return true;

    const origWords = Object.create(null);
    const ow = orig.match(/[A-Za-z]{2,}/g) || [];
    for (let i = 0; i < ow.length; i++) origWords[ow[i].toLowerCase()] = true;

    const tw = tr.match(/[A-Za-z]{2,}/g) || [];
    let newWords = 0;
    for (let j = 0; j < tw.length; j++) {
      if (!origWords[tw[j].toLowerCase()]) newWords++;
    }
    return newWords >= 4;
  }

  function translateCantoneseLocal(original) {
    const orig = String(original == null ? '' : original).trim();
    if (!orig) return orig;
    if (!isCantoneseText(orig)) return toSimplifiedCantoneseChars(orig);

    let out = orig;
    // 被动 畀/俾 优先判断（例如 俾老細炒 -> 被老板炒）
    out = out.replace(/[畀俾](?=老細|老细|人|佢|波士|老板|老闆|同事)/g, '被');
    for (let i = 0; i < YUE_LOCAL_PHRASE_RULES.length; i++) {
      const rule = YUE_LOCAL_PHRASE_RULES[i];
      if (out.indexOf(rule[0]) >= 0) {
        out = out.split(rule[0]).join(rule[1]);
      }
    }
    out = out.replace(/[畀俾]/g, '给');
    out = toSimplifiedCantoneseChars(out);
    out = out.replace(/没没有/g, '没有').replace(/这么这么/g, '这么')
      .replace(/乱来吠/g, '乱吠').replace(/系不系/g, '是不是').replace(/,,+/g, '，')
      .replace(/。。+/g, '。').replace(/\s{2,}/g, ' ').trim();
    return out;
  }

  function isCantoneseSource(original, sourceLang, domain) {
    const sl = String(sourceLang || '').toLowerCase();
    if (sl === 'yue' || sl === 'zh-hk' || sl.indexOf('yue') === 0) return true;
    if (domain === 'yue') return true;
    if (sl && sl !== 'auto' && sl !== 'zh' && sl !== 'zh-tw' && sl !== 'zh-cn') return false;
    return isCantoneseText(original);
  }

  function isHokkienSource(original, sourceLang, domain) {
    const sl = String(sourceLang || '').toLowerCase();
    if (sl === 'nan' || sl === 'zh-tw-nan' || sl.indexOf('nan') === 0) return true;
    if (domain === 'nan') return true;
    if (sl && sl !== 'auto' && sl !== 'zh' && sl !== 'zh-tw' && sl !== 'zh-cn') return false;
    return NAN_PHRASE_RE.test(String(original || ''));
  }

  function detectStyle(opts) {
    const o = opts || {};
    const text = [o.title || '', o.channel || '', o.prevContext || ''].join(' ');
    const urlStr = String(o.url || o.pageUrl || '');
    const hasRadioMusic = !!o.isMusic || /[?&](?:list=RD|start_radio=1)/i.test(urlStr);
    if (!text.trim() && !hasRadioMusic) return 'general';

    // 1) 粤语 / 闽南语优先识别（避免含「MV/歌」或 list=RD 时误判为日语歌）
    let yueScore = 0;
    let nanScore = 0;
    if (YUE_STRONG_RE.test(text)) yueScore += 3;
    if (YUE_PHRASE_RE.test(text)) yueScore += 2;
    const yueCharHits = text.match(YUE_CHAR_RE) || [];
    if (yueCharHits.length >= 2) yueScore += 2;

    if (NAN_STRONG_RE.test(text)) nanScore += 3;
    if (NAN_PHRASE_RE.test(text)) nanScore += 2;

    if (yueScore >= 2 && yueScore >= nanScore) return 'yue';
    if (nanScore >= 2) return 'nan';

    // 2) 日语歌词强信号
    if (MUSIC_CUE_RE.test(text) && MUSIC_STRONG_CUE_RE.test(text)) {
      return 'song';
    }

    let songScore = hasRadioMusic ? 3 : 0;
    let acgScore = 0;
    for (const c of SONG_CUES) {
      if (c.re.test(text)) songScore += c.w;
    }
    for (const c of ACG_CUES) {
      if (c.re.test(text)) acgScore += c.w;
    }

    if (songScore >= 2 && songScore >= acgScore) return 'song';
    if (acgScore >= 2) return 'acg';

    // 3) 英文口语 / YouTube 俚语识别（无假名且基本无中文时）
    const cjkCount = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
    if (!KANA_RE.test(text) && cjkCount <= 2) {
      let enScore = 0;
      for (const re of EN_SLANG_CUES) {
        if (re.test(text)) {
          enScore++;
          if (enScore >= 2) return 'en';
        }
      }
    }

    return 'general';
  }

  // 严格源语言锚定后处理：仅当目标为中文、源语言匹配且原文命中触发词、译文出现实测错译时修正
  function postProcessTranslation(original, translated, ctx) {
    const orig = String(original == null ? '' : original);
    const tr = String(translated == null ? '' : translated);
    if (!orig.trim() || !tr.trim()) return tr;

    const c = ctx || {};
    const target = String(c.target || 'zh-CN');
    if (!/^zh/i.test(target)) return tr;

    const domain = c.domain || detectStyle({ title: c.videoTitle || '', prevContext: orig });
    const isJp = isJapaneseSource(orig, c.sourceLang);
    const isEn = !isJp && isEnglishSource(orig, c.sourceLang);
    const isYue = !isJp && isCantoneseSource(orig, c.sourceLang, domain);
    const isNan = !isJp && isHokkienSource(orig, c.sourceLang, domain);
    if (!isJp && !isEn && !isYue && !isNan) return tr;

    let out = tr;

    // --- A) 日语（ACG / VTuber / 日语热歌）---
    if (isJp) {
      const isMusic = !!(c.isMusic || domain === 'song' || domain === 'music');
      const isAcg = domain === 'acg';
      const isFormal = FORMAL_KEIGO_RE.test(orig);

      // 1. 去商务敬语「您/如果您」（正式敬语原句严格保留）
      if (!isFormal && (isMusic || isAcg || INFORMAL_JP_RE.test(orig))) {
        out = out.replace(/如果您/g, '如果你');
        out = out.replace(/请问您/g, '请问你');
        out = out.replace(/您(?!(?:好|们好|贵))/g, '你');
      }

      // 2. 二次元 / VTuber / 番剧 / 抽卡高频错译矫正（严格源词锚定）
      if (/推ししか勝たん/.test(orig)) {
        out = out.replace(/我只能赢|只有推才能赢|除了推赢不了/g, '我推天下第一');
      }
      if (/尊すぎて無理/.test(orig)) {
        out = out.replace(/做起来太珍贵了|太珍贵了，?受不了|太珍贵了/g, '太戳人了受不了');
      } else if (/尊すぎ/.test(orig)) {
        out = out.replace(/做起来太珍贵了|太珍贵了/g, '太戳人了');
      }
      if (/尊死/.test(orig)) {
        out = out.replace(/高贵地死去|高贵地死掉|尊贵地死去/g, '萌到升天（尊死）');
      }
      if (/てぇてぇ|てえてえ/.test(orig)) {
        out = out.replace(/^(?:嘿[，,、\s]*|喂喂[….，,\s]*|泰泰[，,、\s]*)/, '贴贴（太甜了）…');
      }
      if (/マジかよ/.test(orig)) {
        out = out.replace(/^(?:严重地|认真的|真的地)[？?！!，,\s]*/, '不是吧，');
      }
      if (/フラグ回収/.test(orig)) {
        out = out.replace(/你?(?:收集|回收|集齐)旗帜的速度/g, '回收Flag的速度');
        out = out.replace(/(?:收集|回收|集齐)旗帜/g, '回收Flag');
      } else if (/フラグ/.test(orig)) {
        out = out.replace(/旗帜|旗子/g, 'Flag');
      }
      if (/作画崩壊/.test(orig)) {
        out = out.replace(/(?:图画|绘画|画面|动画)(?:已经)?(?:散架|倒塌|崩溃|崩塌)了?/g, '作画崩坏了');
      }
      if (/聖地巡礼/.test(orig)) {
        out = out.replace(/圣地朝圣/g, '圣地巡礼');
      }
      if (/ネタバレ/.test(orig)) {
        out = out.replace(/扰流板/g, '剧透');
      }
      if (/^草[、,。\s!！]|^草$/.test(orig)) {
        out = out.replace(/^草(?:确实是?|真是?|是|，?彻底)/, '笑死，');
      }
      if (/沼った|沼に(?:ハマ|はま)/.test(orig)) {
        out = out.replace(/确实是沼泽地|掉进沼泽地?|陷入沼泽地?|沼泽地/g, '彻底入坑了');
      }
      if (/^笑死，[，,\s]*彻底入坑了/.test(out)) {
        out = out.replace(/^笑死，[，,\s]*彻底入坑了/, '笑死，彻底入坑了');
      }
      if (/草生える/.test(orig)) {
        out = out.replace(/我很生气|真令人生气|长草/g, '笑死');
      }
      if (/初見殺し/.test(orig)) {
        out = out.replace(/当我第一次看到老板杀了我时/g, '这初见杀Boss');
        out = out.replace(/第一次看到(?:老板|上司|Boss)杀了?我/gi, '初见杀Boss');
        out = out.replace(/老板/g, 'Boss');
      }
      if (/神回/.test(orig)) {
        out = out.replace(/太神奇了/g, '神回太封神了');
        out = out.replace(/太神奇|神奇的?一集/g, '神回');
      }
      if (/赤スパ/.test(orig)) {
        out = out.replace(/红(?:色)?温泉|红色水疗/g, '红SC');
      } else if (/スパチャ/.test(orig)) {
        out = out.replace(/超级聊天|水疗中心|温泉/g, 'SC（醒目留言）');
      }
      if (/生?配信/.test(orig)) {
        out = out.replace(/送货|交货|交付|分发|广播/g, '直播');
      }
      if (/歌枠/.test(orig)) {
        out = out.replace(/歌曲插槽|歌唱框架|歌框|歌曲框架|歌槽/g, '歌回');
      }
      if (/切り抜き職人/.test(orig)) {
        out = out.replace(/(?:这台|这个)?刀具/g, '这个切片佬');
      } else if (/切り抜き/.test(orig)) {
        out = out.replace(/剪报|抠图|切口|刀具/g, '切片');
      }
      if (/円盤/.test(orig) && (isMusic || isAcg)) {
        out = out.replace(/飞盘|圆盘|光盘/g, '碟片(BD)');
      }
      if (/爆死/.test(orig) && GACHA_CUE_RE.test(orig)) {
        out = out.replace(/用扭蛋死了|爆炸死了?/g, '抽卡沉船');
        out = out.replace(/扭蛋/g, '抽卡');
      }
      if (/天井/.test(orig) && GACHA_CUE_RE.test(orig)) {
        out = out.replace(/到达了?天花板|天花板/g, '吃保底');
        out = out.replace(/扭蛋/g, '抽卡');
      }
      if (/おつかれさま|お疲れ様/.test(orig)) {
        out = out.replace(/干得好|做得好/g, '辛苦了');
      }
      if (/うぽつ/.test(orig)) {
        out = out.replace(/^(?:呜呜|乌波茨|乌波)[！!，,\s]*/, 'UP主辛苦了！');
      }
      if (/お兄ちゃん|おにいちゃん/.test(orig)) {
        out = out.replace(/大哥/g, '哥哥');
      }
      if (/お姉ちゃん|おねえちゃん/.test(orig)) {
        out = out.replace(/大姐/g, '姐姐');
      }
      if (/べ[、,っッ]+別[にには]/.test(orig)) {
        out = out.replace(/好吧[，,]?我不是/g, '才、才不是');
      }
      if (/^[ねネ][えぇー〜]+[、,\s]/.test(orig)) {
        out = out.replace(/^(?:哎呀|嘿)[，,、\s]*/, '呐，');
      }
      if (/エモい/.test(orig)) {
        out = out.replace(/情绪化的?/g, '超有感觉的');
      }
      if (/唱见|歌ってみた/.test(orig)) {
        out = out.replace(/日语朗诵/g, '日语唱见翻唱');
      }
      if (/叩いてみた/.test(orig)) {
        out = out.replace(/鼓封面/g, '打鼓翻奏');
      }

      // 3. 日语热歌 / 歌词高频错译矫正（源词锚定）
      if (/走馬灯/.test(orig)) {
        out = out.replace(/灯笼/g, '走马灯');
      }
      if (/秒針/.test(orig)) {
        out = out.replace(/二手手|第二只手|二手指针/g, '秒针');
      }
      if (/ペンライト/.test(orig) && (isMusic || isAcg || MUSIC_CUE_RE.test(orig))) {
        out = out.replace(/笔电|笔灯|手电筒/g, '荧光棒');
      }
      if (/イントロ/.test(orig) && (isMusic || MUSIC_CUE_RE.test(orig))) {
        out = out.replace(/简介|介绍/g, '前奏');
      }
      if (/アウトロ/.test(orig) && (isMusic || MUSIC_CUE_RE.test(orig))) {
        out = out.replace(/片尾曲|结尾曲|出口/g, '尾奏');
      }
      if (/ハモリ/.test(orig) && (isMusic || MUSIC_CUE_RE.test(orig))) {
        out = out.replace(/和谐/g, '和声');
      }
      if (/アンコール/.test(orig) && (isMusic || MUSIC_CUE_RE.test(orig))) {
        out = out.replace(/加演/g, '安可');
      }
      if (/アカペラ/.test(orig) && (isMusic || MUSIC_CUE_RE.test(orig))) {
        out = out.replace(/无伴奏合唱/g, '清唱');
      }
      if (/サビ/.test(orig) && (isMusic || isAcg || MUSIC_CUE_RE.test(orig))) {
        out = out.replace(/生锈|铁锈|锈/g, '副歌');
      }
      if (/荒らす/.test(orig) && /メディア/.test(orig)) {
        out = out.replace(/媒体巨魔带着无敌的微笑/g, '以无敌的笑容席卷媒体');
        out = out.replace(/媒体巨魔/g, '席卷媒体');
      }
      if (/抜けてる/.test(orig)) {
        out = out.replace(/缺失的部分/g, '迷糊的地方');
      }
      if (/胸の中/.test(orig) && isMusic) {
        out = out.replace(/胸口/g, '心底');
      }
      if (/悲しみよ[！!。…\s]*$/.test(orig)) {
        out = out.replace(/我很难过|我很悲伤/g, '悲伤啊');
      }
      if (/貶してくれ/.test(orig)) {
        out = out.replace(/宠坏我/g, '贬低我');
      }
      if (/のらりくらり/.test(orig)) {
        if (/不知道该问什么/.test(out)) {
          out = '无论被问什么都打太极敷衍';
        } else if (!/敷衍|太极|闪躲|含糊|回避|搪塞/.test(out)) {
          out = out.replace(/[。.!！]*$/, '') + '（打太极敷衍）';
        }
      }
      if (/公式\s*MV|官方\s*MV/i.test(orig)) {
        out = out.replace(/政府\s*MV/gi, '官方MV');
      }
    }

    // --- B) 英文口语 / YouTube 俚语 ---
    if (isEn) {
      if (/\blet\s+(?:him|her|them|me|us)\s+cook\b/i.test(orig)) {
        out = out.replace(/做饭|煮饭|烹饪/g, '发挥');
      }
      if (/\b(?:i'm|im|we're|were|he's|she's|they're|you're)\s+cooked\b/i.test(orig)) {
        out = out.replace(/被煮熟了|煮熟了|熟透了/g, '完蛋了');
      }
      if (/\bno\s+cap\b/i.test(orig)) {
        out = out.replace(/没有帽子|无帽|没有上限/g, '说真的');
      }
      if (/\bthat'?s\s+cap\b/i.test(orig)) {
        out = out.replace(/这就是帽子|这是帽子|那是帽子|那是上限/g, '那是吹牛');
      }
      if (/\bgoat\b/i.test(orig) && !/\b(?:farm|milk|cheese|sheep|animal|zoo|barn|herd)\b/i.test(orig)) {
        out = out.replace(/山羊/g, '史上最佳');
      }
      if (/\blowkey\b/i.test(orig)) {
        out = out.replace(/低调的钥匙|低钥匙|低调地认为/g, '其实有点觉得');
        out = out.replace(/低调地/g, '其实有点');
      }
      if (/\bhighkey\b/i.test(orig)) {
        out = out.replace(/高调的钥匙|高钥匙|高调地/g, '非常');
      }
      if (/\bmid\b/i.test(orig)) {
        out = out.replace(/是中期的|挺中期的/g, '挺一般的');
      }
      if (/\btouch\s+grass\b/i.test(orig)) {
        out = out.replace(/摸草|触摸草地/g, '出门透透气');
      }
      if (/\brent\s+free\b/i.test(orig)) {
        out = out.replace(/免租金|免房租|免费存在/g, '挥之不去');
      }
      if (/\bskill\s+issue\b/i.test(orig)) {
        out = out.replace(/技能问题/g, '菜就多练');
      }
    }

    // --- C) 粤语 / 港式口语与粤语歌（融合 v3.9.4 三大缺陷修复）---
    if (isYue) {
      const hasYue = isCantoneseText(orig);
      if (!hasYue) {
        // 书面语粤语歌词（无口语特征字）：若空返回或误吐英文，直接保留简体原文
        if (!tr.trim() || isBrokenEnglishSpitout(orig, tr)) {
          return toSimplifiedCantoneseChars(orig);
        }
      } else if (!tr.trim() || isBrokenEnglishSpitout(orig, tr) || tr.trim() === orig.trim()) {
        // 空返回、狂吐英文、或原样回显未翻：启用本地粤语 -> 普通话兜底
        return translateCantoneseLocal(orig);
      } else {
        if (/執咗笠|执咗笠/.test(orig) && !/倒闭|关门|停业|执笠|執笠/.test(out)) {
          return translateCantoneseLocal(orig);
        }
        if (/黐[線线]|痴[線线]/.test(orig)) out = out.replace(/粘线|黏线/g, '疯了');
        if (/屈[機机]/.test(orig)) out = out.replace(/屈服|弯机/g, '开挂碾压');
        if (/世一/.test(orig)) out = out.replace(/世界一(?!流|第|名)/g, '世界第一').replace(/世一/g, '世界第一');
        if (/吹水/.test(orig)) out = out.replace(/吹着水|吹开水/g, '聊天吹牛').replace(/吹水/g, '瞎扯');
        if (/收皮/.test(orig)) out = out.replace(/收起皮肤|收集皮肤/g, '闭嘴').replace(/收皮/g, '完蛋');
        if (/黑人憎/.test(orig)) out = out.replace(/真的很黑/g, '真招人烦').replace(/黑人讨厌/g, '招人烦').replace(/好黑/g, '招人烦');
        if (/呢招/.test(orig)) out = out.replace(/呢招/g, '这招');
        if (/到咁/.test(orig)) out = out.replace(/到这么|到咁/g, '到这种地步');

        if (/尋日|寻日|琴日/.test(orig)) out = out.replace(/前天/g, '昨天');
        if (/濕滯|湿滞/.test(orig)) out = out.replace(/又湿又黏|湿滞|濕滯|确是认真湿滞/g, '倒霉难搞');
        if (/大鑊|大镬/.test(orig)) out = out.replace(/大鑊|大镬/g, '大事不妙');
        if (/執咗笠|执咗笠/.test(orig)) out = out.replace(/執咗笠|执咗笠|執笠|执笠/g, '倒闭了');
        else if (/執笠|执笠/.test(orig)) out = out.replace(/執笠|执笠/g, '倒闭');
        if (/打邊爐|打边炉/.test(orig)) out = out.replace(/打边炉|打邊爐/g, '吃火锅');
        if (/喺度hea|度hea|\bhea\b/i.test(orig)) out = out.replace(/\bhea\b/gi, '偷懒消磨时间');
        if (/唔該借借|唔该借借/.test(orig)) out = out.replace(/请借借/g, '麻烦借过一下');
        if (/最弊/.test(orig)) out = out.replace(/最弊/g, '最糟糕');
        if (/翳亲加薪块面嗱起|翳親加薪塊面嗱起/.test(orig)) out = out.replace(/翳[亲親]加薪[块塊]面嗱起/g, '提到加薪就拉长脸');
        if (/都系|都係/.test(orig)) out = out.replace(/都系|都係/g, '都是');
        if (/波士/.test(orig)) out = out.replace(/波士/g, '老板');
        if (/郁啲/.test(orig)) out = out.replace(/郁些|郁啲/g, '动不动');
        if (/惡睇|恶睇/.test(orig)) out = out.replace(/恶看|惡睇|恶睇/g, '脸色难看');
        if (/點夠洗|点够洗/.test(orig)) out = out.replace(/点够洗|點夠洗|怎么够洗/g, '怎么够花');
        if (/搵嗰些少/.test(orig)) out = out.replace(/找那些少/g, '挣那点钱');
        if (/蛇王/.test(orig)) out = out.replace(/蛇王/g, '摸鱼偷懒');
        if (/食死貓|食死猫/.test(orig)) out = out.replace(/食死貓|食死猫|吃死猫/g, '背黑锅');
        if (/放我飛機|放我飞机/.test(orig)) out = out.replace(/放我飛機|放我飞机/g, '放我鸽子');
        else if (/放飛機|放飞机/.test(orig)) out = out.replace(/放飛機|放飞机/g, '放鸽子');
        if (/散水餅|散水饼/.test(orig)) out = out.replace(/散水餅|散水饼/g, '离职点心');
        if (/走佬/.test(orig)) out = out.replace(/走佬/g, '跑路');
        if (/出糧|出粮/.test(orig)) out = out.replace(/出糧|出粮/g, '发工资');
        if (/還卡數|还卡数/.test(orig)) out = out.replace(/還卡數|还卡数/g, '还信用卡账单');
        if (/十卜/.test(orig)) out = out.replace(/十卜/g, '支持');
        if (/巴打/.test(orig)) out = out.replace(/巴打/g, '老哥');
        if (/絲打|丝打/.test(orig)) out = out.replace(/絲打|丝打/g, '姐妹');
        if (/嘥氣|嘥气/.test(orig)) out = out.replace(/浪费气|嘥氣|嘥气/g, '白费力气');
        if (/頂唔順|顶唔顺/.test(orig)) out = out.replace(/頂唔順|顶唔顺|顶不顺/g, '受不了');
        if (/冇眼睇/.test(orig)) out = out.replace(/冇眼睇/g, '没眼看');
        if (/冇得頂|冇得顶/.test(orig)) out = out.replace(/冇得頂|冇得顶|无得顶/g, '没得说');
        if (/好掛住|好挂住/.test(orig)) out = out.replace(/好挂着|好掛住|好挂住/g, '好想念');
        if (/錫晒你|锡晒你/.test(orig)) out = out.replace(/亲晒你|錫晒你|锡晒你/g, '最疼你');
        if (/細佬|细佬/.test(orig)) out = out.replace(/細佬|细佬/g, '弟弟');
        if (/搞掂晒/.test(orig)) out = out.replace(/搞掂晒/g, '全搞定了');
        else if (/搞掂/.test(orig)) out = out.replace(/搞掂/g, '搞定');
        if (/唔係掛|唔系挂/.test(orig)) out = out.replace(/不是挂/g, '不会吧');
        if (/好嬲/.test(orig)) out = out.replace(/好嬲/g, '好生气');
        if (/好犀利/.test(orig)) out = out.replace(/好犀利/g, '好厉害');
        if (/拍拖/.test(orig)) out = out.replace(/拍拖拍了/g, '谈恋爱谈了').replace(/拍拖/g, '谈恋爱').replace(/谈恋爱拍了/g, '谈恋爱谈了');
        if (/多謝晒|多谢晒/.test(orig)) out = out.replace(/谢谢晒|多謝晒|多谢晒/g, '非常感谢');
        if (/帶遮/.test(orig) && /着/.test(orig)) out = out.replace(/带遮住多件衣服/g, '带伞多穿件衣服');
        else if (/帶遮|带遮/.test(orig)) out = out.replace(/帶遮|带遮/g, '带伞');
        if (/屋企/.test(orig)) out = out.replace(/屋企/g, '家里');
        if (/喺處|喺处/.test(orig)) out = out.replace(/喺處|喺处|在处/g, '在那里');
        if (/系唔系/.test(orig)) out = out.replace(/系不系|系唔系/g, '是不是');
        if (/亂嚟|乱嚟/.test(orig)) out = out.replace(/乱来吠/g, '乱吠').replace(/亂嚟|乱嚟/g, '胡来');

        out = toSimplifiedCantoneseChars(out);
        if (isCantoneseText(out)) {
          out = translateCantoneseLocal(out);
        }
      }
    }

    // --- D) 闽南语 / 台语 ---
    if (isNan) {
      if (/毋免/.test(orig)) {
        out = out.replace(/不要免/g, '不用');
      }
      if (/歹[勢势]|拍[謝谢]/.test(orig)) {
        out = out.replace(/坏势|拍谢谢/g, '不好意思');
      }
      if (/水啦/.test(orig)) {
        out = out.replace(/是水啦|喝水啦/g, '太赞了');
      }
      if (/毋通|母[湯汤]/.test(orig)) {
        out = out.replace(/不要汤|妈妈的汤|母亲的汤/g, '不可以');
      }
      if (/巴豆[妖夭]/.test(orig)) {
        out = out.replace(/巴豆妖怪|巴豆精/g, '肚子饿');
      }
      if (/甘安捏|敢按呢/.test(orig)) {
        out = out.replace(/甜安捏/g, '是这样吗');
      }
      if (/啥物|啥咪|蝦米/.test(orig) && !/煮|炒|湯|汤|菜|海鮮|海鲜|乾|干/.test(orig)) {
        out = out.replace(/虾米/g, '什么');
      }
      if (/龜毛|龟毛/.test(orig)) {
        out = out.replace(/乌龟毛|海龟毛/g, '挑剔磨叽');
      }
      if (/看(?:三小|啥潲|啥小|尛)/.test(orig)) {
        out = out.replace(/看三个小的?|看三小/g, '看什么看');
      } else if (/三小|啥潲|啥小|尛/.test(orig)) {
        out = out.replace(/三个小的?|三只小/g, '什么鬼');
      }
      if (/呷洨|吃洨|食潲/.test(orig)) {
        out = out.replace(/吃洨|喝洨|吃液体/g, '胡说八道');
      }
      if (/豪洨|唬[爛烂]|虎[爛烂]/.test(orig)) {
        out = out.replace(/豪迈的?洨|虎烂/g, '瞎扯吹牛');
      }
      if (/衝啥|創啥|冲啥|创啥/.test(orig)) {
        out = out.replace(/冲什么|创什么/g, '干什么');
      }
      if (/北七/.test(orig)) {
        out = out.replace(/北方七|北边的?七/g, '白痴');
      }
      if (/白目/.test(orig)) {
        out = out.replace(/白色的?眼睛|白眼睛/g, '没眼力见');
      }
      if (isHokkienText(out)) {
        out = translateHokkienLocal(out);
      }
    }

    // 4. 清理多余空格与重复标点
    out = out.replace(/\s{2,}/g, ' ').replace(/。。+/g, '。').replace(/，，+/g, '，').trim();
    return out;
  }

  // 假名回声检测：超过半数译文仍主要是假名时判为未翻成功
  function hasExcessiveKanaEcho(cues) {
    const list = Array.isArray(cues) ? cues : [];
    const zhTexts = list
      .map(c => (c && typeof c === 'object' ? String(c.zh || '') : String(c || '')).trim())
      .filter(Boolean);
    if (zhTexts.length < 3) return false;
    let kanaHeavy = 0;
    for (const s of zhTexts) {
      const noSpace = s.replace(/\s+/g, '');
      if (!noSpace) continue;
      const matches = noSpace.match(/[\u3040-\u309f\u30a0-\u30ff]/g) || [];
      if (matches.length / noSpace.length >= 0.4) kanaHeavy++;
    }
    return kanaHeavy > zhTexts.length * 0.5;
  }

  function normKey(s) {
    return String(s == null ? '' : s).trim().toLowerCase();
  }

  function parseCustomGlossary(text) {
    const raw = String(text == null ? '' : text);
    if (!raw.trim()) return [];
    const lines = raw.split(/\r?\n/);
    const out = [];
    const seen = new Set();

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || line.startsWith('//')) continue;
      // 支持 = / ＝ / -> / → / ： / : / \t
      const m = line.match(/^([^=＝:：\t]+?)(?:\s*(?:->|→|[=＝:：\t])\s*)(.+)$/);
      if (!m) continue;
      const src = m[1].trim();
      const zh = m[2].trim();
      if (!src || !zh) continue;
      const k = normKey(src);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ src, zh, custom: true });
    }
    return out;
  }

  function entryMatchesHaystack(entry, hayLower) {
    if (!hayLower) return false;
    const candidates = [entry.src].concat(Array.isArray(entry.aliases) ? entry.aliases : []);
    for (const c of candidates) {
      const k = normKey(c);
      if (!k) continue;
      if (k.includes('/')) {
        if (k.split('/').some(part => { const p = part.trim(); return p.length >= 2 && hayLower.includes(p); })) {
          return true;
        }
      } else if (hayLower.includes(k)) {
        return true;
      }
    }
    return false;
  }

  function selectGlossary(opts) {
    const o = opts || {};
    const maxItems = Math.max(4, Math.min(40, Math.round(Number(o.maxItems) || 18)));
    const mode = ['song', 'music', 'acg', 'en', 'yue', 'nan'].includes(o.mode)
      ? (o.mode === 'music' ? 'song' : o.mode)
      : 'general';
    const hayLower = normKey([o.title || '', o.channel || '', o.prevContext || ''].join(' '));

    const out = [];
    const seen = new Set();
    const push = (item, skipIfCovered) => {
      if (out.length >= maxItems) return;
      const k = normKey(item.src);
      if (!k || seen.has(k)) return;
      if (skipIfCovered) {
        for (const existing of out) {
          if (normKey(existing.src).includes(k)) return;
        }
      }
      seen.add(k);
      out.push(item);
    };

    // 1) 用户自定义词典（最多 12 条优先注入）
    const customList = Array.isArray(o.customGlossary)
      ? o.customGlossary
      : parseCustomGlossary(o.customGlossary);
    for (const item of customList.slice(0, 12)) {
      if (item && item.src && item.zh) push(item, false);
    }

    // 2) 上下文精确命中内置词条（已按词长降序，自动跳过被长词覆盖的短词）
    for (const item of BUILTIN_GLOSSARY) {
      if (item.src === '円盤' && mode === 'general') continue;
      if (entryMatchesHaystack(item, hayLower)) push(item, true);
    }

    // 3) 按解析后的领域补充 core 核心词条
    const allowMap = {
      song: ['song'],
      acg: ['vtuber', 'acg'],
      en: ['en'],
      yue: ['yue'],
      nan: ['nan']
    };
    const allowCats = allowMap[mode];
    if (allowCats) {
      for (const item of BUILTIN_GLOSSARY) {
        if (item.core && allowCats.includes(item.cat)) push(item, true);
      }
    }

    return out;
  }

  function buildDomainPromptBlock(opts) {
    const o = opts || {};
    const requested = STYLE_MODES.includes(o.styleMode) ? o.styleMode : 'auto';
    const effectiveMode = requested === 'auto'
      ? detectStyle({
          title: o.title,
          channel: o.channel,
          prevContext: o.prevContext,
          url: o.url || o.pageUrl || '',
          isMusic: o.isMusic
        })
      : requested;

    const lines = [];
    if (effectiveMode === 'song') {
      lines.push('【翻译风格：日语歌曲 / 动漫 OP·ED / 歌词意译】');
      lines.push('- 跨行连读与倒装句：若某句以助词或倒装结尾（如 にも/とは/を/て/の）或从半句起头，务必结合相邻乐句按完整句意理解后再切分输出；');
      lines.push('- 演唱清浊音与吞音容错：若字面直译与全曲意境严重违和，请主动排查演唱中的清浊音偏移、吞音或连音误听，结合上下文自然译出；');
      lines.push('- 官方 MV 凝练歌词感：每行简短抒情、贴合乐句节奏，注重中文诗意与画面感，严禁把短歌词扩写成解释长句；非正式敬语禁用「您/如果您」；');
      lines.push('- 同一首曲子中重复出现的副歌译法请保持前后一致；纯间奏、纯伴奏、无人声和声直接跳过，不输出占位词。');
    } else if (effectiveMode === 'acg') {
      lines.push('【翻译风格：二次元 / 番剧 / VTuber 野生字幕组烤肉风】');
      lines.push('- 还原说话人的人设语气、称呼（如前辈/杂鱼/本喵等）与吐槽节奏；');
      lines.push('- 遇到日圈/V圈黑话请地道意译，不要翻成僵硬的书面说明书，非正式敬语禁用「您/如果您」；');
      lines.push('- 保留笑声/语气词的自然中文表现（如「草」→「笑死」，不必逐字直译）。');
    } else if (effectiveMode === 'en') {
      lines.push('【翻译风格：英文口语 / YouTube 熟肉字幕】');
      lines.push('- 地道意译欧美网络俚语、反讽、双关与语速节奏，禁止把 cook/cooked/no cap/GOAT/touch grass 等直译成字面笑话；');
      lines.push('- 贴合中文年轻观众自然口语，每条字幕简短利落、不拖沓。');
    } else if (effectiveMode === 'yue') {
      lines.push('【翻译风格：粤语 / 港剧 / 粤语歌】');
      lines.push('- orig 尽量保留地道粤语用字（睇/唔/佢/喺/咗/嘢/嘅），zh 译成通顺自然的普通话；');
      lines.push('- 若某行本身已是通顺书面语中文歌词（如「细雨带风湿透黄昏的街道」），保留其优雅原意，严禁翻译成英文；');
      lines.push('- 准确转化港式惯用语（尋日=昨天、濕滯=倒霉难搞、大鑊=大事不妙、執笠=倒闭、食死貓=背黑锅、放飛機=放鸽子、黐線/世一/屈機/吹水/收皮/黑人憎）；若为粤语歌，兼顾诗意、押韵与副歌一致。');
    } else if (effectiveMode === 'nan') {
      lines.push('【翻译风格：闽南语 / 台语 / 台语歌】');
      lines.push('- orig 保留地道台闽汉字，zh 译成自然流畅的普通话；');
      lines.push('- 准确识别常见音译俗字（拍謝/歹勢/母湯/毋通/甘安捏/巴豆妖/水啦/龜毛），保留乡土真挚情感与歌词韵律。');
    } else {
      lines.push('【翻译风格：简洁自然口语】');
      lines.push('- 按自然停顿断句，译文简短易读，贴合中文口语习惯。');
    }

    const glossary = selectGlossary({
      mode: effectiveMode,
      title: o.title,
      channel: o.channel,
      prevContext: o.prevContext,
      customGlossary: o.customGlossary,
      maxItems: 18
    });
    if (glossary.length) {
      lines.push('【参考术语词典】');
      glossary.forEach(item => {
        lines.push('- ' + item.src + ' → ' + item.zh);
      });
    }

    const shots = FEW_SHOT_EXAMPLES[effectiveMode] || [];
    if (shots.length) {
      lines.push('【优质熟肉风格示范（仅学习语气与断句，勿照抄内容）】');
      shots.forEach(ex => {
        lines.push('- 原：' + ex.orig + ' => 中：' + ex.zh);
      });
    }

    return {
      domain: effectiveMode,
      effectiveMode,
      block: lines.join('\n'),
      glossaryCount: glossary.length,
      fewShotCount: shots.length
    };
  }

  function getStats() {
    let vtuberCount = 0;
    let acgCount = 0;
    let songCount = 0;
    let enCount = 0;
    let yueCount = 0;
    let nanCount = 0;
    for (const item of BUILTIN_GLOSSARY) {
      if (item.cat === 'vtuber') vtuberCount++;
      else if (item.cat === 'song') songCount++;
      else if (item.cat === 'en') enCount++;
      else if (item.cat === 'yue') yueCount++;
      else if (item.cat === 'nan') nanCount++;
      else acgCount++;
    }
    return {
      totalGlossary: BUILTIN_GLOSSARY.length,
      vtuberCount,
      acgCount,
      songCount,
      enCount,
      yueCount,
      nanCount,
      fewShotSong: FEW_SHOT_EXAMPLES.song.length,
      fewShotAcg: FEW_SHOT_EXAMPLES.acg.length,
      fewShotEn: FEW_SHOT_EXAMPLES.en.length,
      fewShotYue: FEW_SHOT_EXAMPLES.yue.length,
      fewShotNan: FEW_SHOT_EXAMPLES.nan.length
    };
  }

  const NAN_LOCAL_RULES = [
    ['袂振袂動', '动弹不得'], ['袂振袂动', '动弹不得'],
    ['甘安捏', '是这样吗'], ['敢按呢', '是这样吗'],
    ['巴豆妖', '肚子饿'], ['巴豆夭', '肚子饿'],
    ['毋免拍謝', '不用不好意思'], ['毋免拍谢', '不用不好意思'],
    ['講三小', '说什么鬼'], ['讲三小', '说什么鬼'], ['供三小', '说什么鬼'],
    ['看三小', '看什么看'],
    ['查某囝', '小姑娘'],
    ['今仔日', '今天'],
    ['食飽未', '吃饱了没'], ['食饱未', '吃饱了没'],
    ['毋免', '不用'],
    ['歹勢', '不好意思'], ['歹势', '不好意思'],
    ['拍謝', '不好意思'], ['拍谢', '不好意思'],
    ['水啦', '太赞了'],
    ['毋通', '千万别'], ['母湯', '千万别'], ['母汤', '千万别'],
    ['袂曉講', '不知道怎么说'], ['袂晓讲', '不知道怎么说'],
    ['袂曉', '不会'], ['袂晓', '不会'],
    ['逐家', '大家'],
    ['無影', '不可能'], ['无影', '不可能'],
    ['足讚', '超赞'], ['足赞', '超赞'],
    ['免驚', '别怕'], ['免惊', '别怕'],
    ['按怎', '怎么样'], ['按呢', '这样'],
    ['佗位', '哪里'], ['叨位', '哪里'],
    ['咱兜', '咱们家'],
    ['攏總', '全部'], ['拢总', '全部'],
    ['龜毛', '挑剔磨叽'], ['龟毛', '挑剔磨叽'],
    ['頭家', '老板'], ['头家', '老板'],
    ['查某', '女生'], ['查埔', '男生'],
    ['古錐', '可爱'], ['古锥', '可爱'],
    ['緣投', '帅气'], ['缘投', '帅气'],
    ['無彩', '可惜'], ['无彩', '可惜'],
    ['呷洨', '胡说八道'], ['吃洨', '胡说八道'], ['食潲', '胡说八道'],
    ['豪洨', '瞎扯吹牛'], ['唬爛', '瞎扯吹牛'], ['唬烂', '瞎扯吹牛'], ['虎爛', '瞎扯吹牛'], ['虎烂', '瞎扯吹牛'],
    ['衝啥', '干嘛'], ['創啥', '干嘛'], ['冲啥', '干嘛'], ['创啥', '干嘛'],
    ['北七', '白痴'], ['白目', '没眼力见'],
    ['林北', '老子'], ['恁爸', '老子'],
    ['三小', '什么鬼'], ['啥潲', '什么鬼'], ['啥小', '什么鬼'], ['尛', '什么鬼'],
    ['啥物', '什么'], ['啥咪', '什么'],
    ['哪會', '怎么会'], ['哪会', '怎么会'],
    ['攏是', '都是'], ['拢是', '都是'],
    ['攏要', '都要'], ['拢要', '都要'],
    ['攏', '都'], ['拢', '都'],
    ['咧', '在'], ['伊', '他'], ['遮', '这么']
  ];

  const SONG_TITLE_RE = /\b(?:mv|mtv|pv|official\s*(?:music\s*)?video|music\s*video|official\s*audio|lyric\s*video|lyrics?|cover|live|op|ed|ost|amv|mad|feat\.?|ver\.?|tv\s*size|full\s*ver|acoustic|remix|the\s*first\s*take|music\s*clip)\b|歌ってみた|弾いてみた|叩いてみた|ボカロ|アニソン|キャラソン|主題歌|挿入歌|歌枠|歌回|歌杂|生歌|手书|手描き|音mad|翻唱|原唱|填词|空耳|插曲|主题曲|片头曲|片尾曲|角色歌|歌曲|音乐|音楽|música|musica|合唱|独唱|vocal|ニコカラ|唱见|粤语歌|粵語歌|粤语版|粵語版|粤语老歌|广东歌|廣東歌|港乐|港樂|台语歌|台語歌|闽南语歌|閩南語歌|浪子回头|浪子回頭|爱拼才会赢|愛拚才會贏/i;

  function isHokkienText(text) {
    const s = String(text == null ? '' : text).trim();
    if (!s) return false;
    return NAN_PHRASE_RE.test(s);
  }

  function translateHokkienLocal(original) {
    let out = String(original == null ? '' : original).trim();
    if (!out) return out;
    const isSeafood = /煮|炒|湯|汤|菜|海鮮|海鲜|乾|干/.test(out);
    for (let i = 0; i < NAN_LOCAL_RULES.length; i++) {
      const r = NAN_LOCAL_RULES[i];
      if (out.indexOf(r[0]) >= 0) out = out.split(r[0]).join(r[1]);
    }
    if (!isSeafood) out = out.replace(/蝦米|虾米/g, '什么');
    out = out.replace(/甲(?=[动動不难好太得])/g, '得')
      .replace(/甲(?=\S)/g, '得')
      .replace(/啥物|啥咪/g, '什么')
      .replace(/逐工/g, '每天')
      .replace(/緊去|紧去/g, '快去')
      .replace(/惡/g, '恶').replace(/動/g, '动').replace(/贏/g, '赢')
      .replace(/這/g, '这').replace(/聽/g, '听').replace(/說/g, '说')
      .replace(/講/g, '讲').replace(/會/g, '会').replace(/嗎/g, '吗')
      .replace(/肚饿得动弹不得/g, '饿得动弹不得')
      .replace(/\s{2,}/g, ' ').trim();
    return out;
  }

  function isSongTitle(title) {
    const s = String(title || '');
    if (!s) return false;
    return SONG_TITLE_RE.test(s);
  }

  return {
    STYLE_MODES,
    BUILTIN_GLOSSARY,
    FEW_SHOT_EXAMPLES,
    isJapaneseSource,
    isEnglishSource,
    isCantoneseSource,
    isCantoneseText,
    isBrokenEnglishSpitout,
    toSimplifiedCantoneseChars,
    translateCantoneseLocal,
    isHokkienSource,
    isHokkienText,
    translateHokkienLocal,
    isSongTitle,
    detectStyle,
    postProcessTranslation,
    hasExcessiveKanaEcho,
    parseCustomGlossary,
    selectGlossary,
    buildDomainPromptBlock,
    getStats
  };
});
