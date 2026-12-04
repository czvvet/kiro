// レシートの写真から、買ったものをまとめて記録する画面
//   1. 写真を撮る(えらぶ) → 2. 文字を読み取る → 3. 品名と金額を確かめて直す → 4. まとめて保存
// 文字の読み取りは PaddleOCR.js の PP-OCRv6 small(無料・写真はどこにも送らず、この端末の中で読む)。
// はじめて使うときだけ、読み取りのデータ(モデル)をネットから読み込む。
import { useRef, useState } from 'react'
import { Camera, Plus, ScanText, X } from 'lucide-react'
import { DateField, SelectField } from './Pickers.jsx'
import { readReceipt } from './ocr.js'
import { parseReceipt } from './receipt.js'

const pad = (n) => String(n).padStart(2, '0')
const todayStr = () => {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const yen = (n) => `¥${Number(n).toLocaleString('ja-JP')}`
let rowKey = 0
const SHORT_KEY = 'shopping-log-receipt-short'

// knownNames: 前に記録した品名(読みまちがいを直すのに使う)
export default function ReceiptImport({ categories, onClose, onSave, knownNames = [] }) {
  const fileRef = useRef(null)
  const [step, setStep] = useState('pick') // pick / reading / review / error
  const [progress, setProgress] = useState({ rate: 0, label: '' })
  const [rows, setRows] = useState([])
  const [date, setDate] = useState(todayStr())
  const [store, setStore] = useState('')
  const [category, setCategory] = useState('食費')
  const [total, setTotal] = useState(null)
  const [rawText, setRawText] = useState('')
  const [showRaw, setShowRaw] = useState(false)
  const [preview, setPreview] = useState('')
  // 品名を短くするか(「マフィンカップ M 5P ラテハート」→「マフィンカップ」)。前回えらんだほうを覚えておく
  const [shortNames, setShortNames] = useState(() => localStorage.getItem(SHORT_KEY) !== '0')
  const toggleShort = (on) => {
    setShortNames(on)
    localStorage.setItem(SHORT_KEY, on ? '1' : '0')
    // 自分で直した行(短い名前とも元の名前ともちがう)はそのままにする
    setRows((list) =>
      list.map((r) => (r.full && (r.name === r.short || r.name === r.full) ? { ...r, name: on ? r.short : r.full } : r)),
    )
  }

  const onFile = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = '' // 同じ写真をもう一度えらんでも動くように
    if (!file) return
    setPreview(URL.createObjectURL(file))
    setStep('reading')
    setProgress({ rate: 0.02, label: '読み取りの準備をしています' })
    try {
      const { text, lines } = await readReceipt(file, (rate, label) => setProgress({ rate, label }))
      // 文字の座標つきの行で読み分ける。前に記録した品名に近い名前は、その名前にそろえる
      const r = parseReceipt(lines, { knownNames })
      setRawText(text)
      // short: 短い名前、full: レシートのとおりの名前。はじめは短い名前を入れておく
      setRows(
        r.items.map((it) => ({
          key: ++rowKey,
          on: true,
          short: it.short || it.name,
          full: it.name,
          name: shortNames ? it.short || it.name : it.name,
          price: String(it.price),
        })),
      )
      setDate(r.date || todayStr())
      setStore(r.store || '')
      setTotal(r.total)
      setStep('review')
    } catch (err) {
      console.error(err)
      setStep('error')
    }
  }

  const update = (key, patch) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const valid = rows.filter((r) => r.on && r.name.trim() && Number(r.price) > 0)
  const sum = valid.reduce((s, r) => s + Math.floor(Number(r.price)), 0)

  const save = () => {
    onSave(
      valid.map((r) => ({ name: r.name.trim(), price: Math.floor(Number(r.price)) })),
      { date, store: store.trim(), category },
    )
  }

  return (
    <div className="overlay" onClick={step === 'reading' ? undefined : onClose}>
      <div className="sheet receipt-sheet" role="dialog" aria-label="レシートから記録" onClick={(e) => e.stopPropagation()}>
        <div className="handle" />
        <h2>レシートから記録</h2>

        <input ref={fileRef} type="file" accept="image/*" className="receipt-file" onChange={onFile} />

        {step === 'pick' && (
          <>
            <p className="sheet-note">
              レシートの写真から、品名と金額を読み取ります。読み間違いもあるので、保存する前に確かめて直してください。
            </p>
            <ul className="receipt-tips">
              <li>レシートをまっすぐ、全体が入るように撮る</li>
              <li>明るい所で、影や折れ目が入らないようにする</li>
              <li>はじめて使うときは、ネットにつながっている必要があります</li>
            </ul>
            <button type="button" className="receipt-pick" onClick={() => fileRef.current.click()}>
              <Camera size={22} strokeWidth={1.8} />
              写真を撮る・えらぶ
            </button>
            <div className="actions">
              <button type="button" className="btn" onClick={onClose}>キャンセル</button>
            </div>
          </>
        )}

        {step === 'reading' && (
          <div className="receipt-reading">
            {preview && <img src={preview} alt="" className="receipt-thumb" />}
            <ScanText size={26} className="receipt-reading-icon" />
            <p>{progress.label}…</p>
            <div className="receipt-bar">
              <div style={{ width: `${Math.round(progress.rate * 100)}%` }} />
            </div>
            <p className="receipt-reading-sub">はじめての読み取りは、データの読み込みに時間がかかります</p>
          </div>
        )}

        {step === 'error' && (
          <>
            <p className="receipt-error">
              うまく読み取れませんでした。ネットにつながっているか確かめて、もう一度ためしてください。
            </p>
            <div className="actions">
              <button type="button" className="btn" onClick={onClose}>とじる</button>
              <button type="button" className="btn primary" onClick={() => fileRef.current.click()}>もう一度</button>
            </div>
          </>
        )}

        {step === 'review' && (
          <>
            <div className="row">
              <label>
                日付
                <DateField label="日付をえらぶ" value={date} onChange={setDate} />
              </label>
              <label>
                カテゴリ(まとめて)
                <SelectField label="カテゴリをえらぶ" value={category} options={categories} onChange={setCategory} />
              </label>
            </div>
            <label>
              お店
              <input value={store} onChange={(e) => setStore(e.target.value)} placeholder="例:〇〇スーパー" />
            </label>

            <div className="receipt-list-head">
              <span>読み取った品目</span>
              <span className="num">{valid.length}件 {yen(sum)}</span>
            </div>
            {rows.some((r) => r.full && r.short !== r.full) && (
              <label className="toggle receipt-short">
                <input type="checkbox" checked={shortNames} onChange={(e) => toggleShort(e.target.checked)} />
                <span>
                  品名を短くする
                  <small>「マフィンカップ M 5P ラテハート」→「マフィンカップ」のように、うしろの色や味・サイズをとります</small>
                </span>
              </label>
            )}
            {total !== null && total !== sum && (
              <p className="receipt-total-note">
                レシートの合計は <strong className="num">{yen(total)}</strong> です。ちがうときは品目や金額を確かめてね
                (税や値引きの分でずれることもあります)
              </p>
            )}

            {rows.length === 0 ? (
              <p className="receipt-empty">品目を見つけられませんでした。下の「品目を追加」から入れられます。</p>
            ) : (
              <ul className="receipt-rows">
                {rows.map((r) => (
                  <li key={r.key} className={r.on ? '' : 'is-off'}>
                    <input
                      type="checkbox"
                      checked={r.on}
                      onChange={(e) => update(r.key, { on: e.target.checked })}
                      aria-label={`${r.name}を保存する`}
                    />
                    <input
                      className="receipt-name"
                      value={r.name}
                      onChange={(e) => update(r.key, { name: e.target.value })}
                      aria-label="品名"
                    />
                    <span className="receipt-yen">¥</span>
                    <input
                      className="receipt-price num"
                      type="number"
                      inputMode="numeric"
                      min="1"
                      value={r.price}
                      onChange={(e) => update(r.key, { price: e.target.value })}
                      aria-label="金額"
                    />
                    <button
                      type="button"
                      className="receipt-del"
                      onClick={() => setRows((list) => list.filter((x) => x.key !== r.key))}
                      aria-label="この行を消す"
                    >
                      <X size={14} strokeWidth={2.4} />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <button
              type="button"
              className="link-btn receipt-add"
              onClick={() => setRows((list) => [...list, { key: ++rowKey, on: true, name: '', price: '' }])}
            >
              <Plus size={15} /> 品目を追加
            </button>

            <button type="button" className="link-btn sub receipt-raw-btn" onClick={() => setShowRaw((v) => !v)}>
              {showRaw ? '読み取った文字をとじる' : '読み取った文字をそのまま見る'}
            </button>
            {showRaw && <pre className="receipt-raw">{rawText || '(文字が読み取れませんでした)'}</pre>}

            <div className="actions">
              <button type="button" className="btn" onClick={() => fileRef.current.click()}>撮り直す</button>
              <button type="button" className="btn primary" disabled={valid.length === 0} onClick={save}>
                {valid.length}件を保存
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
