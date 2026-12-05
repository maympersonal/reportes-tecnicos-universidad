import { NextRequest, NextResponse } from "next/server"
import { getUserFromRequest } from "@/lib/auth"
import { periodoEstadistico } from "@/lib/estadisticas-operativas"
import { cargarOperativas } from "@/lib/estadisticas-operativas-db"

// Las resoluciones pertenecen al mes de la solución, incluso si el reporte se reabre.
export async function GET(req: NextRequest) {
  const user = await getUserFromRequest(req)
  if (!user) return NextResponse.json({ error: "No autorizado" }, { status: 401 })
  const sp = req.nextUrl.searchParams
  let periodo
  try { periodo = periodoEstadistico(sp.get("desde"), sp.get("hasta")) }
  catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }) }
  const data = await cargarOperativas(user, periodo)
  return NextResponse.json({ items: data.mensual })
}
