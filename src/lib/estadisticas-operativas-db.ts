import { db } from "@/lib/db"
import { visibilityWhere } from "@/lib/stats"
import { calcularOperativas, type Periodo } from "@/lib/estadisticas-operativas"

export async function cargarOperativas(user: { id: string; role: string; permisos: string | null }, periodo: Periodo, ahora = new Date()) {
  const reportes = await db.reporte.findMany({
    where: { ...visibilityWhere(user), fechaCreacion: { lte: ahora } },
    select: {
      id: true, codigo: true, estado: true, prioridad: true, fechaCreacion: true, fechaResolucion: true,
      reincidenciaDeId: true, ubicacion: true,
      tipoTarea: { select: { id: true, nombre: true } }, area: { select: { id: true, nombre: true } },
      equipos: { select: { codigoActivo: true, serie: true, marca: true } },
      historial: {
        orderBy: [{ fecha: "asc" }, { id: "asc" }],
        select: { fecha: true, estadoAnterior: true, estadoNuevo: true,
          responsable: { select: { id: true, name: true } }, colaboradores: { select: { id: true, name: true } },
        },
      },
    },
  })
  return calcularOperativas(reportes, periodo, ahora)
}
