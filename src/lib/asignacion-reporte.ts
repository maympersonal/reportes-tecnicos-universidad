import { db } from "@/lib/db"
import { tienePermiso } from "@/lib/auth"

// undefined conserva la asignación; [] elimina todos los técnicos.
export async function prepararAsignacion(
  body: Record<string, unknown>,
  user: { id: string; role: string; permisos: string | null },
  actuales: string[] = [],
): Promise<{ ids?: string[]; error?: never; status?: never } | { error: string; status: number; ids?: never }> {
  const multiple = body.tecnicosAsignadosIds
  const singular = body.tecnicoAsignadoId
  if (multiple === undefined && singular === undefined) return {}
  if (!tienePermiso(user, "reportes.asignar")) {
    return { error: "Sin permiso para asignar técnicos", status: 403 }
  }
  if (multiple !== undefined && singular !== undefined) {
    return { error: "Envía solo tecnicosAsignadosIds para asignar técnicos", status: 400 }
  }
  const input = multiple !== undefined ? multiple : singular === null || singular === "" ? [] : [singular]
  if (!Array.isArray(input) || input.some((id) => typeof id !== "string" || !id.trim())) {
    return { error: "La asignación debe ser una lista de identificadores de técnicos", status: 400 }
  }
  const ids = [...new Set(input as string[])]
  if (ids.length) {
    const validos = await db.user.findMany({
      where: { id: { in: ids }, OR: [
        { role: "tecnico", activo: true },
        ...(user.role === "auditor" ? [{ id: user.id, role: "auditor", activo: true }] : []),
        { id: { in: actuales } },
      ] },
      select: { id: true },
    })
    if (validos.length !== ids.length) {
      return { error: user.role === "auditor"
        ? "Selecciona técnicos activos y existentes o tu propia cuenta de auditor"
        : "Selecciona técnicos activos y existentes", status: 400 }
    }
  }
  return { ids }
}
