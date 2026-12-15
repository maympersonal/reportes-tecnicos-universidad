import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getUserFromRequest } from "@/lib/auth"

// DELETE /api/auth/me/eliminar — derecho al olvido (Ley 1581)
// Anonimiza reportes creados por el usuario, desactiva la cuenta y borra sesión/perfil.
export async function DELETE(req: NextRequest) {
  const user = await getUserFromRequest(req)
  if (!user) return NextResponse.json({ error: "No autorizado" }, { status: 401 })

  if (user.role !== "admin") {
    return NextResponse.json({ error: "Solo el administrador puede eliminar cuentas. Contacta con el administrador." }, { status: 403 })
  }

  // Requiere confirmación: body { confirm: "ELIMINAR" }
  let body: { confirm?: string } = {}
  try {
    body = await req.json()
  } catch {
    /* ignore */
  }
  if (body.confirm !== "ELIMINAR") {
    return NextResponse.json({ error: 'Debe escribir "ELIMINAR" para confirmar' }, { status: 400 })
  }

  const deleted = await db.$transaction(async (tx) => {
    // SQLite serializa las escrituras. La condición y la baja se ejecutan juntas,
    // antes de cualquier lectura, también entre procesos distintos de la aplicación.
    // Si falla la anonimización posterior, la transacción revierte también la baja.
    const affected = await tx.$executeRaw`
      UPDATE "User" SET "activo" = false
      WHERE "id" = ${user.id} AND "role" = 'admin' AND "activo" = true
        AND EXISTS (
          SELECT 1 FROM "User"
          WHERE "role" = 'admin' AND "activo" = true AND "id" <> ${user.id}
        )
    `
    if (affected === 0) return false

    // 1. Anonimizar reportes creados por el usuario (derecho al olvido)
    await tx.reporte.updateMany({
      where: { creadoPorId: user.id },
      data: {
        usuarioNombre: "Anonimizado",
        usuarioCorreo: "anonimizado@olvido.local",
        usuarioCargo: "Anonimizado",
      },
    })

    // 2. Desvincular al usuario como técnico asignado (sin perder el reporte)
    await tx.reporte.updateMany({
      where: { tecnicoAsignadoId: user.id },
      data: { tecnicoAsignadoId: null },
    })

    // 3. Anonimizar historial y notificaciones vinculadas
    await tx.historialEstado.updateMany({
      where: { usuarioId: user.id },
      data: { usuarioId: null },
    })

    await tx.historialEstado.updateMany({ where: { responsableId: user.id }, data: { responsableId: null } })

    // 4. Borrar sesiones y notificaciones del usuario
    await tx.session.deleteMany({ where: { userId: user.id } })
    await tx.notificacion.deleteMany({ where: { usuarioId: user.id } })

    // 5. Anonimizar datos personales del usuario y desactivar
    await tx.user.update({
      where: { id: user.id },
      data: {
        reportesCompartidos: { set: [] },
        colaboraciones: { set: [] },
        name: "Usuario eliminado",
        email: `eliminado-${user.id.slice(0, 8)}@olvido.local`,
        username: `eliminado-${user.id.slice(0, 8)}`,
        password: "INACTIVO",
        cargo: null,
        telefono: null,
        areaId: null,
        activo: false,
      },
    })
    return true
  })

  if (!deleted) {
    return NextResponse.json({
      error: "No se puede eliminar la cuenta: debe quedar otro administrador activo. Agrega otro administrador o asigna ese rol a un usuario activo antes de eliminar tu cuenta.",
    }, { status: 409 })
  }

  console.log(`[olvido] Cuenta ${user.id} anonimizada y desactivada`)
  return NextResponse.json({ ok: true })
}
