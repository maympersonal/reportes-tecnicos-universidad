import { NextResponse } from "next/server"
import { getUserFromRequest, tienePermiso } from "@/lib/auth"
import { db } from "@/lib/db"

// Técnicos activos y, para el auditor con permiso de asignar, su propia cuenta.
export async function GET(req: Request) {
  const user = await getUserFromRequest(req)
  if (!user) return NextResponse.json({ error: "No autorizado" }, { status: 401 })
  const items = await db.user.findMany({
    where: { activo: true, OR: [
      { role: "tecnico" },
      ...(user.role === "auditor" && tienePermiso(user, "reportes.asignar") ? [{ id: user.id }] : []),
    ] },
    orderBy: { name: "asc" },
  })
  return NextResponse.json({
    items: items.map((u) => ({
      id: u.id,
      name: u.name,
      username: u.username,
      cargo: u.cargo,
      email: u.email,
    })),
  })
}
