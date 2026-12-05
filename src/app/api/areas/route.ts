import { NextResponse } from "next/server"
import { db } from "@/lib/db"

export async function GET() {
  const items = await db.area.findMany({
    where: { activo: true },
    orderBy: { nombre: "asc" },
  })
  return NextResponse.json({
    items: items.map((a) => ({
      id: a.id,
      nombre: a.nombre,
      responsable: a.responsable,
    })),
  })
}
