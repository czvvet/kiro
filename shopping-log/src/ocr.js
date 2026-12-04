// レシートの写真の文字を読み取る(PaddleOCR.js / PP-OCRv6 small)
//   ・読み取りはブラウザの中だけで行う(写真はどこにも送らない)
//   ・はじめて使うときだけ、文字を見つける・読むためのデータ(モデル)をネットから読み込む
//   ・文字のかたまりごとに位置(座標)が返ってくるので、同じ高さにあるものを1行にまとめる。
//     品名と金額のあいだは大きくあいているので、行の中で離れているかたまりは「   」(空白3つ)でつなぐ
//     (このあと receipt.js が、空白の大きいところで品名と金額を分ける)

let ocrPromise = null

// 読み取りを動かす部品(ONNX Runtime Web)の wasm ファイルの置き場所。
// Vite の開発サーバーではまとめ直しのせいで自動では見つからないので、公式の説明どおり wasmPaths で指定する。
// package.json の onnxruntime-web と同じ版にしておく(ちがう版だと動かない)
const ORT_VERSION = '1.31.1'
const ORT_WASM_PATH = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`

// 読み取りの部品は大きいので、使うときにはじめて読み込む。2回目からは同じものを使う
function getOcr() {
  if (!ocrPromise) {
    ocrPromise = import('@paddleocr/paddleocr-js')
      .then(({ PaddleOCR }) =>
        PaddleOCR.create({
          lang: 'japan', // 日本語(ひらがな・カタカナ・漢字、半角カナもふくむ)
          ocrVersion: 'PP-OCRv6', // PP-OCRv6 small のモデルを使う
          // WebGPU はまだ使えない端末が多いので、どの端末でも動く wasm で動かす
          ortOptions: { backend: 'wasm', wasmPaths: ORT_WASM_PATH },
        }),
      )
      .catch((err) => {
        ocrPromise = null // 失敗したら、次にもう一度ためせるようにする
        throw err
      })
  }
  return ocrPromise
}

// 4つの角の座標から、かたまりの位置と大きさを出す
function boxOf(item) {
  const xs = item.poly.map((p) => p[0])
  const ys = item.poly.map((p) => p[1])
  const [p0, p1] = item.poly // 左上 → 右上
  return {
    text: item.text.trim(),
    score: item.score,
    x0: Math.min(...xs),
    x1: Math.max(...xs),
    y0: Math.min(...ys),
    y1: Math.max(...ys),
    // 上の辺の傾き(写真が少し斜めでも行をまとめられるように使う)
    slope: p1[0] - p0[0] > 1 ? (p1[1] - p0[1]) / (p1[0] - p0[0]) : 0,
  }
}

const median = (list) => {
  if (list.length === 0) return 0
  const s = [...list].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

// 文字のかたまりを、上から順に1行ずつにまとめる
export function groupLines(items) {
  const boxes = items.map(boxOf).filter((b) => b.text)
  if (boxes.length === 0) return []
  // 写真の傾き: 横に長いかたまりの上の辺の傾きのまんなかの値
  const wide = boxes.filter((b) => b.x1 - b.x0 > (b.y1 - b.y0) * 3)
  const slope = median((wide.length ? wide : boxes).map((b) => b.slope))
  for (const b of boxes) {
    const cx = (b.x0 + b.x1) / 2
    b.h = b.y1 - b.y0
    // 傾きの分を引いた、まっすぐにしたときの縦の位置
    b.cy = (b.y0 + b.y1) / 2 - slope * cx
  }
  const lineH = median(boxes.map((b) => b.h)) || 1

  const rows = []
  for (const b of [...boxes].sort((a, b2) => a.cy - b2.cy)) {
    const row = rows[rows.length - 1]
    // まんなかの高さが、文字の高さの半分より近ければ同じ行
    if (row && Math.abs(b.cy - row.cy) < Math.min(lineH, Math.max(b.h, row.h)) * 0.5) {
      row.boxes.push(b)
      row.cy = row.boxes.reduce((s, x) => s + x.cy, 0) / row.boxes.length
      row.h = Math.max(row.h, b.h)
    } else {
      rows.push({ boxes: [b], cy: b.cy, h: b.h })
    }
  }

  return rows.map((row) => {
    const sorted = row.boxes.sort((a, b) => a.x0 - b.x0)
    let text = ''
    sorted.forEach((b, i) => {
      if (i > 0) {
        // となりのかたまりとのすき間が文字1つ分より広ければ、別の欄(品名と金額など)とみなす
        const gap = b.x0 - sorted[i - 1].x1
        text += gap > lineH * 0.8 ? '   ' : ' '
      }
      text += b.text
    })
    return { text, boxes: sorted }
  })
}

// 読み取りやすいように画像を直す
//   ・スマホの写真の向きの情報(EXIF)どおりに回す
//   ・小さい画像(長い辺が 1600px より小さい)は拡大する。文字1つが小さすぎると、
//     半角カナの濁点・半濁点や小さい「ッ」がつぶれて読みまちがいがふえるため
//   ・灰色にして、いちばん暗い所と明るい所を広げる(うすい文字・黄ばんだ紙でも文字がこくなる)
//     白と黒の2色まではしない(細い線がとぎれて逆に読めなくなるため)
export async function prepareImage(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const scale = Math.min(3, Math.max(1, 1600 / Math.max(bmp.width, bmp.height)))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bmp.width * scale)
  canvas.height = Math.round(bmp.height * scale)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  bmp.close()
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const px = data.data
  const n = px.length / 4
  const gray = new Float32Array(n)
  const hist = new Uint32Array(256)
  for (let i = 0, j = 0; j < n; i += 4, j++) {
    gray[j] = px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114
    hist[Math.round(gray[j])]++
  }
  // 暗いほうの1%・明るいほうの2%は、影や光の反射とみなして外す
  let lo = 0
  let hi = 255
  let count = 0
  while (lo < 254 && count + hist[lo] < n * 0.01) count += hist[lo++]
  count = 0
  while (hi > lo + 1 && count + hist[hi] < n * 0.02) count += hist[hi--]
  const range = Math.max(32, hi - lo)
  for (let i = 0, j = 0; j < n; i += 4, j++) px[i] = px[i + 1] = px[i + 2] = ((gray[j] - lo) * 255) / range
  ctx.putImageData(data, 0, 0)
  return canvas
}

// 写真を読み取る
//   text:  1行ずつの文字(確認画面の「読み取った文字をそのまま見る」に出す)
//   lines: 行ごとの文字のかたまりと座標(receipt.js が品名と金額の欄・字下げを見分けるのに使う)
export async function readReceipt(file, onProgress = () => {}) {
  onProgress(0.05, '読み取りの準備をしています')
  const ocr = await getOcr()
  onProgress(0.3, '写真を読み取りやすくしています')
  const image = await prepareImage(file)
  onProgress(0.4, '文字を読み取っています')
  // 文字を見つけるときの設定(手元のレシートの写真で、いくつかくらべていちばん見つかったもの)
  //   長い辺を 1280px にそろえる・うすい文字のかたまりも少し拾うようにする
  const [result] = await ocr.predict(image, {
    textDetLimitType: 'max',
    textDetLimitSideLen: 1280,
    textDetBoxThresh: 0.45,
  })
  onProgress(1, '文字を読み取っています')
  // 信頼度がとても低いかたまり(ゴミや汚れを文字と思ったもの)は使わない
  const items = (result?.items || []).filter((it) => it.score >= 0.3)
  const lines = groupLines(items)
  return { text: lines.map((l) => l.text).join('\n'), lines }
}
