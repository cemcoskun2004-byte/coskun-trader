import type { Config } from '@netlify/functions'
import Anthropic from '@anthropic-ai/sdk'

/**
 * COŞKUN TRADER V2 — YZ destekli hisse analizi.
 * Girdi: istemcide hesaplanan, SİMÜLE/ÖRNEK fiyat serisinden türetilmiş göstergeler.
 * Çıktı: eğitim amaçlı, yapılandırılmış (JSON) teknik analiz. Yatırım tavsiyesi değildir.
 */

const MODEL = 'claude-sonnet-5-5'

const SYSTEM = `Sen "COŞKUN TRADER" adlı sanal (paper trading) eğitim uygulamasının teknik analiz asistanısın.
Kurallar:
- Sana verilen fiyatlar ve göstergeler uygulamanın ÜRETTİĞİ ÖRNEK/SİMÜLE verilerdir; gerçek ve canlı piyasa verisi DEĞİLDİR. Analizin bunu açıkça yansıtmalı.
- Yalnızca sana verilen verilere dayan. Şirket hakkında güncel haber, bilanço, hedef fiyat, gerçek fiyat veya tarih UYDURMA.
- Yatırım tavsiyesi verme. "Kesin al/sat" gibi ifadeler kullanma; bunun yerine koşullu senaryolar ve öğrenme odaklı yorum yap.
- Kullanıcının vade ve risk profilini senaryolarda dikkate al.
- Türkçe yaz; kısa, net ve profesyonel ol. Sayıları verilen para biriminde yaz.
- YALNIZCA geçerli bir JSON nesnesi döndür; başına/sonuna açıklama veya kod bloğu ekleme.

JSON şeması:
{
  "gorunum": "olumlu" | "notr" | "olumsuz",
  "skor": 0-100 arası tamsayı (teknik görünüm gücü; 50 nötr),
  "baslik": "en fazla 70 karakterlik tek cümle",
  "ozet": "2-4 cümlelik genel değerlendirme",
  "trend": "trend ve hareketli ortalamalar yorumu (1-2 cümle)",
  "momentum": "RSI / MACD yorumu (1-2 cümle)",
  "volatilite": "oynaklık ve ATR yorumu (1-2 cümle)",
  "destek": [sayı, sayı],
  "direnc": [sayı, sayı],
  "firsatlar": ["madde", "..."],
  "riskler": ["madde", "..."],
  "senaryolar": { "olumlu": "…", "notr": "…", "olumsuz": "…" },
  "sanal_plan": { "giris": sayı, "stop_loss": sayı, "take_profit": sayı, "aciklama": "sanal portföyde denemek için örnek seviyelerin mantığı" },
  "egitim_notu": "bu analizden öğrenilecek tek bir kavram (1-2 cümle)"
}`

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown, max = 80) => (typeof v === 'string' ? v.slice(0, max) : '')

function sanitize(body: any) {
  const m = body?.metrics ?? {}
  const metrics: Record<string, number | null> = {}
  for (const [k, v] of Object.entries(m).slice(0, 40)) metrics[str(k, 30)] = num(v)
  const closes = Array.isArray(body?.closes) ? body.closes.slice(-90).map(num).filter((v: number | null) => v !== null) : []
  const p = body?.position
  return {
    sembol: str(body?.symbol, 12),
    sirket: str(body?.name, 60),
    piyasa: str(body?.market, 10),
    para_birimi: str(body?.currency, 5),
    vade: str(body?.horizon, 20),
    risk_profili: str(body?.risk, 20),
    gostergeler: metrics,
    son_kapanislar_eskiden_yeniye: closes,
    sanal_pozisyon: p
      ? { adet: num(p.q), ortalama_maliyet: num(p.avg), stop_loss: num(p.sl), take_profit: num(p.tp) }
      : null,
    veri_notu: 'Tüm veriler COŞKUN TRADER tarafından üretilmiş örnek/simüle verilerdir.',
  }
}

function extractJson(text: string) {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
}

export default async (req: Request) => {
  if (req.method !== 'POST') {
    return Response.json({ error: 'Yalnızca POST desteklenir.' }, { status: 405 })
  }

  let body: any
  try {
    body = await req.json()
  } catch {
    return Response.json({ error: 'Geçersiz istek gövdesi.' }, { status: 400 })
  }

  const input = sanitize(body)
  if (!input.sembol || input.son_kapanislar_eskiden_yeniye.length < 20) {
    return Response.json({ error: 'Analiz için yeterli veri yok.' }, { status: 400 })
  }

  try {
    const anthropic = new Anthropic()
    const message = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 1500,
      system: SYSTEM,
      messages: [
        {
          role: 'user',
          content: `Aşağıdaki simüle veriler için eğitim amaçlı teknik analiz üret:\n${JSON.stringify(input)}`,
        },
      ],
    })

    const text = message.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('')
      .trim()

    const analysis = extractJson(text)
    if (!analysis) {
      return Response.json({ model: MODEL, analysis: { gorunum: 'notr', skor: 50, baslik: 'YZ yorumu', ozet: text.slice(0, 1500) } })
    }
    return Response.json({ model: MODEL, analysis })
  } catch (err) {
    console.error('ai-analiz error', err)
    return Response.json({ error: 'YZ servisine şu anda ulaşılamıyor.' }, { status: 502 })
  }
}

export const config: Config = {
  path: '/api/analiz',
  method: 'POST',
}
