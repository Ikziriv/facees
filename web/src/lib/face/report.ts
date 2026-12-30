// Detection report emitted by the native Blood+C++ pipeline
// (`facees.detect.Report` in native/blood/detect.blood). Pixel coordinates,
// origin top-left. Shared schema: shared/report.schema.json.

export interface Report {
  width: number
  height: number
  faces: ReportFace[]
}

export interface ReportFace {
  x: number
  y: number
  w: number
  h: number
  score: number
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

/** Parse + validate a native report; throws on malformed input. */
export function parseReport(raw: unknown): Report {
  const r = raw as Report
  if (!r || !isNum(r.width) || !isNum(r.height) || !Array.isArray(r.faces)) {
    throw new Error('Not a detection report: missing width/height/faces')
  }
  for (const f of r.faces) {
    if (!f || !isNum(f.x) || !isNum(f.y) || !isNum(f.w) || !isNum(f.h) || !isNum(f.score)) {
      throw new Error('Not a detection report: malformed face entry')
    }
  }
  return r
}

export async function loadReport(file: File): Promise<Report> {
  return parseReport(JSON.parse(await file.text()))
}
