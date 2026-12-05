import { prepararAsignacion } from "@/lib/asignacion-reporte"
import { idsTecnicos } from "@/lib/tecnicos-reporte"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getUserFromRequest, tienePermiso } from "@/lib/auth"
import { serializeReporte } from "@/lib/serialize"

// POST /api/reportes/{id}/cambiar-estado
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getUserFromRequest(req)
  if (!user) return NextResponse.json({ error: "No autorizado" }, { status: 401 })
  const { id } = await ctx.params

  const r = await db.reporte.findUnique({ where: { id }, include: { tecnicosAsignados: true } })
  if (!r) return NextResponse.json({ error: "No encontrado" }, { status: 404 })

  if (!tienePermiso(user, "reportes.cambiar_estado")) {
    return NextResponse.json({ error: "Sin permiso para cambiar estados" }, { status: 403 })
  }
  if (!tienePermiso(user, "reportes.ver_todos") && r.creadoPorId !== user.id && !idsTecnicos(r).includes(user.id)) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 })
  }

  const body = await req.json()
  const { estado, comentario, solucion } = body as Record<string, unknown>
  if (!estado) return NextResponse.json({ error: "Estado requerido" }, { status: 400 })

  const estadosValidos = ["pendiente", "en_proceso", "resuelto", "cerrado"]
  if (!estadosValidos.includes(String(estado))) {
    return NextResponse.json({ error: "Estado inválido" }, { status: 400 })
  }

  const estadoAnterior = r.estado
  const data: Record<string, unknown> = { estado: String(estado) }
  if (solucion !== undefined) data.solucion = solucion
  const asignacion = await prepararAsignacion(body, user, idsTecnicos(r))
  if (asignacion.error) return NextResponse.json({ error: asignacion.error }, { status: asignacion.status })
  if (asignacion.ids !== undefined) {
    data.tecnicoAsignadoId = asignacion.ids[0] ?? null
    data.tecnicosAsignados = { set: asignacion.ids.map((id) => ({ id })) }
  }
  const terminal = (value: string) => value === "resuelto" || value === "cerrado"
  const nuevaResolucion = !terminal(r.estado) && terminal(String(estado))
  let responsableId: string | null = null
  let colaboradoresIds: string[] = []
  if (nuevaResolucion) {
    const responsable = body.responsableResolucionId
    const colaboradores = body.colaboradoresResolucionIds ?? []
    if (typeof responsable !== "string" || !responsable.trim()) {
      return NextResponse.json({ error: "Selecciona quién realizó la resolución" }, { status: 400 })
    }
    if (!Array.isArray(colaboradores) || colaboradores.some((id) => typeof id !== "string" || !id.trim())) {
      return NextResponse.json({ error: "Los colaboradores deben ser una lista de técnicos" }, { status: 400 })
    }
    responsableId = responsable
    colaboradoresIds = [...new Set(colaboradores as string[])].filter((id) => id !== responsableId)
    const ids = [responsableId, ...colaboradoresIds]
    const validos = await db.user.count({ where: { id: { in: ids }, role: "tecnico", activo: true } })
    if (validos !== ids.length) return NextResponse.json({ error: "Selecciona técnicos activos y existentes para la resolución" }, { status: 400 })
  } else if (body.responsableResolucionId !== undefined || body.colaboradoresResolucionIds !== undefined) {
    return NextResponse.json({ error: "La participación se registra al pasar de abierto a resuelto o cerrado" }, { status: 400 })
  }
  const ahora = new Date()
  // Conservar la fecha de resolución al cerrar un reporte ya resuelto.
  if (String(estado) === "resuelto" || String(estado) === "cerrado") {
    data.fechaResolucion = nuevaResolucion ? ahora : r.fechaResolucion ?? ahora
    if (solucion) data.solucion = solucion
  } else {
    data.fechaResolucion = null
  }

  // Estado e historial se guardan juntos. El filtro evita duplicar resoluciones
  // si dos personas actualizan simultáneamente la misma versión del reporte.
  data.historial = { create: {
    estadoAnterior,
    estadoNuevo: String(estado),
    comentario: comentario ? String(comentario) : null,
    usuarioId: user.id,
    fecha: ahora,
    responsableId,
    solucionRegistrada: nuevaResolucion ? String(solucion ?? r.solucion ?? "") || null : null,
    colaboradores: { connect: colaboradoresIds.map((id) => ({ id })) },
  } }
  try {
    await db.reporte.update({ where: { id, estado: r.estado, fechaActualizacion: r.fechaActualizacion }, data })
  } catch (error) {
    if ((error as { code?: string }).code === "P2025") {
      return NextResponse.json({ error: "El reporte cambió. Recárgalo antes de volver a guardar" }, { status: 409 })
    }
    throw error
  }

  // Notificaciones al creador y a los técnicos (si no es el mismo que actuó)
  const dest = new Set<string>()
  if (r.creadoPorId && r.creadoPorId !== user.id) dest.add(r.creadoPorId)
  for (const tecnicoId of asignacion.ids ?? idsTecnicos(r)) {
    if (tecnicoId !== user.id) dest.add(tecnicoId)
  }
  if (dest.size > 0) {
    await db.notificacion.createMany({
      data: [...dest].map((uid) => ({
        usuarioId: uid,
        tipo: "cambio_estado",
        titulo: `Reporte ${r.codigo}: ${estado}`,
        mensaje: comentario ? String(comentario).slice(0, 200) : `${user.name} actualizó el estado`,
        reporteId: id,
      })),
    })
  }

  const updated = await db.reporte.findUnique({
    where: { id },
    include: {
      tipoTarea: true,
      area: true,
      tecnicoAsignado: true, tecnicosAsignados: true,
      creadoPor: true,
      equipos: true,
      archivos: true,
      reincidenciaDe: { select: { id: true, codigo: true } },
      historial: { include: { usuario: true, responsable: true, colaboradores: true }, orderBy: { fecha: "asc" } },
    },
  })
  if (!updated) return NextResponse.json({ error: "No encontrado" }, { status: 404 })
  return NextResponse.json({ item: serializeReporte(updated) })
}
