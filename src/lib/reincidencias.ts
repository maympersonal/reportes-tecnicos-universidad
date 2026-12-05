import { db } from "@/lib/db"
import { tienePermiso } from "@/lib/auth"
import { idsTecnicos } from "@/lib/tecnicos-reporte"

export async function prepararReincidencia(
  codigo: unknown,
  user: { id: string; role: string; permisos: string | null },
  actual?: { id: string; fechaCreacion: Date },
): Promise<{ id?: string | null; error?: never } | { error: string; id?: never }> {
  if (codigo === undefined) return {}
  if (codigo === null || codigo === "") return { id: null }
  if (typeof codigo !== "string") return { error: "El código del reporte anterior debe ser texto" }
  const anterior = await db.reporte.findUnique({
    where: { codigo: codigo.trim().toUpperCase() }, include: { tecnicosAsignados: true },
  })
  if (!anterior || (!tienePermiso(user, "reportes.ver_todos") && anterior.creadoPorId !== user.id && !idsTecnicos(anterior).includes(user.id))) {
    return { error: "El reporte anterior no existe o no tienes acceso" }
  }
  // Solo referencias hacia atrás: evita autorreferencias y ciclos.
  if (actual && (anterior.id === actual.id || anterior.fechaCreacion >= actual.fechaCreacion)) {
    return { error: "La reincidencia debe referirse a un reporte creado antes que este" }
  }
  return { id: anterior.id }
}
