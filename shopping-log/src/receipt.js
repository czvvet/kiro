// レシートの写真から読み取った文字を、品名・金額・日付・お店に分ける
// (読み取りは PaddleOCR.js。ここでは読み取ったあとの文字だけを扱う)
//
// 入力は次のどちらでもよい
//   ・文字列: 1行ずつ改行で区切り、品名と金額のあいだは空白2つ以上
//   ・行の配列: [{ text, boxes: [{ text, x0, x1, h }] }](ocr.js の groupLines の結果)
//     文字のかたまりの座標があるので、品名と金額を欄ごとに分けたり、字下げ(セット商品の中身)を見分けたりできる
//
// 特定のお店や商品の名前には合わせず、レシートによくある書き方(欄の並び・記号・ことば)だけで見分ける

// ---------------------------------------------------------------- 文字のそろえ方

// 文字の読み取りでよく起きるまちがいを直す(どのお店のレシートにも共通のもの)
//   ・全角・半角をそろえる(半角カナ「ﾏﾌｨﾝ」→「マフィン」)
//   ・濁点・半濁点が「”」「°」などとして離れて読まれたもの(「ト”」→「ド」、「フ°」→「プ」)
//   ・中国語の字として読まれたもの(「对象」→「対象」、「轻减」→「軽減」)
//   ・「計」が「言」と「十」に分かれて読まれたもの
const KANA = '[\\u3041-\\u3096\\u30a1-\\u30fa]'
const DAKU_RE = new RegExp(`(?<=${KANA})\\s*(?:[”“"″〃]|\\u3099)`, 'g')
const HANDAKU_RE = new RegExp(`(?<=${KANA})\\s*(?:[°º]|\\u309a)`, 'g')
const ZH_TO_JA = { 对: '対', 减: '減', 计: '計', 轻: '軽', 额: '額', 预: '預', 圆: '円', 优: '優', 惠: '恵', 价: '価' }
function fixOcr(s) {
  return s
    .normalize('NFKC') // 半角カナの「ﾞ」「ﾟ」や「゛」「゜」は、ここで「くっつく点」になる
    .replace(DAKU_RE, '\u3099')
    .replace(HANDAKU_RE, '\u309a')
    .normalize('NFC')
    .replace(/[\u3099\u309a]/g, '') // くっつけられなかった点(「ン”」など)はとる
    .replace(/[对减计轻额预圆优惠价]/g, (c) => ZH_TO_JA[c])
    .replace(/言\s*十/g, '計')
}

// 「スーーパー」のように、のばす棒が2つ続けて読まれたものを1つにする
const fixDash = (s) => s.replace(/ー{2,}/g, 'ー')

// 読み取った文字をそろえる(日本語の文字のあいだに入った空白は消す)
export function normalizeLine(s) {
  return fixDash(fixOcr(s))
    .replace(/[\\]/g, '¥')
    .replace(/(?<=[^\x00-\x7f])\s+(?=[^\x00-\x7f])/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// 空白を1つにそろえるだけで、消さない(短い名前を作るときに、ことばの区切りとして使う)
const spacedText = (s) => fixDash(fixOcr(s)).replace(/[\\]/g, '¥').replace(/\s+/g, ' ').trim()

const HAS_CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u
const letterCount = (s) => (s.match(/[\p{L}]/gu) || []).length
// 品名として読める文字があるか(漢字・かなは1文字でもよい: 「水」「卵」など)
const looksLikeName = (s) => letterCount(s) >= (HAS_CJK.test(s) ? 1 : 2)

const pad = (n) => String(n).padStart(2, '0')

// ---------------------------------------------------------------- 日付・お店

// 日付をさがす(2026年11月16日 / 2026/11/16 / 2026-11-16 / 26/11/16)
function dateOf(line) {
  let m = line.match(/(20\d{2})\s*[年/.\-]\s*(\d{1,2})\s*[月/.\-]\s*(\d{1,2})/)
  if (!m) {
    const s = line.match(/(?<!\d)(\d{2})[/.](\d{1,2})[/.](\d{1,2})(?!\d)/)
    if (s) m = [s[0], `20${s[1]}`, s[2], s[3]]
  }
  if (!m) return ''
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (mo < 1 || mo > 12 || d < 1 || d > new Date(y, mo, 0).getDate()) return ''
  return `${y}-${pad(mo)}-${pad(d)}`
}

// お店の名前: 上のほうにある、日本語や英字が多い行
//   ロゴの次の行が「〇〇店」のような店の名前なら、つなげる
function findStore(lines) {
  const ok = (line) => {
    const low = line.toLowerCase()
    if (/領収|レシート|tel|電話|〒|登録|\d{2,4}-\d{2,4}-\d{3,4}/.test(low)) return false
    const letters = letterCount(line)
    return letters >= 2 && letters >= line.replace(/\s/g, '').length * 0.6 && line.length <= 24
  }
  const top = lines.slice(0, 6)
  for (let i = 0; i < top.length; i++) {
    if (!ok(top[i])) continue
    const next = top[i + 1]
    if (next && !/店$/.test(top[i]) && /店$/.test(next.replace(/\s/g, '')) && ok(next)) return `${top[i]} ${next}`
    return top[i]
  }
  return ''
}

// ---------------------------------------------------------------- 品名

// 品名の前後についた記号やコード(商品番号・軽減税率の印など)をとる
function cleanName(s) {
  return fixDash(s)
    .replace(/^[\s\d*※#\-・.:;,'"|_]+(?=\D)/, '')
    .replace(/[\s*※軽外内非#|_\-:,、.。]+$/, '')
    .replace(/^[*※]+/, '')
    .trim()
    .slice(0, 30)
}

// 短い名前を作る。「マフィンカップ M 5P ラテハート」→「マフィンカップ」
//   ・最初の空白の前までを名前にする(うしろは色・味・サイズなどのことが多い)
//   ・日本語のすぐうしろに英字が続くところ(「マフィンカップM 5P」の「M」)も区切りとみなす
//   ・最後の「180g」「3P」「6枚」のような量はとる
//   ・短くしすぎて品名として読めなくなるときは、そのままにする
const SIZE_TAIL = /\s*\d+(?:\.\d+)?\s*(?:g|kg|ml|l|p|pc|枚|個|本|入|袋|cm|mm|m|コ|ケ|箱|缶|玉|パック)$/i
export function shortName(full) {
  const words = cleanName(full).split(' ').filter(Boolean)
  if (words.length === 0) return full
  let name = words[0].replace(/(?<=[^\x00-\x7f]{2})[A-Za-z].*$/, '')
  // 1語目が「LW」のような短い記号だけなら、2語目までつなげる
  // (「牛 乳」のように1文字ずつあけて印字された日本語は、空白なしでつなげる)
  if (letterCount(name) < 2 && !HAS_CJK.test(name) && words[1]) name = `${name} ${words[1]}`
  else if (letterCount(name) < 2 && words[1] && HAS_CJK.test(words[1]) && letterCount(words[1]) === 1) name += words[1]
  for (let i = 0; i < 2; i++) name = name.replace(SIZE_TAIL, '')
  name = name.trim()
  return looksLikeName(name) ? name : cleanName(full)
}

// 前に記録した品名とくらべるための形(読みまちがいやすいところを、同じ文字にそろえる)
//   ひらがな→カタカナ、濁点・半濁点をとる、小さい字→大きい字、記号と空白をとる
const SMALL_KANA = { ァ: 'ア', ィ: 'イ', ゥ: 'ウ', ェ: 'エ', ォ: 'オ', ッ: 'ツ', ャ: 'ヤ', ュ: 'ユ', ョ: 'ヨ', ヮ: 'ワ', ヵ: 'カ', ヶ: 'ケ' }
function matchKey(s) {
  return fixOcr(s)
    .replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
    .normalize('NFD')
    .replace(/[\u3099\u309a]/g, '')
    .normalize('NFC')
    .replace(/[ァィゥェォッャュョヮヵヶ]/g, (c) => SMALL_KANA[c])
    .replace(/[ー‐\-−–—~〜]/g, 'ー')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}ー]/gu, '')
}

// 前に記録した品名(knownNames)に近ければ、その名前にそろえる
//   読み取った短い名前と同じ形か、レシートの名前がその品名で始まっていれば、記録した品名を使う
function fromKnown(short, full, known) {
  if (known.length === 0) return short
  const ks = matchKey(short)
  const kf = matchKey(full)
  let best = null
  for (const k of known) {
    if (k.key.length < 3) continue
    const hit = ks === k.key || (k.key.length >= 4 && kf.startsWith(k.key))
    if (hit && (!best || k.key.length > best.key.length)) best = k
  }
  return best ? best.name : short
}

// ---------------------------------------------------------------- 金額・個数

// 個数の欄(「2個」「×2」「3点」)
const QTY_CELL = /^(?:[x×*]\s*(\d{1,3})|(\d{1,3})\s*(?:個|点|コ|ケ|本|枚|袋|缶|パック|入|pcs?))$/i
const qtyOf = (cell) => {
  const m = cell.normalize('NFKC').replace(/\s/g, '').match(QTY_CELL)
  return m ? Number(m[1] || m[2]) : 0
}

// 金額の欄を読む。金額でなければ null
//   「¥1,280」「1.280」「144軽」→ 金額、「-30」「▲50」「32-」→ 値引き、
//   「+50」→ 追加料金、「(150)」→ セットの中身などの参考の金額
function amountOf(cell) {
  let s = cell.normalize('NFKC').replace(/\s/g, '')
  if (!s || qtyOf(s)) return null
  s = s.replace(/[軽外内非*※]+$/, '').replace(/(?<=\d)[^\d,.\-)]$/, '') // うしろの印(読みまちがいもふくむ)
  const r = { value: 0, neg: false, plus: false, paren: false, yen: /[¥\\円]/.test(s) }
  if (/^[(（].*[)）]$/.test(s)) {
    r.paren = true
    s = s.slice(1, -1)
  }
  if (/^[+＋]/.test(s)) {
    r.plus = true
    s = s.slice(1)
  }
  if (/^[-−‐▲△]/.test(s)) {
    r.neg = true
    s = s.slice(1)
  }
  s = s.replace(/^[¥\\]/, '')
  if (/^[-−‐▲△]/.test(s)) {
    r.neg = true
    s = s.slice(1)
  }
  if (/-$/.test(s)) {
    r.neg = true
    s = s.slice(0, -1)
  }
  s = s.replace(/円$/, '')
  const m = s.match(/^(\d{1,3}(?:[,.]\d{3})+|\d{1,6})$/)
  if (!m) return null
  if (/^0\d/.test(m[1])) return null // 「090」のように0で始まる数は金額ではない(番号や読みまちがい)
  r.value = Number(m[1].replace(/[,.]/g, ''))
  return r
}

// 品名の下の行に出る、値段の内訳だけの行(「289 50%引 1個 144」「135 2個 270」「135 2個」)
//   数字と、% 引 個 点 @ 単 × などの記号しかない行
const isDetailText = (s) => s.replace(/[\d\s,.%引個点コ@＠単価x×*円¥\\()+\-軽外内非]/g, '') === ''
function detailAmount(text) {
  const tokens = text.split(/\s+/).filter(Boolean)
  const amounts = []
  let qty = 0
  for (const t of tokens) {
    if (/%/.test(t)) continue // 「50%引」
    const q = qtyOf(t)
    if (q) {
      qty = q
      continue
    }
    const a = amountOf(t.replace(/^[@＠単価]+/, ''))
    if (a && !a.neg && a.value > 0) amounts.push(a.value)
  }
  if (amounts.length === 0) return 0
  // 金額が2つ以上なら、いちばん右が実際に払った金額。単価だけなら、単価×個数
  if (amounts.length >= 2) return amounts[amounts.length - 1]
  return qty > 1 ? amounts[0] * qty : amounts[0]
}

// ---------------------------------------------------------------- 行の種類を見分けることば

// 合計の行
const TOTAL_RE = /^(?:お?買上)?合計|^総計|^お?会計|^合$|^お?支払合計|^お?買上計/
// この行より下には品目がない(お預り・お釣り・支払い方法・税の内訳)
const STOP_RE = /^お?預り|^お?預か|^お?釣|^釣銭|^つり銭|^おつり|^内消費|^\(内|^点数|^買上点数|上記|領収いた|^クレ[ジシ]|売上票|^visa|カード会社|^現金|^お?支払/i
// 品目ではない行(税・番号・お知らせなど)。行のはじめのことばで見分ける(品名の中のことばで外さないように)
const SKIP_RE = new RegExp(
  [
    '税', '対象', '^tel', '電話', '^no\\.', '登録', '^レジ\\s*[#№no.:;]*\\s*\\d', '^担当', '^責', '^取引', '^会員',
    '^ポイント', '^pt', '^領収', 'レシート', '^【', '店コ', '^点$', '軽減', 'ありがとう', '住所', '〒', '^#\\d',
    '^\\d+点$', '^お客様', '^お買上', '^印は', '[(（]内',
  ].join('|'),
  'i',
)
// 値引きの行
const DISCOUNT_RE = /値引|割引|引き$|ネビキ|ワリビキ|クーポン|off$|^値下|^お値引|まとめ割/i
// セット商品の中身・付け合わせの行の頭につく印(「*」は軽減税率の印に使われるので入れない)
const COMPONENT_MARK = /^[・･‐\-–—└├┗┣┃│>＞〉»]/

// ---------------------------------------------------------------- 本体

const median = (list) => {
  if (list.length === 0) return 0
  const s = [...list].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

// 入力をそろえて、1行ずつ「欄の文字」「左はしの位置」にする
function toRows(input) {
  if (typeof input === 'string') {
    return input.split(/\r?\n/).map((raw) => {
      const t = raw.trim()
      return { raw, text: t, cells: t ? t.split(/\s{2,}/).map((c) => c.trim()).filter(Boolean) : [], x0: null, h: null }
    })
  }
  return input.map((line) => {
    const boxes = line.boxes || []
    return {
      raw: line.text,
      text: line.text.trim(),
      cells: boxes.length ? boxes.map((b) => b.text.trim()).filter(Boolean) : line.text.trim().split(/\s{2,}/),
      x0: boxes.length ? Math.min(...boxes.map((b) => b.x0)) : null,
      h: boxes.length ? median(boxes.map((b) => b.h || b.y1 - b.y0)) : null,
    }
  })
}

// 1行を「品名などの部分(ラベル)」「金額」「個数」に分ける
function splitRow(row) {
  const cells = row.cells.map((c) => c.trim()).filter(Boolean)
  let amount = null
  let head = cells
  if (cells.length >= 2) {
    amount = amountOf(cells[cells.length - 1])
    if (amount) head = cells.slice(0, -1)
  } else if (cells.length === 1) {
    // 1つの欄しかないとき: 欄まるごと金額か(「¥766」)、うしろの金額だけ空白1つで離れているか(「豆腐 98円」)
    amount = amountOf(cells[0])
    if (amount) head = []
    else {
      const m = cells[0].match(/^(.*?\S)\s+([¥\\]?\s*[-▲△+]?\d[\d,.]*-?円?[軽外内非*※]?)$/)
      const a = m && amountOf(m[2])
      if (a) {
        amount = a
        head = [m[1]]
      }
    }
  }
  // ラベルの中の個数の欄(「牛乳 ×2 396」の「×2」)は名前から外す
  let qty = 0
  const nameCells = head.filter((c) => {
    const q = qtyOf(c)
    if (q) qty = q
    return !q
  })
  const label = normalizeLine(nameCells.join(' '))
  return { cells, amount, label, spaced: spacedText(nameCells.join(' ')), qty, key: label.toLowerCase().replace(/\s/g, '') }
}

// 読み取った文字全体から、日付・お店・品目・合計を取り出す
//   options.knownNames: 前に記録した品名(読みまちがいを、その名前にそろえるのに使う)
export function parseReceipt(input, options = {}) {
  const rows = toRows(input)
  const lines = rows.map((r) => normalizeLine(r.raw)).filter(Boolean)
  const storeLines = rows.map((r) => spacedText(r.raw)).filter(Boolean)
  const known = (options.knownNames || [])
    .filter(Boolean)
    .map((name) => ({ name, key: matchKey(name) }))

  // 日付: 上半分にあれば、そこから下が品目(上はお店の名前・住所・電話・店番号)
  let date = ''
  let dateIdx = -1
  rows.forEach((r, i) => {
    if (date) return
    const d = dateOf(normalizeLine(r.raw))
    if (d) {
      date = d
      dateIdx = i
    }
  })
  const start = dateIdx >= 0 && dateIdx <= rows.length * 0.5 ? dateIdx + 1 : 0
  const charH = median(rows.filter((r) => r.h).map((r) => r.h)) || 0

  const items = []
  let total = null
  let pending = null // 金額のない品名の行(次の行に内訳があるかもしれない)
  let lastRef = null // いちばん新しい品目の行(字下げを見分ける基準)
  let seenSubtotal = false
  let waitTotal = false

  const push = (label, spaced, price, row) => {
    const name = cleanName(label)
    const short = fromKnown(shortName(spaced), spaced, known)
    items.push({ name, short, price })
    lastRef = row
  }

  for (let i = start; i < rows.length; i++) {
    const row = rows[i]
    if (!row.text) continue // 空の行(品名と内訳のあいだにあってもよい)
    const r = splitRow(row)

    // 「合計」の文字だけの行のあとの、金額だけの行
    if (waitTotal) {
      const a = r.amount || amountOf(row.text.replace(/\s/g, ''))
      if (a) total = a.value
      break
    }
    if (STOP_RE.test(r.key)) break
    if (TOTAL_RE.test(r.key)) {
      if (r.amount) total = r.amount.value
      else waitTotal = true
      if (r.amount) break
      continue
    }
    if (r.key.includes('小計')) {
      seenSubtotal = true
      pending = null
      continue
    }

    // 金額だけの行(「¥766」)
    if (!r.label && r.amount && !r.qty) {
      if (seenSubtotal && total === null && r.amount.yen) {
        // 小計より下の金額だけの行は合計(「合計」の大きな文字が読めなかったとき)
        total = r.amount.value
        break
      }
      // 品名の行の次の行に、金額だけが書いてあるとき
      if (pending && !seenSubtotal && !r.amount.neg && r.amount.value > 0) push(pending.label, pending.spaced, r.amount.value, pending.row)
      pending = null
      continue
    }
    // 値段の内訳だけの行(「289 50%引 1個 144」「135 2個 270」「135 2個」)→ 1つ上の品名とくっつける
    if ((r.label || r.qty) && /\d/.test(r.label + r.qty) && isDetailText(r.label)) {
      // いちばん右の金額の欄が、実際に払った金額。金額の欄がなければ、単価×個数
      const price = r.amount && !r.amount.neg ? r.amount.value : detailAmount(`${r.label} ${r.qty ? `${r.qty}個` : ''}`)
      if (pending && price > 0 && !seenSubtotal) push(pending.label, pending.spaced, price, pending.row)
      pending = null
      continue
    }

    if (dateOf(r.label) || /\d{1,2}:\d{2}/.test(r.label)) continue // 日付・時刻の行
    if (SKIP_RE.test(r.key)) {
      pending = null
      continue
    }

    // 値引き → 1つ上の品目から引く(小計より下の、全体の値引きは品目にはふりわけない)
    if ((r.amount && r.amount.neg) || DISCOUNT_RE.test(r.key)) {
      const last = items[items.length - 1]
      if (r.amount && last && !seenSubtotal && r.amount.value < last.price) last.price -= r.amount.value
      pending = null
      continue
    }
    // 「+50」のような追加料金 → 1つ上の品目に足す(セットのサイズ変更など)
    if (r.amount && r.amount.plus) {
      const last = items[items.length - 1]
      if (last && !seenSubtotal) last.price += r.amount.value
      pending = null
      continue
    }
    // セット商品の中身・付け合わせ: 頭に印がある、金額が0か( )つき、または上の品目より字下げされている
    const indented =
      row.x0 != null && lastRef?.x0 != null && charH > 0 && row.x0 - lastRef.x0 > charH * 1.0
    if (
      items.length > 0 &&
      (COMPONENT_MARK.test(row.text) || indented || (r.amount && (r.amount.paren || r.amount.value === 0)))
    ) {
      pending = null
      continue
    }

    if (!r.amount) {
      // 金額のない行は品名かもしれない(次の行に内訳があるときのため、とっておく)
      pending = looksLikeName(r.label) && !seenSubtotal ? { label: r.label, spaced: r.spaced, row } : null
      continue
    }
    pending = null
    if (seenSubtotal) continue // 小計より下には品目はない
    if (!looksLikeName(r.label) || !(r.amount.value > 0) || r.amount.value > 999999) continue
    push(r.label, r.spaced, r.amount.value, row)
  }

  return { date, store: findStore(storeLines), items, total, lines }
}
