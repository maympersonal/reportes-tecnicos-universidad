import { NextResponse } from "next/server"

// Informa a los clientes antiguos de que la subida de adjuntos fue retirada.
export async function POST() {
  return NextResponse.json(
    { error: "Ya no se permite agregar fotos ni archivos adjuntos a los reportes" },
    { status: 410 }
  )
}
